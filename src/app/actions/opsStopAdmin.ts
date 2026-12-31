'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { ADMIN_UUID } from '@/app/lib/admin';
import { isOpsStopLevel, type OpsStopLevel } from '@/lib/opsStop';
import { readAllRows } from '@/lib/readAllRows';

// 店舗の利用の停止（第2217便・2026-12-31・カッキーさん）。★ 運営本人だけ。service role で読み書きする。
//   止める＝salon_ops_stops に1行足す／戻す＝その行に released_at を入れる（履歴として残る）。
//   ★ 第1段階（'ops'＝操作を止める・第2217便）と、第2段階（'ended'＝掲載を終了する・第2219便）。
//   ★★ 掲載を終了する（endSalonListing）の順番は変えないこと:
//     ① 停止の行を先に入れる（この時点で、他サイトへの送信・取り込みが止まる）→ ② セラピストを非公開 → ③ 求人を非公開
//     → ④ salons の掲載プランを無料枠に・求人タブを OFF → ⑤ 公式HP を停止中に。
//     ①より先にセラピストを非公開にすると、「退店」として他サイトから消す流れが走りうる。
//   ★★ 元に戻す（releaseSalonOps）は逆順: 控え（prev）のとおりにデータを戻してから、最後に停止の行を閉じる。
//     途中で失敗したら行を閉じない（止めたままにして、もう一度押せるように）。
//   ★ 控えに無いセラピスト・求人（掲載終了の前から非公開だった人）は戻さない。
//   ★ ページの保存（ISR）の無効化は、呼び出した画面（SalonOpsStopPanel）で行う（サーバーから相対URLの fetch は届かない）。
//   ★ 'use server' のファイルなので、async 関数以外を export しない。

type Err = { ok: false; error: string };

export type OpsStopAdminRow = {
  id: number; salonId: number; level: OpsStopLevel; note: string; stoppedAt: string; releasedAt: string | null;
};

async function requireRoot(): Promise<{ ok: true; userId: string } | Err> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'ログインが必要です' };
  if (user.id !== ADMIN_UUID) return { ok: false, error: '管理者専用です' };
  return { ok: true, userId: user.id };
}

const SELECT = 'id, salon_id, level, note, stopped_at, released_at';

function toRow(r: Record<string, unknown>): OpsStopAdminRow | null {
  if (!isOpsStopLevel(r.level)) return null;
  return {
    id: Number(r.id),
    salonId: Number(r.salon_id),
    level: r.level,
    note: (r.note as string | null) ?? '',
    stoppedAt: String(r.stopped_at),
    releasedAt: (r.released_at as string | null) ?? null,
  };
}

function missingTable(message: string): boolean {
  return /salon_ops_stops/.test(message) && /does not exist|schema cache|Could not find/i.test(message);
}

/** いま止めている店の一覧（掲載店舗一覧の札に使う） */
export async function listActiveOpsStops(): Promise<{ ok: true; data: OpsStopAdminRow[] } | Err> {
  const auth = await requireRoot();
  if (!auth.ok) return auth;
  const { data, error } = await createServiceClient()
    .from('salon_ops_stops').select(SELECT).is('released_at', null).order('stopped_at', { ascending: false }).limit(1000);
  if (error) return missingTable(error.message) ? { ok: true, data: [] } : { ok: false, error: `読み込めませんでした（${error.message}）` };
  return { ok: true, data: (data ?? []).map((r) => toRow(r as Record<string, unknown>)).filter((r): r is OpsStopAdminRow => r !== null) };
}

/** 1店の、いまの状態と履歴（新しい順・20件まで） */
export async function getSalonOpsStops(salonId: number): Promise<{ ok: true; ready: boolean; data: OpsStopAdminRow[] } | Err> {
  const auth = await requireRoot();
  if (!auth.ok) return auth;
  if (!Number.isInteger(salonId) || salonId <= 0) return { ok: false, error: '店舗が不正です' };
  const { data, error } = await createServiceClient()
    .from('salon_ops_stops').select(SELECT).eq('salon_id', salonId).order('stopped_at', { ascending: false }).limit(20);
  if (error) return missingTable(error.message) ? { ok: true, ready: false, data: [] } : { ok: false, error: `読み込めませんでした（${error.message}）` };
  return { ok: true, ready: true, data: (data ?? []).map((r) => toRow(r as Record<string, unknown>)).filter((r): r is OpsStopAdminRow => r !== null) };
}

/** 止める。★ すでに止めている店は断る（段階を変えるときは、いったん戻してから） */
export async function stopSalonOps(input: { salonId: number; note?: string }): Promise<{ ok: true } | Err> {
  const auth = await requireRoot();
  if (!auth.ok) return auth;
  const salonId = Number(input.salonId);
  if (!Number.isInteger(salonId) || salonId <= 0) return { ok: false, error: '店舗が不正です' };
  const note = String(input.note ?? '').trim().slice(0, 500);
  const svc = createServiceClient();
  const { data: salon, error: salonErr } = await svc.from('salons').select('id').eq('id', salonId).maybeSingle();
  if (salonErr || !salon) return { ok: false, error: '店舗が見つかりません' };
  const { data: cur, error: curErr } = await svc.from('salon_ops_stops').select('id').eq('salon_id', salonId).is('released_at', null).limit(1).maybeSingle();
  if (curErr) return { ok: false, error: missingTable(curErr.message) ? '先に SQL（追加SQL_第2217便）を流してください' : `読み込めませんでした（${curErr.message}）` };
  if (cur) return { ok: false, error: 'この店舗は、すでに止めています' };
  const { error } = await svc.from('salon_ops_stops').insert({ salon_id: salonId, level: 'ops', note: note || null, stopped_by: auth.userId });
  if (error) return { ok: false, error: `止められませんでした（${error.message}）` };
  return { ok: true };
}

// ★ 第2219便: 掲載の終了・戻しのあと、公開ページの保存（ISR）を無効にする。
//   ★ 実URLの revalidatePath は効かないので、ルートの雛形で指定する（禁則227）。
//   ★ 失敗しても止めない（10分〜24時間で自分で入れ替わる。画面には結果を返す）。
function revalidateAfterListingChange(): void {
  try {
    revalidatePath('/');
    revalidatePath('/area/[slug]', 'page');
    revalidatePath('/salons');
    revalidatePath('/ranking');
    revalidatePath('/salon/[id]', 'layout');
    revalidatePath('/therapist/[id]', 'layout');
    revalidatePath('/therapists');
    revalidatePath('/working');
    revalidatePath('/working/[area]', 'page');
    revalidatePath('/diary');
    revalidatePath('/diary/[diary_id]', 'page');
    revalidatePath('/jobs');
    revalidatePath('/jobs/[id]', 'page');
    revalidatePath('/hp/[slug]', 'layout');
    revalidatePath('/sitemap.xml');
  } catch (e) {
    console.error('[opsStop] ページの保存を無効にできませんでした', e);
  }
}

type EndedPrev = {
  listing_plan?: string | null;
  jobs_enabled?: boolean | null;
  hp_status?: string | null;
  therapist_ids?: number[];
  job_ids?: number[];
};

const idList = (v: unknown): number[] =>
  Array.isArray(v) ? v.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0) : [];

/**
 * ★ 第2219便: 掲載を終了する（第2段階）。操作を止めている店（'ops'）からも、そのまま進める。
 *   戻り値の therapists・jobs は、非公開にした数（画面に出す）。
 */
export async function endSalonListing(input: { salonId: number; note?: string }): Promise<{ ok: true; therapists: number; jobs: number } | Err> {
  const auth = await requireRoot();
  if (!auth.ok) return auth;
  const salonId = Number(input.salonId);
  if (!Number.isInteger(salonId) || salonId <= 0) return { ok: false, error: '店舗が不正です' };
  const note = String(input.note ?? '').trim().slice(0, 500);
  const svc = createServiceClient();

  // いまの状態を全部読んでから始める（どれか読めなければ、何も変えずに戻る）
  const [salonRes, curRes, thRes, jobRes, hpRes] = await Promise.all([
    svc.from('salons').select('id, listing_plan, jobs_enabled').eq('id', salonId).maybeSingle(),
    svc.from('salon_ops_stops').select('id, level, note').eq('salon_id', salonId).is('released_at', null).limit(1).maybeSingle(),
    readAllRows((lo, hi) => svc.from('therapists').select('id').eq('salon_id', salonId).eq('is_active', true).order('id').range(lo, hi)), // ★ 第2254便: .limit(2000) は効かない → 最後まで読む
    svc.from('salon_jobs').select('id').eq('salon_id', salonId).eq('is_active', true).limit(500),
    svc.from('salon_sites').select('status').eq('salon_id', salonId).maybeSingle(),
  ]);
  if (salonRes.error || !salonRes.data) return { ok: false, error: '店舗が見つかりません' };
  if (curRes.error) return { ok: false, error: missingTable(curRes.error.message) ? '先に SQL（追加SQL_第2217便）を流してください' : `読み込めませんでした（${curRes.error.message}）` };
  if (thRes.error) return { ok: false, error: `セラピストを読めませんでした（${thRes.error.message}）` };
  if (jobRes.error) return { ok: false, error: `求人を読めませんでした（${jobRes.error.message}）` };
  if (hpRes.error) return { ok: false, error: `公式HPの状態を読めませんでした（${hpRes.error.message}）` };
  if (curRes.data && curRes.data.level === 'ended') return { ok: false, error: 'この店舗は、すでに掲載を終了しています' };
  if ((salonRes.data.listing_plan as string | null) === 'free') {
    return { ok: false, error: 'この店舗は、すでに無料掲載枠です（掲載プランを本契約に戻してから行ってください）' };
  }

  const therapistIds = idList((thRes.data ?? []).map((r) => r.id));
  const jobIds = idList((jobRes.data ?? []).map((r) => r.id));
  const prev: EndedPrev = {
    listing_plan: (salonRes.data.listing_plan as string | null) ?? 'standard',
    jobs_enabled: salonRes.data.jobs_enabled === true,
    hp_status: (hpRes.data?.status as string | null) ?? null,
    therapist_ids: therapistIds,
    job_ids: jobIds,
  };

  // ① 停止の行（先に入れる）。操作を止めている行があれば、その行を掲載終了に書き換える（止めたまま、すき間を作らない）
  if (curRes.data) {
    const merged = [String(curRes.data.note ?? '').trim(), note].filter(Boolean).join(' ／ ').slice(0, 500);
    const { error } = await svc.from('salon_ops_stops')
      .update({ level: 'ended', prev, note: merged || null })
      .eq('id', curRes.data.id).is('released_at', null);
    if (error) return { ok: false, error: `掲載を終了できませんでした（${error.message}）` };
  } else {
    const { error } = await svc.from('salon_ops_stops').insert({ salon_id: salonId, level: 'ended', prev, note: note || null, stopped_by: auth.userId });
    if (error) return { ok: false, error: `掲載を終了できませんでした（${error.message}）` };
  }

  const half = (what: string, message: string): Err => {
    revalidateAfterListingChange();
    return {
    ok: false,
    error: `停止の記録は入りましたが、${what}を変えられませんでした（${message}）。「元に戻す」を押すと、変えた所まで元に戻ります。`,
    };
  };

  // ② セラピストを非公開に（今すぐの4列も落とす。出勤の予定は消さない＝戻したとき元どおり）
  if (therapistIds.length > 0) {
    const { error } = await svc.from('therapists')
      .update({ is_active: false, is_available_now: false, available_until: null, is_available_now_cast: false, available_until_cast: null })
      .eq('salon_id', salonId).in('id', therapistIds);
    if (error) return half('セラピスト', error.message);
  }
  // ③ 求人を非公開に
  if (jobIds.length > 0) {
    const { error } = await svc.from('salon_jobs')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('salon_id', salonId).in('id', jobIds);
    if (error) return half('求人', error.message);
  }
  // ④ 掲載プランを無料枠に・求人タブを OFF
  {
    const { error } = await svc.from('salons').update({ listing_plan: 'free', jobs_enabled: false }).eq('id', salonId);
    if (error) return half('掲載プラン', error.message);
  }
  // ⑤ 公式HP が公開中なら停止中に（制作中のものは触らない）
  if (prev.hp_status === 'live') {
    const { error } = await svc.from('salon_sites')
      .update({ status: 'suspended', updated_at: new Date().toISOString() })
      .eq('salon_id', salonId).eq('status', 'live');
    if (error) return half('公式HP', error.message);
  }
  revalidateAfterListingChange();
  return { ok: true, therapists: therapistIds.length, jobs: jobIds.length };
}

/** 元に戻す。掲載を終了した店（'ended'）は、控えのとおりにデータを戻してから行を閉じる */
export async function releaseSalonOps(input: { salonId: number }): Promise<{ ok: true; wasEnded: boolean } | Err> {
  const auth = await requireRoot();
  if (!auth.ok) return auth;
  const salonId = Number(input.salonId);
  if (!Number.isInteger(salonId) || salonId <= 0) return { ok: false, error: '店舗が不正です' };
  const svc = createServiceClient();
  const { data: cur, error: curErr } = await svc
    .from('salon_ops_stops').select('id, level, prev').eq('salon_id', salonId).is('released_at', null).limit(1).maybeSingle();
  if (curErr) return { ok: false, error: `読み込めませんでした（${curErr.message}）` };
  if (!cur) return { ok: false, error: 'この店舗は止めていません' };

  const wasEnded = cur.level === 'ended';
  if (wasEnded) {
    const prev = ((cur.prev as EndedPrev | null) ?? {}) as EndedPrev;
    const fail = (what: string, message: string): Err => ({ ok: false, error: `${what}を戻せませんでした（${message}）。止めたままです。もう一度お試しください。` });
    // 掲載プラン・求人タブ（先に戻す＝セラピストを公開に戻したとき、店舗ページが無料枠の表示のままにならないように）
    {
      const { error } = await svc.from('salons')
        .update({ listing_plan: prev.listing_plan === 'free' ? 'free' : 'standard', jobs_enabled: prev.jobs_enabled === true })
        .eq('id', salonId);
      if (error) return fail('掲載プラン', error.message);
    }
    const therapistIds = idList(prev.therapist_ids);
    if (therapistIds.length > 0) {
      const { error } = await svc.from('therapists').update({ is_active: true }).eq('salon_id', salonId).in('id', therapistIds);
      if (error) return fail('セラピスト', error.message);
    }
    const jobIds = idList(prev.job_ids);
    if (jobIds.length > 0) {
      const { error } = await svc.from('salon_jobs')
        .update({ is_active: true, updated_at: new Date().toISOString() })
        .eq('salon_id', salonId).in('id', jobIds);
      if (error) return fail('求人', error.message);
    }
    if (prev.hp_status === 'live') {
      const { error } = await svc.from('salon_sites')
        .update({ status: 'live', updated_at: new Date().toISOString() })
        .eq('salon_id', salonId).eq('status', 'suspended');
      if (error) return fail('公式HP', error.message);
    }
  }

  const { data, error } = await svc
    .from('salon_ops_stops')
    .update({ released_at: new Date().toISOString(), released_by: auth.userId })
    .eq('id', cur.id).is('released_at', null).select('id');
  if (error) return { ok: false, error: `戻せませんでした（${error.message}）` };
  if (!data || data.length === 0) return { ok: false, error: 'この店舗は止めていません' };
  if (wasEnded) revalidateAfterListingChange();
  return { ok: true, wasEnded };
}
