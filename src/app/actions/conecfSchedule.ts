'use server';

import { readAllRows } from '@/lib/readAllRows';
import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { getBusinessDateRangeJST, getCalendarDateJST } from '@/lib/dutyStatus';
import { sortTherapistsByManual } from '@/lib/therapistOrder';
import { readConecfGirlOrder } from '@/app/lib/conecf/girlOrder';
import { CONECF_SCHEDULE_DAYS, CONECF_SCHEDULE_DAYS_MAX, CONECF_SCHEDULE_DAYS_MIN, clampScheduleDays, normalizeShifts, type ConecfShift, type ConecfShiftInput } from '@/lib/conecfSchedule';
import { isConecfStopped, CONECF_STOPPED_MESSAGE } from '@/lib/setPlan';
import { operatorActingSalonId, scopeConecfSalon } from '@/app/lib/conecf/actingSalon';
import { kickTodayWorkPushAfter, readTodayShiftKeys, todayChanged } from '@/app/lib/media/workKick';

// コネックエフ「週間スケジュール」の受け口（第399便・1d・2026-09-17）。
// ★ 保存先はフクエスの therapist_schedules（★ /mypage の出勤と同じ行）。★ 保存した時点でフクエスに出る。
// ★ 駅ちか・エステ魂へは「出勤をサイトへ」の自動更新（media-auto-push・30分以内）が拾う。
// ★ 第2110便: ただし【今日の営業日】の出勤が変わったときは、保存のあとすぐ送り始める（lib/media/workKick.ts・1分後に引き取り）
// ★ 書き込みは「コネックエフに切り替え済み」の自店だけ（service_role・列を限定）。

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

async function resolve(write: boolean) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, error: 'ログインが必要です' };
  const svc = createServiceClient();
  // ★ 第1399便: 運営が店を選んでいるときは、その店（lib/conecf/actingSalon.ts）。店舗様は今までどおり自分の店
  const actingId = await operatorActingSalonId(user.id);
  const { data: salon } = await scopeConecfSalon(svc.from('salons').select('id, conecf_enabled_at, crm_until'), user.id, actingId)
    .limit(1).maybeSingle();
  if (!salon) return { ok: false as const, error: '店舗情報が見つかりません' };
  if (write && !salon.conecf_enabled_at) {
    return { ok: false as const, error: '保存するには、ホームで「コネックエフに切り替える」を押してください' };
  }
  // ★ 第1243便: セット（コネックエフ＋フクエスCRM）を OFF にした店は、保存・取り込みを止める（見るのはできる）
  if (write && isConecfStopped({ conecfEnabledAt: salon.conecf_enabled_at as string | null, crmUntil: (salon.crm_until as string | null) ?? null }, getCalendarDateJST())) return { ok: false as const, error: CONECF_STOPPED_MESSAGE };
  return { ok: true as const, svc, salonId: Number(salon.id) };
}

export type ConecfScheduleRow = { id: number; name: string; imageUrl: string | null; isActive: boolean; days: ConecfShift[] };

/** ★ 第1472便: その店の「入れられる日数」（7〜30）。★ 列が無い（SQL 前）・読めないときは 7 */
async function readScheduleDays(svc: ReturnType<typeof createServiceClient>, salonId: number): Promise<number> {
  try {
    const { data, error } = await svc.from('salons').select('conecf_schedule_days').eq('id', salonId).maybeSingle();
    if (error || !data) return CONECF_SCHEDULE_DAYS;
    return clampScheduleDays((data as { conecf_schedule_days?: unknown }).conecf_schedule_days);
  } catch {
    return CONECF_SCHEDULE_DAYS;
  }
}

export async function getConecfSchedule(): Promise<Result<{ salonId: number; days: number; dates: string[]; rows: ConecfScheduleRow[] }>> {
  const r = await resolve(false);
  if (!r.ok) return r;
  const days = await readScheduleDays(r.svc, r.salonId);
  const dates = getBusinessDateRangeJST(days);
  const { data: ts, error } = await r.svc
    .from('therapists')
    .select('id, name, profile_image_url, is_active')
    .eq('salon_id', r.salonId);
  if (error) return { ok: false, error: error.message };
  const ids = (ts ?? []).map((t) => Number(t.id));
  const map = new Map<string, ConecfShift>();
  if (ids.length > 0) {
    const { data: sc, error: scErr } = await readAllRows((lo, hi) => r.svc
      .from('therapist_schedules')
      .select('therapist_id, schedule_date, is_active, start_time, end_time')
      .in('therapist_id', ids)
      .gte('schedule_date', dates[0])
      .lte('schedule_date', dates[dates.length - 1])
      .order('therapist_id').order('schedule_date').range(lo, hi));
    // ★ 第2203便: 読めなかった回に、全員「休み」の画面を出さない（そのまま保存されるおそれがある）
    if (scErr) return { ok: false, error: '出勤を読めませんでした。もう一度お試しください。' };
    (sc ?? []).forEach((x) => map.set(`${x.therapist_id}#${x.schedule_date}`, {
      date: String(x.schedule_date),
      isActive: x.is_active === true,
      start: x.start_time ? String(x.start_time).slice(0, 5) : null,
      end: x.end_time ? String(x.end_time).slice(0, 5) : null,
    }));
  }
  const rows: ConecfScheduleRow[] = (ts ?? []).map((t) => ({
    id: Number(t.id),
    name: (t.name as string | null) ?? '',
    imageUrl: (t.profile_image_url as string | null) ?? null,
    isActive: t.is_active !== false,
    days: dates.map((d) => map.get(`${t.id}#${d}`) ?? { date: d, isActive: false, start: null, end: null }),
  }));
  // ★ 第1384便: セラピスト一覧で店舗様が決めた順と同じ（無ければ今までどおり あいうえお順）
  const order = await readConecfGirlOrder(r.svc, r.salonId);
  return {
    ok: true,
    data: { salonId: r.salonId, days, dates, rows: sortTherapistsByManual(rows, (x) => x.id, (x) => x.name, (x) => !x.isActive, order) },
  };
}

export async function saveConecfSchedule(input: {
  changes: Array<{ therapistId: number; shifts: ConecfShiftInput[] }>;
}): Promise<Result<{ therapists: number; days: number }>> {
  const r = await resolve(true);
  if (!r.ok) return r;
  // ★ 第1472便: 入れてよい日付は今日から最大30日（日数を変えた直後に、前の画面から保存されても断らないように上限で見る）
  const dates = getBusinessDateRangeJST(CONECF_SCHEDULE_DAYS_MAX);
  const changes = Array.isArray(input.changes) ? input.changes : [];
  if (changes.length === 0) return { ok: true, data: { therapists: 0, days: 0 } };

  const ids = [...new Set(changes.map((c) => Number(c.therapistId)))];
  const { data: own } = await r.svc.from('therapists').select('id, is_active').eq('salon_id', r.salonId).in('id', ids);
  const ownMap = new Map((own ?? []).map((t) => [Number(t.id), t.is_active !== false]));

  const rows: Array<Record<string, unknown>> = [];
  for (const c of changes) {
    const id = Number(c.therapistId);
    if (!ownMap.has(id)) return { ok: false, error: 'ほかの店舗のセラピストは保存できません' };
    const n = normalizeShifts(c.shifts, dates);
    if (!n.ok) return n;
    // ★ 非公開の方に出勤は入れない（setTherapistActive が先の出勤を外す決めごとと合わせる）
    if (ownMap.get(id) === false && n.shifts.some((s) => s.isActive)) {
      return { ok: false, error: '非公開の方には出勤を入れられません。先に公開にしてください' };
    }
    n.shifts.forEach((s) => rows.push({
      therapist_id: id, schedule_date: s.date, is_active: s.isActive, start_time: s.start, end_time: s.end,
      // ★ 第406便: 人が入れた行の印（imported_at = null）。★ 「駅ちかから最初に1回だけ取り込む」がこの日を残すため
      imported_at: null,
    }));
  }
  // ★ 第2110便: 今日の出勤が変わるかを、保存する前の行と比べる
  const beforeToday = await readTodayShiftKeys(r.svc, ids);
  const { error } = await r.svc.from('therapist_schedules').upsert(rows, { onConflict: 'therapist_id,schedule_date' });
  if (error) return { ok: false, error: `保存に失敗しました: ${error.message}` };
  if (todayChanged(beforeToday, rows as Array<{ therapist_id: number; schedule_date: string; is_active: boolean; start_time: string | null; end_time: string | null }>)) {
    kickTodayWorkPushAfter({ salonId: r.salonId, reason: 'conecf-schedule' });
  }
  return { ok: true, data: { therapists: ids.length, days: rows.length } };
}

/** ★ 第1472便（カッキーさん）: 週間スケジュールで入れられる日数（7〜30日）を変える。店舗様ごと（salons.conecf_schedule_days） */
export async function setConecfScheduleDays(days: number): Promise<Result<{ days: number }>> {
  const r = await resolve(false);
  if (!r.ok) return r;
  const n = Math.trunc(Number(days));
  if (!Number.isFinite(n) || n < CONECF_SCHEDULE_DAYS_MIN || n > CONECF_SCHEDULE_DAYS_MAX) {
    return { ok: false, error: `日数は${CONECF_SCHEDULE_DAYS_MIN}〜${CONECF_SCHEDULE_DAYS_MAX}日から選んでください` };
  }
  const { error } = await r.svc.from('salons').update({ conecf_schedule_days: n }).eq('id', r.salonId);
  if (error) return { ok: false, error: /conecf_schedule_days/.test(error.message) ? '準備がまだです（運営にお問い合わせください）' : `保存に失敗しました: ${error.message}` };
  return { ok: true, data: { days: n } };
}
