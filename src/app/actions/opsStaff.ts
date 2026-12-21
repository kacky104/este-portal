'use server';

// 運営スタッフの名簿と、お店への入り口（第2142便・2026-12-20・カッキーさん）。判定は lib/opsStaff.ts。
// ★ admin〜 は運営本人だけ。enterSalonAsStaff は動いているスタッフ（と運営本人）だけ。
import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { ADMIN_UUID } from '@/app/lib/admin';
import { isActiveOpsStaff, readOpsStaffHidden, staffEntryExpiresAt, staffMayOperate } from '@/app/lib/opsStaff';
import { cleanOpsStaffItems, type OpsStaffItem } from '@/lib/opsStaffItems';
import { staffPinExpiresAt } from '@/app/lib/opsStaffPin';
import { isCrmActive } from '@/app/lib/crm/auth';
import { CRM_ORIGIN } from '@/lib/crmHost';
import { CONECF_ORIGIN } from '@/lib/conecfHost';

type Err = { ok: false; error: string };
export type OpsStaffRow = { userId: string; name: string; email: string; isActive: boolean; createdAt: string; stoppedAt: string | null; hidden: OpsStaffItem[]; hasPin: boolean };
export type OpsStaffLogRow = { id: number; staffName: string; salonName: string; service: string; reason: string; memo: string; createdAt: string };

async function currentUserId(): Promise<string | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return user?.id ?? null;
}
async function requireAdmin(): Promise<{ ok: true } | Err> {
  const id = await currentUserId();
  if (!id) return { ok: false, error: 'ログインが必要です' };
  if (id !== ADMIN_UUID) return { ok: false, error: '管理者専用です' };
  return { ok: true };
}

export async function adminListOpsStaff(): Promise<{ ok: true; staff: OpsStaffRow[]; logs: OpsStaffLogRow[] } | Err> {
  const a = await requireAdmin();
  if (!a.ok) return a;
  const svc = createServiceClient();
  const [st, lg, pn] = await Promise.all([ // pn … 4つの数字を決めてあるか（第2163便）
    svc.from('ops_staff').select('user_id, name, is_active, created_at, stopped_at, hidden_items').order('created_at'),
    svc.from('ops_staff_logs').select('id, staff_name, salon_id, service, reason, memo, created_at').order('id', { ascending: false }).limit(100),
    svc.from('ops_staff_pins').select('user_id'),
  ]);
  const pinned = new Set((pn.data ?? []).map((r) => String(r.user_id)));
  if (st.error) return { ok: false, error: `読み込めませんでした: ${st.error.message}` };
  if (lg.error) return { ok: false, error: `読み込めませんでした: ${lg.error.message}` };
  const staff = await Promise.all((st.data ?? []).map(async (r) => {
    const { data } = await svc.auth.admin.getUserById(String(r.user_id));
    return {
      userId: String(r.user_id), name: String(r.name), email: data?.user?.email ?? '（不明）',
      isActive: r.is_active === true, createdAt: String(r.created_at), stoppedAt: (r.stopped_at as string | null) ?? null,
      hidden: cleanOpsStaffItems(r.hidden_items),
      hasPin: pinned.has(String(r.user_id)),
    };
  }));
  const ids = [...new Set((lg.data ?? []).map((r) => Number(r.salon_id)))];
  const names = new Map<number, string>();
  if (ids.length > 0) {
    const { data } = await svc.from('salons').select('id, name').in('id', ids);
    (data ?? []).forEach((s) => names.set(Number(s.id), String(s.name ?? '')));
  }
  return {
    ok: true,
    staff,
    logs: (lg.data ?? []).map((r) => ({
      id: Number(r.id), staffName: String(r.staff_name), salonName: names.get(Number(r.salon_id)) ?? `店舗ID ${r.salon_id}`,
      service: String(r.service), reason: String(r.reason), memo: String(r.memo ?? ''), createdAt: String(r.created_at),
    })),
  };
}

/** メールアドレスで会員を探して、スタッフにする。★ 先に本人がフクエスに会員登録しておく */
export async function adminAddOpsStaff(input: { email: string; name: string; hidden: OpsStaffItem[] }): Promise<{ ok: true } | Err> {
  const a = await requireAdmin();
  if (!a.ok) return a;
  const email = String(input.email ?? '').trim().toLowerCase();
  const name = String(input.name ?? '').trim();
  if (!email.includes('@')) return { ok: false, error: 'メールアドレスを入れてください' };
  if (!name || name.length > 40) return { ok: false, error: '名前を1〜40文字で入れてください' };
  const svc = createServiceClient();
  // ★ supabase-js にはメールで1人を引く口が無いので、ページをめくって完全一致で探す（castInvite.ts と同じ）
  let found: { id: string; confirmed: boolean } | null = null;
  const perPage = 1000;
  for (let page = 1; page <= 100 && !found; page++) {
    const { data, error } = await svc.auth.admin.listUsers({ page, perPage });
    if (error) return { ok: false, error: `会員を探せませんでした: ${error.message}` };
    const u = data.users.find((x) => (x.email ?? '').toLowerCase() === email);
    if (u) found = { id: u.id, confirmed: !!u.email_confirmed_at };
    if (data.users.length < perPage) break;
  }
  if (!found) return { ok: false, error: 'このメールアドレスの会員が見つかりません。先に、ご本人にフクエスの会員登録をしてもらってください' };
  if (!found.confirmed) return { ok: false, error: 'このアカウントは、メールの確認（届いたメールのリンクを押す）がまだ済んでいません' };
  if (found.id === ADMIN_UUID) return { ok: false, error: '運営本人のアカウントです' };
  // ★ お店のアカウントを間違えてスタッフにすると、ほかのお店の情報が見えてしまうので断る
  const { data: own, error: oErr } = await svc.from('salons').select('id').eq('owner_id', found.id).limit(1);
  if (oErr) return { ok: false, error: `確かめられませんでした: ${oErr.message}` };
  if ((own ?? []).length > 0) return { ok: false, error: 'このアカウントは店舗様のアカウントです。スタッフ用に別のメールアドレスで会員登録してもらってください' };
  const { error } = await svc.from('ops_staff').insert({ user_id: found.id, name, hidden_items: cleanOpsStaffItems(input.hidden) });
  if (error) return { ok: false, error: error.code === '23505' ? 'すでに名簿にいます' : `追加できませんでした: ${error.message}` };
  return { ok: true };
}

export async function adminSetOpsStaffActive(input: { userId: string; active: boolean }): Promise<{ ok: true } | Err> {
  const a = await requireAdmin();
  if (!a.ok) return a;
  const active = input.active === true;
  const { data, error } = await createServiceClient().from('ops_staff')
    .update({ is_active: active, stopped_at: active ? null : new Date().toISOString() })
    .eq('user_id', String(input.userId)).select('user_id');
  if (error) return { ok: false, error: `変更できませんでした: ${error.message}` };
  if ((data ?? []).length === 0) return { ok: false, error: '名簿に見つかりません' };
  return { ok: true };
}

/** ★ 第2163便: 4つの数字をリセット（忘れたとき）。次に /staff を開いたとき、本人が決め直す。入れてあったブラウザも入れ直し */
export async function adminResetStaffPin(input: { userId: string }): Promise<{ ok: true } | Err> {
  const a = await requireAdmin();
  if (!a.ok) return a;
  const svc = createServiceClient();
  const id = String(input.userId);
  const s = await svc.from('ops_staff_pin_sessions').delete().eq('user_id', id);
  const p = await svc.from('ops_staff_pins').delete().eq('user_id', id);
  const error = s.error ?? p.error;
  return error ? { ok: false, error: `リセットできませんでした: ${error.message}` } : { ok: true };
}

/**
 * ★ 第2170便（カッキーさん）: 名前を変える。★ 「お店に入った記録」は、入ったときの名前のまま残す（記録は書き換えない）。
 *   ★ 次にお店に入った記録からは、新しい名前で残る。/staff の上の帯なども次に開いたときから新しい名前。
 */
export async function adminRenameOpsStaff(input: { userId: string; name: string }): Promise<{ ok: true } | Err> {
  const a = await requireAdmin();
  if (!a.ok) return a;
  const name = String(input.name ?? '').trim();
  if (!name || name.length > 40) return { ok: false, error: '名前を1〜40文字で入れてください' };
  const { data, error } = await createServiceClient().from('ops_staff')
    .update({ name })
    .eq('user_id', String(input.userId)).select('user_id');
  if (error) return { ok: false, error: `変更できませんでした: ${error.message}` };
  if ((data ?? []).length === 0) return { ok: false, error: '名簿に見つかりません' };
  return { ok: true };
}

/** ★ 第2162便: この人に出さない項目を決める（空＝全部出す）。次の操作からすぐ効く */
export async function adminSetOpsStaffHidden(input: { userId: string; hidden: OpsStaffItem[] }): Promise<{ ok: true } | Err> {
  const a = await requireAdmin();
  if (!a.ok) return a;
  const { data, error } = await createServiceClient().from('ops_staff')
    .update({ hidden_items: cleanOpsStaffItems(input.hidden) })
    .eq('user_id', String(input.userId)).select('user_id');
  if (error) return { ok: false, error: `変更できませんでした: ${error.message}` };
  if ((data ?? []).length === 0) return { ok: false, error: '名簿に見つかりません' };
  return { ok: true };
}

/** /staff の「CRM」「コネックエフ」「マイページ」→ 理由を記録して、開く先を返す。★ 記録できなかったら開かせない */
export async function enterSalonAsStaff(input: { salonId: number; service: 'crm' | 'conecf' | 'mypage'; reason: 'request' | 'trouble'; memo?: string }): Promise<{ ok: true; url: string } | Err> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, error: 'ログインが必要です' };
  const root = userId === ADMIN_UUID;
  const hidden = root ? [] : await readOpsStaffHidden(userId);
  if (hidden === null) return { ok: false, error: '運営スタッフ専用です' };
  const salonId = Number(input.salonId);
  if (!Number.isInteger(salonId) || salonId <= 0) return { ok: false, error: '店舗が不正です' };
  if (input.service !== 'crm' && input.service !== 'conecf' && input.service !== 'mypage') return { ok: false, error: '開く画面が不正です' };
  if (hidden.includes(input.service)) return { ok: false, error: 'この画面は使えない設定になっています' };
  if (!root && !(await staffPinExpiresAt(userId))) return { ok: false, error: '4つの数字を入れ直してください（画面を更新すると出ます）' };
  if (input.reason !== 'request' && input.reason !== 'trouble') return { ok: false, error: '入る理由を選んでください' };
  const svc = createServiceClient();
  const { data: salon, error: sErr } = await svc.from('salons').select('id, crm_until').eq('id', salonId).maybeSingle();
  if (sErr || !salon) return { ok: false, error: '店舗が見つかりません' };
  // ★ 第2145便: マイページは掲載店ならどこでも（契約は CRM・コネックエフだけ）。運営本人は /admin の「オーナーとしてログイン」を使う
  if (root && input.service === 'mypage') return { ok: false, error: '運営本人は、/admin の「オーナーとしてログイン」から入ってください' };
  if (input.service !== 'mypage' && !isCrmActive((salon.crm_until as string | null) ?? null)) return { ok: false, error: 'フクエスCRM・コネックエフの契約が無いお店です' };
  if (!root) {
    const { data: me } = await svc.from('ops_staff').select('name').eq('user_id', userId).maybeSingle();
    const { error } = await svc.from('ops_staff_logs').insert({
      user_id: userId, staff_name: String(me?.name ?? ''), salon_id: salonId, service: input.service, reason: input.reason,
      memo: String(input.memo ?? '').trim().slice(0, 200),
    });
    if (error) return { ok: false, error: `記録できなかったので、開いていません: ${error.message}` };
  }
  // ★ コネックエフは cookie で店を選ぶ作りなので、開いた先の帯（OperatorBar）が act の番号をサーバーに渡す
  if (input.service === 'mypage') return { ok: true, url: `/mypage?salon=${salonId}` };
  return { ok: true, url: input.service === 'conecf' ? `${CONECF_ORIGIN}/?act=${salonId}` : `${CRM_ORIGIN}/?salon=${salonId}` };
}

/**
 * ★ 第2145便: マイページを「運営スタッフとして」開いてよいか。画面が開いたときと、開いているあいだ時々聞く。
 *   ok … 入っていられる時刻つき（jobs … 求人も使ってよいか・第2162便）／staff=true … 名簿にいるが、この店には入っていない（12時間すぎ・別の店）／staff=false … スタッフではない（店舗様など）
 */
export async function checkMypageStaffEntry(salonId: number | null): Promise<{ ok: true; expiresAt: string; jobs: boolean } | { ok: false; staff: boolean }> {
  const userId = await currentUserId();
  if (!userId) return { ok: false, staff: false };
  const until = salonId == null ? null : await staffEntryExpiresAt(userId, Number(salonId), 'mypage');
  if (until) return { ok: true, expiresAt: until, jobs: !((await readOpsStaffHidden(userId)) ?? ['jobs']).includes('jobs') };
  return { ok: false, staff: await isActiveOpsStaff(userId) };
}

/** ★ 第2145便: 上位表示のボタン。DB の関数は持ち主だけなので、スタッフはここから押す（回数は店舗様と同じ財布） */
export async function pressSalonBumpAsStaff(salonId: number): Promise<{ ok?: boolean; error?: string; used?: number; quota?: number; remaining?: number; bumped_at?: string }> {
  const id = Number(salonId);
  if (!(await staffMayOperate(await currentUserId(), id, 'mypage'))) return { ok: false, error: 'この店舗の操作権限がありません' };
  const svc = createServiceClient();
  let res = await svc.rpc('salon_bump_apply', { p_salon_id: id, p_auto: false });
  if (res.error && /permission|denied/i.test(res.error.message)) res = await svc.rpc('salon_bump_auto_run', { p_salon_id: id });
  if (res.error) return { ok: false, error: '実行できませんでした。時間をおいてお試しください。' };
  return (res.data ?? { ok: false, error: '実行できませんでした' }) as { ok?: boolean; error?: string };
}
