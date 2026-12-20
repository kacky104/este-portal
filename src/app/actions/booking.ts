'use server';

import { createClient } from '@/app/lib/supabase/server';
import { createPublicClient } from '@/app/lib/supabase/public';
import { createServiceClient } from '@/app/lib/supabase/service';
import { ADMIN_UUID } from '@/app/lib/admin';
import { staffMayOperate } from '@/app/lib/opsStaff';
import { getBusinessDateJST } from '@/lib/dutyStatus';
import { buildSlots, scheduleWindowUtc, jstWallToUtc, SLOT_STEP_MIN, type Slot } from '@/app/lib/booking/slots';
// ★ 第1113便: 予約ボードの「読む」部分と型は src/app/lib/booking/boardData.ts へ（フクエスCRM と共有・認証はこちら）
import {
  loadBookingBoard, parseBookingCourses, normalizeIntervalMin, shiftDateStr, isValidIntervalMin,
  type BookingCourse, type OwnerBooking, type BookingBoardData,
} from '@/app/lib/booking/boardData';
import { normalizeCallbackPref, callbackPrefLabel } from '@/app/lib/booking/callbackPref';
import { SALON_BOOKINGS_LIMIT, BOOKING_NAME_MAX, BOOKING_NOTE_MAX, BOOKING_SALON_PER_HOUR } from '@/app/lib/booking/limits';
import { BOOKING_SOURCE_WEB, BOOKING_SOURCE_MANUAL } from '@/app/lib/booking/source';
import { sendBookingMail, sendBookingTestMail } from '@/app/lib/booking/sendBookingMail';
import { after } from 'next/server';
import { placeBookingCall } from '@/app/lib/booking/bookingCall';
import { isValidEmail, normalizeEmail } from '@/app/lib/validation/email';
import { normalizePhone } from '@/app/lib/validation/phone';
import { linkBookingCustomer } from '@/app/lib/crm/linkCustomer';
import { breakBlocks, breakConflict } from '@/app/lib/crm/breakGuard';
import { sharedRoomBlocks } from '@/app/lib/crm/roomShare';
import { dbMessage } from '@/app/lib/crm/dbError';
import { FREE_LANE_MAX, overlapLimit } from '@/app/lib/booking/freeLane';
import { bookingSlotLabel } from '@/lib/bookingDayLabel';

// ネット予約フェーズ1（客向け予約フロー）のサーバーアクション群。
//
// 方針：
//  - therapists / therapist_schedules は公開SELECT可のため createPublicClient で読む。
//  - salon_bookings は公開SELECTポリシー無し（客は読めない）。枠計算・予約一覧・INSERT の
//    再検証はすべて createServiceClient（service_role）でサーバー側完結させる。
//  - getSlots がクライアントへ返すのは slot_start/slot_end 由来の state と時刻ラベルのみ。
//    氏名・電話などの個人情報は一切返さない。

export type BookableTherapist = { id: number; name: string; profileImageUrl: string | null };
export type ScheduleDay = { date: string; start: string; end: string };
// ★ 第1113便: BookingCourse・parseBookingCourses は boardData.ts へ（★ 'use server' のファイルでは型の再エクスポート（export type { }）も弾かれるので、使う側は boardData.ts から import する）

/** そのサロンで指名予約できるセラピスト一覧（is_active のみ）。公開情報。 */
export async function getBookableTherapists(salonId: number): Promise<BookableTherapist[]> {
  if (!Number.isFinite(salonId)) return [];
  const supabase = createPublicClient();
  const { data, error } = await supabase
    .from('therapists')
    .select('id, name, profile_image_url')
    .eq('salon_id', salonId)
    .eq('is_active', true)
    .order('id', { ascending: true });
  if (error || !data) return [];
  return data.map((t) => ({
    id: Number(t.id),
    name: (t.name as string | null) ?? '(名前未設定)',
    profileImageUrl: (t.profile_image_url as string | null) ?? null,
  }));
}

/** サロンの予約可否＋予約コースをまとめて返す（book ページの初期表示用）。 */
export async function getSalonBookingConfig(
  salonId: number,
): Promise<{ enabled: boolean; courses: BookingCourse[] }> {
  if (!Number.isFinite(salonId)) return { enabled: false, courses: [] };
  const supabase = createPublicClient();
  const { data, error } = await supabase
    .from('salons')
    .select('booking_enabled, booking_courses')
    .eq('id', salonId)
    .maybeSingle();
  if (error || !data) return { enabled: false, courses: [] };
  return {
    enabled: Boolean(data.booking_enabled),
    courses: parseBookingCourses(data.booking_courses),
  };
}

/** そのセラピストの出勤日（当日〜7日先・JST基準・is_active）を返す。 */
export async function getTherapistScheduleDays(therapistId: number): Promise<ScheduleDay[]> {
  if (!Number.isFinite(therapistId)) return [];
  const supabase = createPublicClient();
  const from = getBusinessDateJST(0);
  const to = getBusinessDateJST(7);
  const { data, error } = await supabase
    .from('therapist_schedules')
    .select('schedule_date, start_time, end_time, is_active')
    .eq('therapist_id', therapistId)
    .eq('is_active', true)
    .gte('schedule_date', from)
    .lte('schedule_date', to)
    .order('schedule_date', { ascending: true });
  if (error || !data) return [];
  return data
    .filter((r) => r.start_time && r.end_time)
    .map((r) => ({
      date: r.schedule_date as string,
      start: String(r.start_time).slice(0, 5),
      end: String(r.end_time).slice(0, 5),
    }));
}

// 指定セラピスト・出勤枠に重なる既存予約（slot_start/slot_end のみ）を service_role で取得。
async function fetchOverlappingBookings(
  therapistId: number,
  startUtc: Date,
  endUtc: Date,
): Promise<{ slot_start: string; slot_end: string }[]> {
  const svc = createServiceClient();
  // 重なり判定：booking.slot_start < windowEnd かつ booking.slot_end > windowStart。
  // status='cancelled' は枠を塞がない（＝キャンセルで枠が解放される）ため除外する。
  const { data, error } = await svc
    .from('salon_bookings')
    .select('slot_start, slot_end')
    .eq('therapist_id', therapistId)
    .neq('status', 'cancelled')
    .lt('slot_start', endUtc.toISOString())
    .gt('slot_end', startUtc.toISOString());
  if (error || !data) return [];
  return data.map((b) => ({
    slot_start: b.slot_start as string,
    slot_end: b.slot_end as string,
  }));
}

// 施術後のインターバル（分）を安全な値に正規化する（2026-08-15）。
// 許可値以外・null・未設定はすべて 0（＝インターバルなし＝従来と同じ挙動）。
// ★ 第1113便: normalizeIntervalMin は boardData.ts へ

// supabase-js のネスト結合（therapists!inner(salons!inner(...))）は、型の上では
// オブジェクトにも配列にもなり得る。どちらでも先頭を取り出せるようにする。
function firstOfRelation(v: unknown): Record<string, unknown> | null {
  if (Array.isArray(v)) return (v[0] as Record<string, unknown>) ?? null;
  if (v && typeof v === 'object') return v as Record<string, unknown>;
  return null;
}

/** 指定セラピスト・日付・コース時間で、15分刻みの枠配列を返す（個人情報は返さない）。 */
export async function getSlots(
  therapistId: number,
  dateISO: string,
  courseMin: number,
): Promise<Slot[]> {
  if (!Number.isFinite(therapistId) || !dateISO || !Number.isInteger(courseMin) || courseMin <= 0) {
    return [];
  }
  const supabase = createPublicClient();
  // therapists!inner→salons!inner の連鎖で、非表示サロン（anon RLSで不可視）所属の
  // セラピストの枠は取得できない（＝空配列＝予約不可）。
  const { data: sched, error } = await supabase
    .from('therapist_schedules')
    .select('schedule_date, start_time, end_time, is_active, therapists!inner(salons!therapists_salon_id_fkey!inner(id, default_interval_min))')
    .eq('therapist_id', therapistId)
    .eq('schedule_date', dateISO)
    .eq('is_active', true)
    .eq('therapists.salons.is_hidden', false)
    .maybeSingle();
  if (error || !sched || !sched.start_time || !sched.end_time) return [];

  const start = String(sched.start_time).slice(0, 5);
  const end = String(sched.end_time).slice(0, 5);
  const { startUtc, endUtc } = scheduleWindowUtc(dateISO, start, end);

  // ★ フクエスCRMの休憩の時間は埋まり扱い（第557便）。休憩の時刻そのものは公開側に出さない。
  // ★ 第1669便: 提携店と同じ部屋を使う日は、相手の店の予約の時間も埋まり扱い（きほ＝かるあ を両店で同じ時間に取れないように）
  const svcForBlocks = createServiceClient();
  const existingBookings = [
    ...(await fetchOverlappingBookings(therapistId, startUtc, endUtc)),
    ...(await breakBlocks(svcForBlocks, therapistId, startUtc, endUtc)),
    ...(await sharedRoomBlocks(svcForBlocks, therapistId, startUtc, endUtc)).map((b) => ({ slot_start: b.slot_start, slot_end: b.slot_end })),
  ];

  // 店舗設定のインターバル（2026-08-15）。ネスト結合の salons から読む。
  // 取れなければ 0＝従来と同じ挙動（枠計算が壊れて予約できなくなるより安全側）。
  const intervalMin = normalizeIntervalMin(
    firstOfRelation(firstOfRelation(sched.therapists)?.salons)?.default_interval_min,
  );

  return buildSlots({
    scheduleDate: dateISO,
    start,
    end,
    existingBookings,
    courseMin,
    intervalMin,
    now: new Date(),
  });
}

export type CreateBookingInput = {
  salonId: number;
  therapistId: number;
  courseName: string;
  courseMin: number;
  slotStartISO: string;
  customerName: string;
  customerTel: string;
  note: string;
  callbackPref: string;
};

export type CreateBookingResult =
  | { ok: true }
  | { ok: false; error: 'disabled' | 'slot_taken' | 'invalid' | 'duplicate_booking' | 'rate_limited' | 'salon_busy' | string };

// ★ 第1705便: 文字数の上限と1店1時間の件数は lib/booking/limits.ts（'use server' のファイルは定数を export できない）

// slotStart（UTC）が属する JST 日付を返す（"YYYY-MM-DD"）。
function jstDateOf(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(d);
}

// 予約枠を JST の "M/D(曜) HH:MM〜HH:MM" に整形（通知メール本文用）。
/**
 * 「予約枠の取り合いに負けた」ことを表すDBエラーかどうか（2026-08-16）。
 *
 *   23505 = unique_violation    … UNIQUE(therapist_id, slot_start)。開始時刻が完全に一致したとき。
 *   23P01 = exclusion_violation … salon_bookings_no_overlap（2026-08-16 追加の EXCLUDE 制約）。
 *                                 開始はずれるが時間帯が重なるとき。
 *
 * ★ EXCLUDE 制約は 23505 ではなく 23P01 を返す。ここに 23P01 を入れ忘れると、
 *   利用者の画面に「conflicting key value violates exclusion constraint ...」という
 *   生のDBメッセージがそのまま出る。制約を足したら必ずこの関数も見直すこと。
 */
function isSlotConflictError(code: string | undefined): boolean {
  return code === '23505' || code === '23P01';
}

// ★ 第2046便: 深夜の予約は営業日で書く（11/28 1:00 → 「11/27(金) の深夜 翌1:00〜…（日付は 11/28(土) …）」）。決まりは lib/bookingDayLabel.ts
function formatSlotLabelJST(startISO: string, endISO: string): string {
  return bookingSlotLabel(startISO, endISO);
}

/**
 * 予約を確定INSERTする。クライアントの申告は一切信用せず、サーバー側で全項目を再検証する。
 */
export async function createBooking(input: CreateBookingInput): Promise<CreateBookingResult> {
  const salonId = Number(input.salonId);
  const therapistId = Number(input.therapistId);
  const courseMin = Number(input.courseMin);
  const courseName = String(input.courseName ?? '').trim();
  const customerName = String(input.customerName ?? '').trim();
  // ハイフン除去後の数字のみに正規化（桁ルールは従来どおり 6〜20 桁）。保存値もこの正規化後に統一。
  const customerTel = normalizePhone(String(input.customerTel ?? ''));
  const note = String(input.note ?? '').trim();
  // ご連絡希望時間帯：有効な slug 以外は 'none' に正規化（改ざん耐性）。
  const callbackPref = normalizeCallbackPref(input.callbackPref);

  // 基本バリデーション
  if (!Number.isFinite(salonId) || !Number.isFinite(therapistId)) return { ok: false, error: 'invalid' };
  if (!Number.isInteger(courseMin) || courseMin <= 0) return { ok: false, error: 'invalid' };
  if (!customerName) return { ok: false, error: 'invalid' };
  if (customerName.length > BOOKING_NAME_MAX || note.length > BOOKING_NOTE_MAX) return { ok: false, error: 'invalid' };
  if (!/^\d{6,20}$/.test(customerTel)) return { ok: false, error: 'invalid' };

  const slotStart = new Date(input.slotStartISO);
  if (Number.isNaN(slotStart.getTime())) return { ok: false, error: 'invalid' };

  const svc = createServiceClient();

  // 1) サロンの予約可否＋予約コースを確認（course の改ざん防止）。
  const { data: salon, error: salonErr } = await svc
    .from('salons')
    .select('name, booking_enabled, booking_email, booking_courses, is_hidden, default_interval_min')
    .eq('id', salonId)
    .maybeSingle();
  if (salonErr || !salon) return { ok: false, error: 'invalid' };
  // service_role は RLS を通らないため、非表示サロンは明示的に弾く（受付停止扱い）。
  if (salon.is_hidden) return { ok: false, error: 'disabled' };
  if (!salon.booking_enabled) return { ok: false, error: 'disabled' };

  const courses = parseBookingCourses(salon.booking_courses);
  const matchedCourse = courses.find((c) => c.name === courseName && c.durationMin === courseMin);
  if (!matchedCourse) return { ok: false, error: 'invalid' };

  // 施術後のインターバル（店舗設定・2026-08-15）。予約枠＝コース＋インターバルで塞ぐ。
  // 手入力（電話予約）と同じ考え方で、列は持たず slot_end に織り込む。
  const intervalMin = normalizeIntervalMin(salon.default_interval_min);

  // 2) セラピストが当該サロン所属＆is_active か。
  const { data: therapist, error: thErr } = await svc
    .from('therapists')
    .select('salon_id, is_active, name')
    .eq('id', therapistId)
    .maybeSingle();
  if (thErr || !therapist) return { ok: false, error: 'invalid' };
  if (Number(therapist.salon_id) !== salonId || !therapist.is_active) return { ok: false, error: 'invalid' };

  // 2.5) 悪用ガード（2026-07-12）：予約は匿名で行えるため、無制限に INSERT できると
  //      偽名＋電話番号形式だけで全セラピストの全枠を機械的に埋める営業妨害が可能だった。
  //      job_applications の「直近1時間の同一 tel ガード」と同方針で tel 単位に制限する。
  //      ガード用クエリ自体の失敗は予約を止めない（ログのみ・bannerReport と同方針）。
  //  (a) 同一 tel × 同一サロンに未来の有効予約（cancelled 以外）が既にあれば重複として拒否。
  const { data: dupRows, error: dupErr } = await svc
    .from('salon_bookings')
    .select('id')
    .eq('customer_tel', customerTel)
    .eq('salon_id', salonId)
    .neq('status', 'cancelled')
    .gt('slot_start', new Date().toISOString())
    .limit(1);
  if (dupErr) console.error('createBooking: duplicate check failed:', dupErr.message);
  if (dupRows && dupRows.length > 0) return { ok: false, error: 'duplicate_booking' };

  //  (b) 同一 tel の直近1時間の予約作成が2件以上なら拒否（キャンセル済みも作成実績として数える）。
  const rateCutoff = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { data: recentRows, error: recentErr } = await svc
    .from('salon_bookings')
    .select('id')
    .eq('customer_tel', customerTel)
    .gte('created_at', rateCutoff)
    .limit(2);
  if (recentErr) console.error('createBooking: rate limit check failed:', recentErr.message);
  if (recentRows && recentRows.length >= 2) return { ok: false, error: 'rate_limited' };

  //  (c) ★ 第1705便: 同じ店へのネット予約が直近1時間で BOOKING_SALON_PER_HOUR 件以上なら受け付けない（キャンセル済みも数える）。
  const { count: salonRecent, error: salonRecentErr } = await svc
    .from('salon_bookings')
    .select('id', { count: 'exact', head: true })
    .eq('salon_id', salonId)
    .eq('source', BOOKING_SOURCE_WEB)
    .gte('created_at', rateCutoff);
  if (salonRecentErr) console.error('createBooking: salon rate check failed:', salonRecentErr.message);
  if ((salonRecent ?? 0) >= BOOKING_SALON_PER_HOUR) return { ok: false, error: 'salon_busy' };

  // 3) slotStart を含む出勤枠を特定（夜跨ぎシフトは前日 schedule_date に属するため2日分を候補にする）。
  const jstDate = jstDateOf(slotStart);
  const [y, mo, d] = jstDate.split('-').map(Number);
  const prev = new Date(Date.UTC(y, mo - 1, d));
  prev.setUTCDate(prev.getUTCDate() - 1);
  const prevDate = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}-${String(prev.getUTCDate()).padStart(2, '0')}`;

  const { data: schedRows, error: schedErr } = await svc
    .from('therapist_schedules')
    .select('schedule_date, start_time, end_time, is_active')
    .eq('therapist_id', therapistId)
    .eq('is_active', true)
    .in('schedule_date', [prevDate, jstDate]);
  if (schedErr || !schedRows || schedRows.length === 0) return { ok: false, error: 'invalid' };

  // slotStart が窓内（startUtc <= slotStart < endUtc）に収まる出勤枠を探す。
  const candidate = schedRows
    .filter((r) => r.start_time && r.end_time)
    .map((r) => {
      const date = r.schedule_date as string;
      const start = String(r.start_time).slice(0, 5);
      const end = String(r.end_time).slice(0, 5);
      const { startUtc, endUtc } = scheduleWindowUtc(date, start, end);
      return { date, start, end, startUtc, endUtc };
    })
    .find((w) => slotStart >= w.startUtc && slotStart < w.endUtc);
  if (!candidate) return { ok: false, error: 'invalid' };

  // 4-6) 直前ガード・出勤終了内に収まるか・既存予約との重なりを buildSlots で再判定（getSlots と同一ロジック）。
  // ★ フクエスCRMの休憩も埋まり扱い（第557便・getSlots と同じ）
  // ★ 第1669便: 提携店の同じ部屋の予約も埋まり扱い（getSlots と同じ）
  const existingBookings = [
    ...(await fetchOverlappingBookings(therapistId, candidate.startUtc, candidate.endUtc)),
    ...(await breakBlocks(svc, therapistId, candidate.startUtc, candidate.endUtc)),
    ...(await sharedRoomBlocks(svc, therapistId, candidate.startUtc, candidate.endUtc)).map((b) => ({ slot_start: b.slot_start, slot_end: b.slot_end })),
  ];
  const slots = buildSlots({
    scheduleDate: candidate.date,
    start: candidate.start,
    end: candidate.end,
    existingBookings,
    courseMin,
    intervalMin,
    now: new Date(),
  });
  const target = slots.find((s) => s.startISO === slotStart.toISOString());
  if (!target) return { ok: false, error: 'invalid' };
  if (target.state !== 'open') {
    // full=既に埋まった/収まらない, tel/past=時間的に不可。full は「直前に埋まった」扱い。
    return { ok: false, error: target.state === 'full' ? 'slot_taken' : 'invalid' };
  }

  // 7) ★ 第1227便（カッキーさん）: ここにあった「同一 (therapist_id, slot_start) の cancelled 行を削除」はやめた。
  //    UNIQUE を【キャンセル以外】だけの部分ユニーク索引に変えた（追加SQL_第1227便）ので、キャンセル行が残っていても再予約できる。
  //    ★ キャンセル行を残す理由: 悪質キャンセルの印・顧客台帳のキャンセル回数・同意書・/cast の「キャンセル」表示が消えないように。
  //    （new/confirmed の行があった場合は上の重なり再検証で既に slot_taken 済み。）

  // INSERT（有効な予約の UNIQUE 違反=23505 は「直前に埋まった」として返す）。
  // 予約枠＝コース＋インターバル（インターバル分も塞ぐ。course_min はコース時間のみを保存し、
  // 復元は (slot_end - slot_start) - course_min で行う＝手入力と同じ方式）。
  const slotEnd = new Date(slotStart.getTime() + (courseMin + intervalMin) * 60 * 1000);
  // ★ フクエスCRM：電話番号で顧客台帳へ名寄せ（失敗しても予約は止めない・null のまま入れる）。
  const customerId = await linkBookingCustomer(svc, salonId, customerTel, customerName);
  // ★ 第1702便: 電話通知の記録に予約の id を結ぶため、INSERT した行の id だけ返してもらう。
  const { data: insertedWeb, error: insErr } = await svc.from('salon_bookings').insert({
    salon_id: salonId,
    customer_id: customerId,
    therapist_id: therapistId,
    slot_start: slotStart.toISOString(),
    slot_end: slotEnd.toISOString(),
    course_name: courseName,
    course_min: courseMin,
    customer_name: customerName,
    customer_tel: customerTel,
    note: note || null,
    callback_pref: callbackPref,
    status: 'new',
    // ★ お客様のネット予約。/mypage の予約一覧はこの値だけを表示する（2026-08-16）。
    //   省略すると DB の default('web') に頼ることになるが、手入力側と対にして
    //   両方に明示しておくほうが、どちらの経路か読んで分かる。
    source: BOOKING_SOURCE_WEB,
  }).select('id').maybeSingle();
  if (insErr) {
    if (isSlotConflictError(insErr.code)) return { ok: false, error: 'slot_taken' };
    return { ok: false, error: dbMessage(insErr) };
  }

  // 予約成立後、店の通知先メールへ Resend で予約通知を送信する。
  // sendBookingMail は内部で失敗を握る（例外を投げない）ため、予約成功の返却には影響しない。
  // booking_email が空/null の場合は sendBookingMail 側で送信スキップ（エラーにしない）。
  await sendBookingMail({
    to: (salon.booking_email as string | null) ?? '',
    salonName: (salon.name as string | null) ?? '',
    // 通知メールに出すのは「施術の時間」＝コース時間ぶん（2026-08-15）。
    // slotEnd にはインターバルが織り込まれているため、そのまま出すと
    // 本文の「アロマ60（60分）」と時刻レンジが食い違って読めてしまう。
    slotLabel: formatSlotLabelJST(
      slotStart.toISOString(),
      new Date(slotStart.getTime() + courseMin * 60 * 1000).toISOString(),
    ),
    therapistName: (therapist.name as string | null) ?? '',
    courseName,
    courseMin,
    customerName,
    customerTel,
    callbackLabel: callbackPrefLabel(callbackPref),
    note: note || null,
  });

  // ★ 第1702便（2026-10-30）: 予約の電話通知（Twilio）。after() で応答を返したあとにかける（お客様を待たせない）。
  //   placeBookingCall は例外を投げない・TWILIO_VOICE_ENABLED が無い／店がオフなら何もしない。電話の結果で予約は変えない。
  if (insertedWeb?.id != null) {
    const bookingId = insertedWeb.id as string | number;
    after(async () => {
      await placeBookingCall({ svc: createServiceClient(), salonId, kind: 'booking', bookingId });
    });
  }

  return { ok: true };
}

// ── /mypage 予約一覧（オーナー本人 or 運営のみ・service_role 取得） ──

// ★ 第1113便: OwnerBooking は boardData.ts へ（使う側は boardData.ts から import）

/**
 * ログインオーナーの自店の【ネット予約】一覧を新しい順で返す。
 *
 * ★ source='web' だけを返す（2026-08-16）。予約ボードで手入力した電話予約
 *   （createManualBooking / source='manual'）は、このタブには出さない。
 *   ここはお客様がフォームから入れた予約＝店に通知メールが飛んだ予約を確認する場所で、
 *   ご連絡希望や「確定にする」ボタンも、お店が自分で書いた予約には意味がないため。
 *   ★ 手入力の予約は予約ボード（getBookingBoard）に従来どおり全部出る。消えたわけではない。
 */
export async function getSalonBookings(
  salonId: number,
): Promise<{ ok: true; bookings: OwnerBooking[] } | { ok: false; error: string }> {
  if (!Number.isFinite(salonId)) return { ok: false, error: '対象店舗が不正です' };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'ログインが必要です' };

  const { data: salon, error: salonErr } = await supabase
    .from('salons')
    .select('owner_id')
    .eq('id', salonId)
    .maybeSingle();
  if (salonErr || !salon) return { ok: false, error: '店舗が見つかりません' };
  const ownerId = (salon.owner_id as string | null) ?? null;
  if (ownerId !== user.id && user.id !== ADMIN_UUID && !(await staffMayOperate(user.id, salonId, 'mypage'))) { // ★ 第2145便
    return { ok: false, error: 'この店舗の予約を閲覧する権限がありません' };
  }

  const svc = createServiceClient();
  const { data: rows, error } = await svc
    .from('salon_bookings')
    .select('id, therapist_id, slot_start, slot_end, course_name, course_min, customer_name, customer_tel, note, callback_pref, status, created_at')
    .eq('salon_id', salonId)
    // ★ ネット予約だけ。予約ボードへの手入力（source='manual'）は除外する（2026-08-16）。
    //   この1行を外すと手入力の電話予約までこのタブに並ぶ。
    .eq('source', BOOKING_SOURCE_WEB)
    .order('slot_start', { ascending: false })
    // 表示の上限であって、データの保持期間ではない（詳しくは lib/booking/limits.ts のコメント）。
    // 上限に達したことは画面側でも同じ定数を使って案内している（2026-08-16）。
    .limit(SALON_BOOKINGS_LIMIT);
  if (error) return { ok: false, error: dbMessage(error) };

  const bookingRows = rows ?? [];
  // セラピスト名を辞書引き（N+1回避）。therapist_id=NULL はフリー客（担当未定・2026-08-14）。
  const therapistIds = [...new Set(bookingRows.filter((b) => b.therapist_id != null).map((b) => Number(b.therapist_id)).filter(Number.isFinite))];
  const nameById = new Map<number, string>();
  if (therapistIds.length > 0) {
    const { data: ths } = await svc
      .from('therapists')
      .select('id, name')
      .in('id', therapistIds);
    (ths ?? []).forEach((t) => nameById.set(Number(t.id), (t.name as string | null) ?? '(名前未設定)'));
  }

  const bookings: OwnerBooking[] = bookingRows.map((b) => ({
    id: String(b.id),
    slotStart: b.slot_start as string,
    slotEnd: b.slot_end as string,
    therapistName: b.therapist_id == null ? 'フリー客' : nameById.get(Number(b.therapist_id)) ?? '(不明)',
    courseName: (b.course_name as string | null) ?? '',
    courseMin: Number(b.course_min) || 0,
    customerName: (b.customer_name as string | null) ?? '',
    customerTel: (b.customer_tel as string | null) ?? '',
    note: (b.note as string | null) ?? null,
    callbackPref: (b.callback_pref as string | null) ?? null,
    status: (b.status as string | null) ?? 'new',
    createdAt: b.created_at as string,
  }));

  return { ok: true, bookings };
}

/**
 * 通知先メールの疎通確認（2026-08-16 追加）。オーナー本人 or 運営のみ。
 *
 * ★ 保存済みの salons.booking_email 宛にだけ送る。宛先をクライアントから受け取らないこと。
 *   任意の宛先を受け取ると、ログインさえすれば誰でも自由にメールを送れる踏み台になる。
 *
 * ★ ok:true は「Resend が受け付けた」までしか意味しない。届いたかどうかは別。
 *   打ち間違い宛のバウンスは後から非同期で起きるため、最終確認はお店の受信箱で行う
 *   （UI 側の文言もそう書くこと）。
 */
export async function sendBookingTestMailForSalon(
  salonId: number,
): Promise<{ ok: true; to: string } | { ok: false; error: string }> {
  const auth = await assertSalonOwner(salonId);
  if (!auth.ok) return { ok: false, error: auth.error };

  // assertSalonOwner は svc を返さない（予約コースとインターバルだけを返す）ので、ここで取り直す。
  const svc = createServiceClient();
  const { data: salon, error } = await svc
    .from('salons')
    .select('name, booking_email')
    .eq('id', salonId)
    .maybeSingle();
  if (error || !salon) return { ok: false, error: '店舗が見つかりません' };

  const to = normalizeEmail((salon.booking_email as string | null) ?? '');
  if (!to) return { ok: false, error: '通知先メールアドレスが未設定です。先に入力して保存してください' };
  if (!isValidEmail(to)) return { ok: false, error: `通知先メールアドレスの形式が正しくありません（${to}）` };

  const res = await sendBookingTestMail({ to, salonName: (salon.name as string | null) ?? '' });
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, to };
}

// ── 予約管理（ステータス変更・削除）：オーナー本人 or 運営のみ ──

const BOOKING_STATUSES = ['new', 'confirmed', 'cancelled'] as const;
type BookingStatus = (typeof BOOKING_STATUSES)[number];

// 指定予約のオーナー本人（または運営）であることを検証し、その予約の salon_id を返す。
// service_role で予約→salon を辿り、ログインユーザーが salon.owner_id と一致するか確認する。
async function assertBookingOwner(
  bookingId: string,
): Promise<{ ok: true; svc: ReturnType<typeof createServiceClient> } | { ok: false; error: string }> {
  if (!bookingId) return { ok: false, error: '対象予約が不正です' };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'ログインが必要です' };

  const svc = createServiceClient();
  const { data: booking, error: bErr } = await svc
    .from('salon_bookings')
    .select('salon_id')
    .eq('id', bookingId)
    .maybeSingle();
  if (bErr || !booking) return { ok: false, error: '予約が見つかりません' };

  const { data: salon, error: sErr } = await svc
    .from('salons')
    .select('owner_id')
    .eq('id', Number(booking.salon_id))
    .maybeSingle();
  if (sErr || !salon) return { ok: false, error: '店舗が見つかりません' };
  const ownerId = (salon.owner_id as string | null) ?? null;
  // ★ 第2142便: 運営スタッフ（CRM に理由を選んで入っている店だけ）
  if (ownerId !== user.id && user.id !== ADMIN_UUID && !(await staffMayOperate(user.id, Number(booking.salon_id), ['crm', 'mypage']))) {
    return { ok: false, error: 'この予約を操作する権限がありません' };
  }
  return { ok: true, svc };
}

/** 予約のステータスを変更する（new/confirmed/cancelled）。オーナー本人 or 運営のみ。 */
export async function updateBookingStatus(
  bookingId: string,
  nextStatus: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!BOOKING_STATUSES.includes(nextStatus as BookingStatus)) {
    return { ok: false, error: 'ステータスが不正です' };
  }
  const auth = await assertBookingOwner(bookingId);
  if (!auth.ok) return { ok: false, error: auth.error };
  const svc = auth.svc;

  // ★ キャンセルにしたら受領（CRM）も未受領に戻す（第554便）
  const patch: Record<string, unknown> = nextStatus === 'cancelled'
    ? { status: nextStatus, received_by: '', received_at: null }
    : { status: nextStatus };

  // ★★ 第1222便（カッキーさん）: キャンセルから new/confirmed へ【戻す】ときだけ、受付・移動と同じ確認をしてから更新する。
  //   それまでは状態だけ書き換えていたので、キャンセル後に同じ時間へ別の予約が入っていても DB の重なり禁止（EXCLUDE）に当たって
  //   英語の生のメッセージが画面に出る／休憩の時間に重なっていても止まらない／悪質キャンセルの印が残ったまま戻る、だった。
  //   ★ cancelled にする方向と new ⇄ confirmed の切り替えは今までどおり（何も足さない）。
  if (nextStatus !== 'cancelled') {
    const { data: cur, error: cErr } = await svc
      .from('salon_bookings')
      .select('salon_id, therapist_id, slot_start, slot_end, status')
      .eq('id', bookingId)
      .maybeSingle();
    if (cErr || !cur) return { ok: false, error: '予約が見つかりません' };
    if (cur.status === 'cancelled') {
      const salonId = Number(cur.salon_id);
      const therapistId = cur.therapist_id == null ? null : Number(cur.therapist_id);
      const slotStart = new Date(String(cur.slot_start));
      const slotEnd = new Date(String(cur.slot_end));
      // ほかの予約との重なり（moveBooking と同じ問い合わせ）
      let overlapQuery = svc
        .from('salon_bookings')
        .select('id')
        .neq('status', 'cancelled')
        .neq('id', bookingId)
        .lt('slot_start', slotEnd.toISOString())
        .gt('slot_end', slotStart.toISOString())
        .limit(overlapLimit(therapistId));
      overlapQuery = therapistId !== null
        ? overlapQuery.eq('therapist_id', therapistId)
        : overlapQuery.eq('salon_id', salonId).is('therapist_id', null);
      const { data: others, error: oErr } = await overlapQuery;
      if (oErr) return { ok: false, error: dbMessage(oErr) };
      if (others && others.length >= overlapLimit(therapistId)) return { ok: false, error: 'その時間帯には別の予約が入っています（キャンセルを取り消せません）' };
      // フクエスCRMの休憩との重なり（第551便と同じ）
      if (therapistId !== null) {
        const brk = await breakConflict(svc, salonId, therapistId, slotStart, slotEnd);
        if (brk) return { ok: false, error: brk };
      }
      // 悪質キャンセルの印はリセット（戻した予約が、もう一度キャンセルしたときに最初から「悪質」にならないように）
      patch.cancel_bad = false;
    }
  }

  const { error } = await svc
    .from('salon_bookings')
    .update(patch)
    .eq('id', bookingId);
  if (error) {
    if (isSlotConflictError(error.code)) return { ok: false, error: 'その時間帯には別の予約が入っています（キャンセルを取り消せません）' };
    return { ok: false, error: dbMessage(error) };
  }
  return { ok: true };
}

/** 予約レコードを物理削除する（枠も解放される）。オーナー本人 or 運営のみ。 */
export async function deleteBooking(
  bookingId: string,
): Promise<{ ok: boolean; error?: string }> {
  const auth = await assertBookingOwner(bookingId);
  if (!auth.ok) return { ok: false, error: auth.error };

  // ★ 2026-10-09 点検#24: 料金・受領の入った予約は消さない。行ごと消すと女子の残高（crm_money_balances）が遡って変わり、
  //   締め済みの日報と食い違う（キャンセルと違って跡が残らない）。料金なしの予約（間違えて入れた枠など）は今までどおり消せる。
  const { data: b, error: rErr } = await auth.svc
    .from('salon_bookings')
    .select('price_total, received_by')
    .eq('id', bookingId)
    .maybeSingle();
  if (rErr) return { ok: false, error: `読み込めませんでした（${rErr.message}）。もう一度お試しください` };
  if (b && (b.price_total != null || (b.received_by as string | null))) {
    return { ok: false, error: '料金・受領の入った予約は削除できません。記録を残すため「キャンセルにする」をお使いください（料金を消してから削除することもできます）' };
  }

  const { error } = await auth.svc
    .from('salon_bookings')
    .delete()
    .eq('id', bookingId);
  if (error) return { ok: false, error: dbMessage(error) };
  return { ok: true };
}

// ── /mypage 予約ボード（2026-08-14 追加）：1日タイムライン用データ＋電話予約の手入力＋予約移動 ──
//
// いずれもオーナー本人（または運営）のみ。読み書きは service_role でサーバー側完結。
// テーブルは既存の salon_bookings / therapist_schedules をそのまま使う（マイグレーション不要）。
// 電話予約の手入力は status='confirmed' で INSERT する（電話口で成立済みのため）。
//
// ★ ネット予約（createBooking）との区別は salon_bookings.source で持つ（2026-08-16 追加）。
//   以前はここに「callback_pref では区別を付けず、確定済みかどうかの運用に委ねる」と書いていたが、
//   status は運用で変わるうえ callback_pref の未選択は両者とも 'none' なので、
//   実際には【あとから区別できなかった】。列で持つように変えた。
//   ネット予約タブの一覧（getSalonBookings）は source='web' だけを表示する。

// ログインユーザーが salonId のオーナー本人（または運営）であることを検証する。
// あわせて booking_courses（手入力フォームのコース候補用）を返す。
async function assertSalonOwner(
  salonId: number,
): Promise<{ ok: true; bookingCoursesRaw: unknown; defaultIntervalMin: number } | { ok: false; error: string }> {
  if (!Number.isFinite(salonId)) return { ok: false, error: '対象店舗が不正です' };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'ログインが必要です' };
  const { data: salon, error } = await supabase
    .from('salons')
    .select('owner_id, booking_courses, default_interval_min')
    .eq('id', salonId)
    .maybeSingle();
  if (error || !salon) return { ok: false, error: '店舗が見つかりません' };
  const ownerId = (salon.owner_id as string | null) ?? null;
  if (ownerId !== user.id && user.id !== ADMIN_UUID && !(await staffMayOperate(user.id, Number(salonId), ['crm', 'mypage']))) { // ★ 第2142便
    return { ok: false, error: 'この店舗の予約を操作する権限がありません' };
  }
  return {
    ok: true,
    bookingCoursesRaw: salon.booking_courses,
    // 手入力フォームのインターバル初期値に使う（2026-08-15）。
    defaultIntervalMin: normalizeIntervalMin(salon.default_interval_min),
  };
}

// ※ 2026-08-14：店側の手入力・移動は「出勤枠内」の制約を撤廃した（findScheduleWindow は廃止）。
//    開始30分前や終了時間超えの受付など、受付可能時間は店の判断でその都度変わるため。
//    出勤枠はボード上で薄青の目安表示のみ。客向けネット予約（createBooking）は従来どおり枠内のみ。

// ★ 第1113便: BoardBooking・BoardScheduleWindow・BoardTherapist・BookingBoardData・shiftDateStr は boardData.ts へ

// JSTの今日（暦日・0:00切替）。ボードの「今日」は営業日（朝6時切替）ではなくこちらを使う。
function todayJstCalendar(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date());
}

// ボードで扱える日数（過去側）。閲覧・手入力・移動で同じ値を使う（クライアントの PAST_DAYS と対）。
const BOARD_PAST_DAYS = 90;

/**
 * ボードで扱える時刻範囲（過去90日の 0:00 〜 7日目の翌朝 7:00・JST）に入っているか。
 * 入っていなければエラーメッセージ、問題なければ null を返す。
 * UI 側も同じ範囲に絞っているが、サーバーアクションは直接呼べるため防御としてここでも弾く
 * （手入力・移動の暴走登録を防ぐ・2026-08-14 追加）。
 */
function boardRangeError(slotStart: Date, verb: '登録' | '移動'): string | null {
  const todayCal = todayJstCalendar();
  const from = jstWallToUtc(shiftDateStr(todayCal, -BOARD_PAST_DAYS), '00:00').getTime();
  const to = jstWallToUtc(shiftDateStr(todayCal, 6), '07:00', 1).getTime();
  const t = slotStart.getTime();
  if (t < from || t >= to) {
    return `${verb}できるのは過去${BOARD_PAST_DAYS}日から7日先までです`;
  }
  return null;
}

/** 予約ボード用：指定日（暦日）の 0:00〜翌7:00 窓の出勤枠＋予約をまとめて返す。オーナー本人 or 運営のみ。 */
export async function getBookingBoardData(
  salonId: number,
  dateISO: string,
): Promise<{ ok: true; data: BookingBoardData } | { ok: false; error: string }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) return { ok: false, error: '日付が不正です' };
  // 表示できる範囲：過去90日〜7日先（暦日・2026-08-14 過去閲覧対応）。
  const todayCal = todayJstCalendar();
  if (dateISO < shiftDateStr(todayCal, -BOARD_PAST_DAYS) || dateISO > shiftDateStr(todayCal, 6)) {
    return { ok: false, error: `表示できるのは過去${BOARD_PAST_DAYS}日から7日先までです` };
  }
  const auth = await assertSalonOwner(salonId);
  if (!auth.ok) return { ok: false, error: auth.error };

  // ★ 第1113便: 読む部分は boardData.ts（フクエスCRM と共有）。★ ここは認証と範囲の確認だけ
  const r = await loadBookingBoard(createServiceClient(), salonId, dateISO, {
    bookingCoursesRaw: auth.bookingCoursesRaw,
    defaultIntervalMin: auth.defaultIntervalMin,
  });
  if (!r.ok) return r;
  return { ok: true, data: r.data };
}

export type ManualBookingInput = {
  salonId: number;
  therapistId: number | null;
  slotStartISO: string;
  durationMin: number;
  intervalMin: number; // インターバル（施術後の準備時間・2026-08-14追加）。0/15/30/45/60。予約枠＝コース＋インターバル
  courseName: string;
  customerName: string;
  customerTel: string; // 任意（電話予約でも聞き取れない場合があるため空を許容）
  note: string;
};
// therapistId は number | null。null＝フリー客（担当未定）レーンへの受付（2026-08-14）。
// インターバルは列を持たず slot_end に織り込む（slot_end = slot_start + course_min + interval）。
// 復元は (slot_end - slot_start) - course_min で行う（マイグレーション不要）。

// ★ 第1113便: INTERVAL_OPTIONS_MIN は boardData.ts へ

/**
 * 電話予約の手入力（オーナー本人 or 運営のみ）。
 * 出勤枠内・既存予約と重ならないことだけ検証し、status='confirmed' で INSERT する。
 * ネット予約と違い、直前ガード（LEAD_TIME）や tel レートリミットは掛けない
 * （店側の操作であり、過去時刻の記録入力も許容する）。
 */
export async function createManualBooking(input: ManualBookingInput): Promise<{ ok: boolean; error?: string; bookingId?: string }> {
  const salonId = Number(input.salonId);
  // null＝フリー客（担当未定）。それ以外は数値のセラピストID。
  const therapistId = input.therapistId === null ? null : Number(input.therapistId);
  const durationMin = Number(input.durationMin);
  const intervalMin = Number(input.intervalMin ?? 0);
  const courseName = String(input.courseName ?? '').trim();
  const customerName = String(input.customerName ?? '').trim();
  const customerTelRaw = String(input.customerTel ?? '').trim();
  const customerTel = customerTelRaw ? normalizePhone(customerTelRaw) : '';
  const note = String(input.note ?? '').trim();

  if (!Number.isFinite(salonId)) return { ok: false, error: '入力が不正です' };
  if (therapistId !== null && !Number.isFinite(therapistId)) return { ok: false, error: '入力が不正です' };
  if (!Number.isInteger(durationMin) || durationMin < SLOT_STEP_MIN || durationMin > 720) {
    return { ok: false, error: '所要時間が不正です' };
  }
  if (!isValidIntervalMin(intervalMin)) {
    return { ok: false, error: 'インターバルが不正です（0〜60分・5分刻み）' };
  }
  if (!customerName) return { ok: false, error: 'お客様名を入力してください' };
  if (customerTel && !/^\d{6,20}$/.test(customerTel)) {
    return { ok: false, error: '電話番号の形式が正しくありません' };
  }
  const slotStart = new Date(input.slotStartISO);
  if (Number.isNaN(slotStart.getTime())) return { ok: false, error: '開始時刻が不正です' };
  // ボードで扱える範囲（過去90日〜7日先）の外には登録させない（2026-08-14 追加）。
  const rangeErr = boardRangeError(slotStart, '登録');
  if (rangeErr) return { ok: false, error: rangeErr };

  const auth = await assertSalonOwner(salonId);
  if (!auth.ok) return { ok: false, error: auth.error };

  const svc = createServiceClient();

  // セラピストが当該サロン所属＆is_active か（フリー客はスキップ）。
  if (therapistId !== null) {
    const { data: th, error: thErr } = await svc
      .from('therapists')
      .select('salon_id, is_active')
      .eq('id', therapistId)
      .maybeSingle();
    if (thErr || !th || Number(th.salon_id) !== salonId || !th.is_active) {
      return { ok: false, error: 'セラピストが不正です' };
    }
  }

  // 出勤枠内チェックは行わない（2026-08-14仕様変更：受付可能時間は店の判断でその都度変わるため）。
  // 予約枠＝コース＋インターバル（インターバル分も枠として塞ぐ）。
  const slotEnd = new Date(slotStart.getTime() + (durationMin + intervalMin) * 60 * 1000);

  // 既存予約（cancelled 以外）との重なりチェック。フリー客はサロン内の therapist_id IS NULL 同士で判定。
  if (therapistId !== null) {
    const overlapping = await fetchOverlappingBookings(therapistId, slotStart, slotEnd);
    if (overlapping.length > 0) return { ok: false, error: 'その時間帯は既に予約が入っています' };
    // ★ フクエスCRMの休憩の時間には入れない（第551便）
    const brk = await breakConflict(svc, salonId, therapistId, slotStart, slotEnd);
    if (brk) return { ok: false, error: brk };
  } else {
    const { data: freeRows, error: freeErr } = await svc
      .from('salon_bookings')
      .select('id')
      .eq('salon_id', salonId)
      .is('therapist_id', null)
      .neq('status', 'cancelled')
      .lt('slot_start', slotEnd.toISOString())
      .gt('slot_end', slotStart.toISOString())
      .limit(FREE_LANE_MAX);
    if (freeErr) return { ok: false, error: dbMessage(freeErr) };
    // ★ 第1788便: フリーは同じ時間帯に3件まで（CRM のフリーの行が3行まで）
    if (freeRows && freeRows.length >= FREE_LANE_MAX) return { ok: false, error: `その時間帯はフリー客の予約が${FREE_LANE_MAX}件入っています（フリーは同じ時間に${FREE_LANE_MAX}件まで）` };
  }

  // ★ 第1227便: ここにあった「同一枠の cancelled 行の掃除（削除）」はやめた（createBooking と同じ理由・追加SQL_第1227便で UNIQUE が cancelled を見なくなった）。

  // ★ フクエスCRM：電話番号で顧客台帳へ名寄せ（失敗しても予約は止めない）。
  const customerId = await linkBookingCustomer(svc, salonId, customerTel, customerName);
  const { data: inserted, error: insErr } = await svc.from('salon_bookings').insert({
    salon_id: salonId,
    customer_id: customerId,
    therapist_id: therapistId,
    slot_start: slotStart.toISOString(),
    slot_end: slotEnd.toISOString(),
    course_name: courseName || '電話予約',
    course_min: durationMin,
    customer_name: customerName,
    customer_tel: customerTel,
    note: note || null,
    callback_pref: 'none',
    status: 'confirmed',
    // ★ 予約ボードへの手入力。これが 'manual' なので、ネット予約タブの一覧には出ない（2026-08-16）。
    //   予約ボードには従来どおり出る（getBookingBoard は source で絞っていない）。
    source: BOOKING_SOURCE_MANUAL,
  }).select('id').single();
  if (insErr) {
    if (isSlotConflictError(insErr.code)) return { ok: false, error: 'その時間帯は既に予約が入っています' };
    return { ok: false, error: dbMessage(insErr) };
  }
  // ★ bookingId はフクエスCRM（料金・報酬を続けて保存する）で使う（第536便）。予約ボードは使っていない。
  return { ok: true, bookingId: inserted ? String(inserted.id) : undefined };
}

/**
 * 予約の時間・担当を変更する（オーナー本人 or 運営のみ）。
 * コース内容・お客様情報は変えず、slot_start / slot_end / therapist_id のみ更新する。
 * 移動先も出勤枠内・重なり無しを検証。キャンセル済みは移動不可（先に「新規に戻す」）。
 */
export async function moveBooking(
  bookingId: string,
  newTherapistId: number | null, // null＝フリー客（担当未定）レーンへ移動（2026-08-14）
  newSlotStartISO: string,
): Promise<{ ok: boolean; error?: string }> {
  const therapistId = newTherapistId === null ? null : Number(newTherapistId);
  if (therapistId !== null && !Number.isFinite(therapistId)) return { ok: false, error: '移動先が不正です' };
  const slotStart = new Date(newSlotStartISO);
  if (Number.isNaN(slotStart.getTime())) return { ok: false, error: '開始時刻が不正です' };
  // ボードで扱える範囲（過去90日〜7日先）の外へは移動させない（2026-08-14 追加）。
  const rangeErr = boardRangeError(slotStart, '移動');
  if (rangeErr) return { ok: false, error: rangeErr };

  const auth = await assertBookingOwner(bookingId);
  if (!auth.ok) return { ok: false, error: auth.error };
  const svc = auth.svc;

  const { data: booking, error: bErr } = await svc
    .from('salon_bookings')
    .select('salon_id, therapist_id, slot_start, slot_end, course_min, status')
    .eq('id', bookingId)
    .maybeSingle();
  if (bErr || !booking) return { ok: false, error: '予約が見つかりません' };
  if (booking.status === 'cancelled') {
    return { ok: false, error: 'キャンセル済みの予約は移動できません（先に「新規に戻す」を押してください）' };
  }
  // 枠の全長（コース＋インターバル）を維持して移動する（2026-08-14：インターバル対応）。
  const spanMs = new Date(booking.slot_end as string).getTime() - new Date(booking.slot_start as string).getTime();
  if (!Number.isFinite(spanMs) || spanMs <= 0) return { ok: false, error: '予約時間が不正のため移動できません' };

  // 変更なし（同じ担当・同じ開始時刻）は何もしない。
  const currentTherapistId = booking.therapist_id == null ? null : Number(booking.therapist_id);
  if (
    currentTherapistId === therapistId &&
    new Date(booking.slot_start as string).getTime() === slotStart.getTime()
  ) {
    return { ok: true };
  }

  // 移動先セラピストが同一サロン所属＆is_active か（フリー客レーンへの移動はスキップ）。
  if (therapistId !== null) {
    const { data: th, error: thErr } = await svc
      .from('therapists')
      .select('salon_id, is_active')
      .eq('id', therapistId)
      .maybeSingle();
    if (thErr || !th || Number(th.salon_id) !== Number(booking.salon_id) || !th.is_active) {
      return { ok: false, error: '移動先セラピストが不正です' };
    }
  }

  // 移動先の出勤枠内チェックは行わない（2026-08-14仕様変更：手入力と同じ理由）。
  const slotEnd = new Date(slotStart.getTime() + spanMs);

  // 自分以外の予約（cancelled 以外）との重なりチェック。フリー客はサロン内の NULL 行同士で判定。
  let overlapQuery = svc
    .from('salon_bookings')
    .select('id')
    .neq('status', 'cancelled')
    .neq('id', bookingId)
    .lt('slot_start', slotEnd.toISOString())
    .gt('slot_end', slotStart.toISOString())
    .limit(overlapLimit(therapistId));
  overlapQuery = therapistId !== null
    ? overlapQuery.eq('therapist_id', therapistId)
    : overlapQuery.eq('salon_id', Number(booking.salon_id)).is('therapist_id', null);
  const { data: others, error: oErr } = await overlapQuery;
  if (oErr) return { ok: false, error: dbMessage(oErr) };
  if (others && others.length >= overlapLimit(therapistId)) return { ok: false, error: '移動先の時間帯は既に予約が入っています' };
  // ★ フクエスCRMの休憩の時間には移せない（第551便）
  if (therapistId !== null) {
    const brk = await breakConflict(svc, Number(booking.salon_id), therapistId, slotStart, slotEnd);
    if (brk) return { ok: false, error: brk };
  }

  // ★ 第1227便: ここにあった「移動先の同一枠の cancelled 行の掃除（削除）」はやめた（追加SQL_第1227便で UNIQUE が cancelled を見なくなった）。

  const { error: upErr } = await svc
    .from('salon_bookings')
    .update({
      therapist_id: therapistId,
      slot_start: slotStart.toISOString(),
      slot_end: slotEnd.toISOString(),
    })
    .eq('id', bookingId);
  if (upErr) {
    if (isSlotConflictError(upErr.code)) return { ok: false, error: '移動先の時間帯は既に予約が入っています' };
    return { ok: false, error: dbMessage(upErr) };
  }
  return { ok: true };
}

/**
 * 予約ボードの日付チップ用（2026-08-14 追加）：今日から7日間の予約件数を暦日ごとに返す。
 * cancelled は数えない（ボード右上の「◯件」と同じ基準）。
 * 日付は暦日（0:00切替）で、各日の窓は 0:00〜翌7:00＝ボードの表示範囲と同じ。
 * 数える基準もボードの表示条件と同じ「窓に重なる予約」（slot_start < 窓終わり かつ slot_end > 窓始まり）。
 * ※以前は slot_start が窓内のものだけを数えていたため、前日から日跨ぎしてきた予約
 *   （例：前日23:00〜当日0:30）がボードには出るのにバッジでは数えられず、
 *   「◯件」表示と1件ズレていた（2026-08-14 修正）。
 */
export async function getBookingCountsByDay(
  salonId: number,
): Promise<{ ok: true; counts: Record<string, number> } | { ok: false; error: string }> {
  const auth = await assertSalonOwner(salonId);
  if (!auth.ok) return { ok: false, error: auth.error };

  // 日付は暦日（0:00切替）・各日の窓は 0:00〜翌7:00（ボードと同じ・2026-08-14仕様変更）。
  // 翌0:00〜7:00 開始の予約は前日と当日の両方に数える（ボードに両方出るのと同じ基準。
  // そのためバッジ合計は実件数より多くなり得る＝仕様）。
  const days = Array.from({ length: 7 }, (_, i) => shiftDateStr(todayJstCalendar(), i));
  const from = jstWallToUtc(days[0], '00:00');
  const to = jstWallToUtc(days[6], '07:00', 1); // 7日目の翌朝7時まで

  const svc = createServiceClient();
  // 取得条件もボード本体（getBookingBoardData）と同じ「窓に重なる」で揃える。
  const { data, error } = await svc
    .from('salon_bookings')
    .select('slot_start, slot_end')
    .eq('salon_id', salonId)
    .neq('status', 'cancelled')
    .lt('slot_start', to.toISOString())
    .gt('slot_end', from.toISOString());
  if (error) return { ok: false, error: dbMessage(error) };

  const counts: Record<string, number> = Object.fromEntries(days.map((d) => [d, 0]));
  const windows = days.map((d) => ({
    d,
    from: jstWallToUtc(d, '00:00').getTime(),
    to: jstWallToUtc(d, '07:00', 1).getTime(),
  }));
  for (const r of data ?? []) {
    const s = new Date(r.slot_start as string).getTime();
    const e = new Date(r.slot_end as string).getTime();
    for (const w of windows) {
      if (s < w.to && e > w.from) counts[w.d] += 1;
    }
  }
  return { ok: true, counts };
}

export type UpdateBookingDetailsInput = {
  bookingId: string;
  courseName: string;
  courseMin: number;
  intervalMin: number; // 0/15/30/45/60。予約枠＝コース＋インターバル
  customerName: string;
  customerTel: string; // 任意
  note: string;
};

/**
 * 予約内容の編集（2026-08-14 追加）：コース名・コース時間・インターバル・お客様名・電話・備考を更新する。
 * 開始時刻と担当は変えない（それは moveBooking の役割）。オーナー本人 or 運営のみ。
 * コース時間 or インターバルの変更で枠が伸びる場合は、他予約との重なりを再チェックする。
 */
export async function updateBookingDetails(
  input: UpdateBookingDetailsInput,
): Promise<{ ok: boolean; error?: string }> {
  const bookingId = String(input.bookingId ?? '');
  const courseName = String(input.courseName ?? '').trim();
  const courseMin = Number(input.courseMin);
  const intervalMin = Number(input.intervalMin ?? 0);
  const customerName = String(input.customerName ?? '').trim();
  const customerTelRaw = String(input.customerTel ?? '').trim();
  const customerTel = customerTelRaw ? normalizePhone(customerTelRaw) : '';
  const note = String(input.note ?? '').trim();

  if (!Number.isInteger(courseMin) || courseMin < SLOT_STEP_MIN || courseMin > 720) {
    return { ok: false, error: 'コース時間が不正です' };
  }
  if (!isValidIntervalMin(intervalMin)) {
    return { ok: false, error: 'インターバルが不正です（0〜60分・5分刻み）' };
  }
  if (!customerName) return { ok: false, error: 'お客様名を入力してください' };
  if (customerTel && !/^\d{6,20}$/.test(customerTel)) {
    return { ok: false, error: '電話番号の形式が正しくありません' };
  }

  const auth = await assertBookingOwner(bookingId);
  if (!auth.ok) return { ok: false, error: auth.error };
  const svc = auth.svc;

  const { data: booking, error: bErr } = await svc
    .from('salon_bookings')
    .select('salon_id, therapist_id, slot_start, slot_end, status')
    .eq('id', bookingId)
    .maybeSingle();
  if (bErr || !booking) return { ok: false, error: '予約が見つかりません' };

  const slotStart = new Date(booking.slot_start as string);
  const newSlotEnd = new Date(slotStart.getTime() + (courseMin + intervalMin) * 60 * 1000);

  // 枠が変わる場合、cancelled 以外は他予約との重なりを再チェック（自分は除外）。
  if (booking.status !== 'cancelled' && newSlotEnd.toISOString() !== (booking.slot_end as string)) {
    let overlapQuery = svc
      .from('salon_bookings')
      .select('id')
      .neq('status', 'cancelled')
      .neq('id', bookingId)
      .lt('slot_start', newSlotEnd.toISOString())
      .gt('slot_end', slotStart.toISOString())
      .limit(overlapLimit(booking.therapist_id == null ? null : Number(booking.therapist_id)));
    overlapQuery = booking.therapist_id != null
      ? overlapQuery.eq('therapist_id', Number(booking.therapist_id))
      : overlapQuery.eq('salon_id', Number(booking.salon_id)).is('therapist_id', null);
    const { data: others, error: oErr } = await overlapQuery;
    if (oErr) return { ok: false, error: dbMessage(oErr) };
    if (others && others.length >= overlapLimit(booking.therapist_id == null ? null : Number(booking.therapist_id))) {
      return { ok: false, error: '枠を伸ばすと他の予約と重なります（先に移動やインターバル調整をしてください）' };
    }
  }

  // ★ フクエスCRMの休憩の時間に伸ばさない（第551便）
  if (booking.status !== 'cancelled' && booking.therapist_id != null && newSlotEnd.toISOString() !== (booking.slot_end as string)) {
    const brk = await breakConflict(svc, Number(booking.salon_id), Number(booking.therapist_id), slotStart, newSlotEnd);
    if (brk) return { ok: false, error: brk };
  }
  // ★ フクエスCRM：電話番号が入っていれば名寄せし直す（消したときは今のひも付けを残す）。
  const customerId = await linkBookingCustomer(svc, Number(booking.salon_id), customerTel, customerName);
  const { error: upErr } = await svc
    .from('salon_bookings')
    .update({
      course_name: courseName || '電話予約',
      course_min: courseMin,
      customer_name: customerName,
      customer_tel: customerTel,
      note: note || null,
      slot_end: newSlotEnd.toISOString(),
      ...(customerId ? { customer_id: customerId } : {}),
    })
    .eq('id', bookingId);
  if (upErr) {
    // 上の事前チェックをすり抜けた同時操作は、EXCLUDE 制約（23P01）がここで止める（2026-08-16）。
    if (isSlotConflictError(upErr.code)) {
      return { ok: false, error: '枠を伸ばすと他の予約と重なります（先に移動やインターバル調整をしてください）' };
    }
    return { ok: false, error: dbMessage(upErr) };
  }
  return { ok: true };
}
