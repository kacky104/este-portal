import { after } from 'next/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { startRelayFlow } from '@/app/lib/media/relayFlow';
import { loadWorkInputHash } from '@/app/lib/media/workInputHash';
import { canSkipAutoPush } from '@/lib/workInputHash';
import { getBusinessDateJST } from '@/lib/dutyStatus';

// 当日の出勤を保存したら、10分の周を待たずにサイトへ送る（第2110便・2026-12-11・カッキーさん 案A）。
//
// ★ きっかけ: オイルクエスト様「その日に出勤を足しても、サイトへの反映が遅いとセラピストから言われる」。
//   今までは保存しても送らず、10分ごとの周（media-auto-push）＋同じ枠は20分あける決まりで、最長30〜40分かかっていた。
// ★ 送るのは【今日の営業日の出勤が変わった】ときだけ。翌日以降の変更は今までどおり周で送る（相手サイトへ行く回数を増やさない）。
// ★ 送り方は自動の周とまったく同じ（intent='work_auto'・指紋が前回の同期と同じなら行かない・自動更新中の枠だけ・コネックエフの店だけ）。
//   ★ 中身（何を送るか）は中継の段で DB を読み直して決まる＝続けて何人か直しても、まとめて1回で送られる。
// ★ 1分あけてから引き取らせる（not_before）。続けて保存したぶんを同じ1回にまとめるため。
//   ★ その1分の間に保存し直しても、同じ枠の流れが積まれている（busy）ので二重にはならない。
// ★ 保存の応答は待たせない（after() で応答を返したあとに動く）。ここで失敗しても保存は成功のまま（周が拾う）。
// ★ 'use server' ではない（サーバーの部品）。呼ぶのは server action だけ。

const KICK_DELAY_SEC = 60;
const STEP_SEC = 20;

type ShiftLike = { is_active?: boolean | null; start_time?: string | null; end_time?: string | null };

/** 出勤の行を「入っている時間」の文字に（出勤なし＝''）。時刻は HH:MM にそろえる */
function shiftKey(r: ShiftLike | undefined | null): string {
  if (!r || r.is_active !== true) return '';
  return `${String(r.start_time ?? '').slice(0, 5)}-${String(r.end_time ?? '').slice(0, 5)}`;
}

/** 今日の営業日（朝6時区切り） */
export function todayBusinessDate(): string {
  return getBusinessDateJST();
}

/**
 * 保存する前の今日の出勤を読む（therapist_id → 時間の文字）。★ 読めなければ null（＝変わったかどうか分からない→送る側に倒す）
 */
export async function readTodayShiftKeys(
  svc: ReturnType<typeof createServiceClient>,
  therapistIds: number[],
): Promise<Map<number, string> | null> {
  const ids = [...new Set(therapistIds.filter((n) => Number.isFinite(n)))];
  const out = new Map<number, string>();
  if (ids.length === 0) return out;
  const { data, error } = await svc.from('therapist_schedules')
    .select('therapist_id, is_active, start_time, end_time')
    .in('therapist_id', ids).eq('schedule_date', todayBusinessDate());
  if (error) return null;
  for (const r of data ?? []) out.set(Number(r.therapist_id), shiftKey(r as ShiftLike));
  return out;
}

/** 保存する行のうち、今日の分が前と変わったか */
export function todayChanged(
  before: Map<number, string> | null,
  rows: Array<{ therapist_id: number | string; schedule_date: string } & ShiftLike>,
): boolean {
  const today = todayBusinessDate();
  const todays = rows.filter((r) => r.schedule_date === today);
  if (todays.length === 0) return false;
  if (!before) return true;
  return todays.some((r) => (before.get(Number(r.therapist_id)) ?? '') !== shiftKey(r));
}

/**
 * ★ 応答を返したあとに、その店の「自動更新中」の枠へ出勤を送り始める。
 *   salonId が分からないときは therapistId から引く。
 */
export function kickTodayWorkPushAfter(input: { salonId?: number | null; therapistId?: number | null; reason: string }): void {
  try {
    after(async () => {
      try {
        await kickTodayWorkPush(input);
      } catch (e) {
        console.error('[work-kick] 当日の出勤をすぐ送れなかった（10分ごとの周が拾う）', input.reason, e instanceof Error ? e.message : 'unknown');
      }
    });
  } catch (e) {
    // after() が使えない所から呼ばれた。保存は成功のまま（周が拾う）
    console.error('[work-kick] after() を使えなかった', input.reason, e instanceof Error ? e.message : 'unknown');
  }
}

export async function kickTodayWorkPush(input: { salonId?: number | null; therapistId?: number | null; reason: string }): Promise<{ started: string[]; skipped: Array<{ target: string; why: string }> }> {
  const svc = createServiceClient();
  let salonId = Number(input.salonId);
  if (!Number.isFinite(salonId) || salonId <= 0) {
    if (input.therapistId == null) return { started: [], skipped: [] };
    const { data: t } = await svc.from('therapists').select('salon_id').eq('id', input.therapistId).maybeSingle();
    salonId = Number(t?.salon_id);
    if (!Number.isFinite(salonId) || salonId <= 0) return { started: [], skipped: [] };
  }

  // ★ 自動の周と同じ条件: 有効・自動更新中（write_auto）・コネックエフに切り替えている店
  const { data: sources, error } = await svc
    .from('salon_import_sources')
    .select('salon_id, provider, slot, auto_synced_hash, auto_synced_at, salons!inner(conecf_enabled_at)')
    .eq('salon_id', salonId)
    .eq('is_enabled', true)
    .eq('link_mode', 'write_auto')
    .not('salons.conecf_enabled_at', 'is', null);
  if (error) throw new Error('連携の枠を読めなかった: ' + error.message);

  const now = new Date();
  const started: string[] = [];
  const skipped: Array<{ target: string; why: string }> = [];
  for (const r of (sources ?? []) as Array<{ salon_id: number; provider: string; slot: number; auto_synced_hash: string | null; auto_synced_at: string | null }>) {
    const target = `${r.salon_id}/${r.provider}#${r.slot}`;
    let inputHash: string | null = null;
    try {
      inputHash = await loadWorkInputHash(svc, { salonId: r.salon_id, provider: r.provider, slot: r.slot, nowMs: now.getTime() });
    } catch { /* 指紋が作れなくても送る（周と同じ） */ }
    if (inputHash && canSkipAutoPush({ hash: inputHash, syncedHash: r.auto_synced_hash, syncedAt: r.auto_synced_at, now })) {
      skipped.push({ target, why: '前回の同期から変わっていない' });
      continue;
    }
    const notBefore = new Date(now.getTime() + (KICK_DELAY_SEC + started.length * STEP_SEC) * 1000).toISOString();
    const res = await startRelayFlow({
      salonId: r.salon_id, provider: r.provider, slot: r.slot,
      intent: 'work_auto',
      actor: 'system:save-push',
      ...(inputHash ? { autoInputHash: inputHash } : {}),
      notBefore,
      // ★ 第2117便: 枠がふさがっていたら断らずに順番待ち（エステ魂で出勤が30時間通らなかった）
      whenBusy: 'wait',
    });
    if (res.ok) started.push(target);
    else skipped.push({ target, why: res.note });
  }
  if (started.length > 0) console.log('[work-kick] 当日の出勤をすぐ送ります', input.reason, started.join(', '));
  return { started, skipped };
}
