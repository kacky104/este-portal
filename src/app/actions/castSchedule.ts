'use server';

// /cast の「スケジュール」（第599便・2026-09-20）。★ セラピスト本人の、その営業日の出勤と予約をタイムラインで見る。
// ★ 第572便の「報酬明細」を置き換えた（報酬はセラピストが記録帳で自分で入れるため・カッキーさんの決定）。
// ★ 見せるのは、お店が CRM 契約中で、設定「セラピストへの公開」（crm_settings.cast_pay_enabled・列名は第572便のまま）が ON のときだけ。
// ★ 返すのは本人の行だけ：出勤の時間・休憩・待機場所（部屋）・予約の時間／コース／お客様の名前。
//   ★ 第630便: ニックネーム（cast_customer_nicknames・本人だけ）と「あなたの接客 ◯回目」を足した。★ 鍵の customer_id は画面に渡さない。
//   ★ 第628便: ポップアップ用に 指名の名前・延長とオプションの名前 を足した（どれも料金なし）。
//   ★ 電話番号・料金・報酬・お店のメモ・ほかのセラピストの予定は返さない。
//   ★★ 第1412便（2026-10-12・ラビリンス様のご要望・カッキーさん）: 本人の【その日の報酬の合計】だけは返す（出勤の行に「報酬 ¥25,000」と出す）。
//     中身はフクエスCRM のセラピスト欄と同じ（確定済みなら 確定の報酬＋手当、まだなら キャンセル以外の予約の報酬の合計）。
//     ★ 予約1件ごとの料金・報酬は今までどおり返さない。★ 上の「今日の報酬」（記録帳でセラピストが入れた値）とは別物で、そちらは変えない。
// ★ ログイン中の user_id → therapists.id を確かめてから service_role で読む（castCustomers と同じ流儀・旧 castPay も同じだった）。

import { nominationBadge, type CrmBookingItem, type CrmNominationBadge } from '@/app/lib/crm/types';
import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { resolveCastTarget } from '@/app/lib/castTarget';
import { getCalendarDateJST } from '@/lib/dutyStatus';
import { pointsYenBySalon } from '@/app/lib/points/server';

type Svc = ReturnType<typeof createServiceClient>;

export type CastScheduleBooking = {
  startMin: number; // その日 0:00（JST）からの分。翌日にまたぐと 1440 を超える
  endMin: number;
  course: string;
  customerName: string;
  /** 指名の種類（第614便）：本＝本指名／ﾌﾘｰ＝フリー／ﾈｯﾄ＝ネット指名。お店が指名を入れていない・ほかの指名のときは null */
  nomination: CrmNominationBadge | null;
  // ── ここから下はポップアップ用（第628便）。★ 料金・報酬・電話番号・お店のメモは返さない ──
  /** 指名の名前そのまま（「本指名」「ネット指名」、お店が足した指名名も）。無ければ '' */
  nominationName: string;
  /** 延長の名前（料金なし） */
  extensions: string[];
  /** オプションの名前（料金なし） */
  options: string[];
  // ── ニックネームと接客回数（第630便）。★ customer_id・電話番号は返さない ──
  /** 予約の id（ニックネームを保存するときにこれを指す） */
  bookingId: string;
  /** お店の顧客台帳にひも付いている予約か（電話番号が無い手入力の予約は false＝ニックネームを付けられない） */
  canNickname: boolean;
  /** このセラピストがそのお客様に付けたニックネーム（無ければ ''） */
  nickname: string;
  /** このセラピストの接客として何回目か（キャンセル以外を日時順に数える）。台帳にひも付かない予約は null */
  visitNo: number | null;
  /** ★ 第2060便: 料金の内訳と合計。お店が「女子に料金を見せる」を ON にしたときだけ（OFF・料金未入力は null）。★ 報酬は入れない */
  price: CastBookingPrice | null;
  /** ★ 第1213便: キャンセルになった予約か（消さずに「キャンセル」と分かる形で出す）。★ 悪質キャンセルの印（cancel_bad）は返さない */
  cancelled: boolean;
};
export type CastBookingPrice = {
  /** 内訳（コース・指名・延長・オプション・割引の順）。割引の amount はマイナス */
  lines: Array<{ label: string; name: string; amount: number }>;
  total: number;
  /** フクエスポイントの利用（円）。無ければ 0 */
  pointsYen: number;
  /** お客様から受け取る額（合計 − ポイント） */
  receive: number;
};
export type CastScheduleDay = {
  date: string;
  dayStartMin: number;
  dayEndMin: number;
  room: string;
  shifts: Array<{ startMin: number; endMin: number }>;
  breakStartMin: number | null;
  breakEndMin: number | null;
  bookings: CastScheduleBooking[];
  /** ★ 第1412便: その日の報酬の合計（CRM のセラピスト欄と同じ）。出勤も予約も無い日は 0 */
  pay: number;
  /** ★ 第1412便: お店が報酬を確定済みか */
  payConfirmed: boolean;
};

/** 予約の crm_items（jsonb）から、指名・延長・オプションの【名前だけ】拾う。★ 料金・報酬は読まない（/cast には出さないため） */
function itemsOf(raw: unknown): { nomination: CrmNominationBadge | null; nominationName: string; extensions: string[]; options: string[] } {
  const out = { nomination: null as CrmNominationBadge | null, nominationName: '', extensions: [] as string[], options: [] as string[] };
  if (!Array.isArray(raw)) return out;
  const noms: CrmBookingItem[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    const kind = String(r?.kind ?? '');
    const name = String(r?.name ?? '').trim();
    if (!name) continue;
    if (kind === 'nomination') noms.push({ kind: 'nomination', name, minutes: 0, price: 0, pay: 0 });
    else if (kind === 'extension') out.extensions.push(name);
    else if (kind === 'option') out.options.push(name);
  }
  out.nomination = nominationBadge(noms);
  out.nominationName = noms[0]?.name ?? '';
  return out;
}

/** ★ 第1777便: 読み取りだけ。viewAs があれば、その店のオーナー様・運営が見るだけで読む（lib/castTarget.ts） */
async function meRead(viewAs: number | null): Promise<{ svc: Svc; therapistId: number; salonId: number } | null> {
  const t = await resolveCastTarget(viewAs);
  return t ? { svc: createServiceClient(), therapistId: t.therapistId, salonId: t.salonId } : null;
}

async function me(): Promise<{ svc: Svc; therapistId: number; salonId: number } | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const svc = createServiceClient();
  // ★ 第1223便: 同じログインが2人のセラピストに紐づいていると maybeSingle がエラー→null で黙ってスケジュールが出なかった → 先頭の1人を使う
  const { data: rows } = await svc.from('therapists').select('id, salon_id').eq('user_id', user.id).order('id').limit(1);
  const data = rows?.[0];
  if (!data?.id || data.salon_id == null) return null;
  return { svc, therapistId: Number(data.id), salonId: Number(data.salon_id) };
}

const PRICE_KINDS: Array<[string, string]> = [['course', 'コース'], ['nomination', '指名'], ['extension', '延長'], ['option', 'オプション'], ['discount', '割引']];
/** ★ 第2060便: 予約の crm_items から料金の内訳を作る（報酬 pay は読まない） */
function priceOf(raw: unknown, priceTotal: unknown, pointsYen: number): CastBookingPrice | null {
  if (priceTotal == null || !Number.isFinite(Number(priceTotal))) return null;
  const lines: CastBookingPrice['lines'] = [];
  if (Array.isArray(raw)) {
    for (const [kind, label] of PRICE_KINDS) {
      for (const r of raw as Record<string, unknown>[]) {
        if (String(r?.kind ?? '') !== kind) continue;
        const name = String(r?.name ?? '').trim();
        const p = Number(r?.price) || 0;
        if (!name && p === 0) continue;
        lines.push({ label, name, amount: kind === 'discount' ? -Math.abs(p) : p });
      }
    }
  }
  const total = Number(priceTotal);
  const pts = Math.max(0, Math.min(total, pointsYen || 0));
  return { lines, total, pointsYen: pts, receive: Math.max(0, total - pts) };
}

/** ★ 第2060便: お店が「女子に料金を見せる」を ON にしているか。列が無い（SQL 前）・読めないときは OFF */
async function readPriceOn(svc: Svc, salonId: number): Promise<boolean> {
  const { data, error } = await svc.from('crm_settings').select('cast_price_enabled').eq('salon_id', salonId).maybeSingle();
  return !error && Boolean((data as { cast_price_enabled?: unknown } | null)?.cast_price_enabled);
}

async function readEnabled(svc: Svc, salonId: number): Promise<{ on: boolean; dayStartMin: number; dayEndMin: number }> {
  const [{ data: salon }, { data: st }] = await Promise.all([
    svc.from('salons').select('crm_until').eq('id', salonId).maybeSingle(),
    svc.from('crm_settings').select('cast_pay_enabled, day_start_min, day_end_min').eq('salon_id', salonId).maybeSingle(),
  ]);
  const active = !!salon?.crm_until && String(salon.crm_until).slice(0, 10) >= getCalendarDateJST();
  return {
    on: active && !!st?.cast_pay_enabled,
    dayStartMin: Number(st?.day_start_min) || 600,
    dayEndMin: Number(st?.day_end_min) || 1740,
  };
}

/** /cast で「スケジュール」タブを出すかどうか */
export async function isCastScheduleEnabled(viewAs: number | null = null): Promise<boolean> {
  const m = await meRead(viewAs);
  if (!m) return false;
  return (await readEnabled(m.svc, m.salonId)).on;
}

function hmToMin(t: unknown): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t ?? ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** その営業日（朝6時区切り）の本人の出勤と予約 */
export async function getCastScheduleDay(
  date: string,
  viewAs: number | null = null,
): Promise<{ ok: true; day: CastScheduleDay } | { ok: false; error: string }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: '日付が正しくありません' };
  const m = await meRead(viewAs);
  if (!m) return { ok: false, error: 'ログインしてください' };
  const en = await readEnabled(m.svc, m.salonId);
  if (!en.on) return { ok: false, error: 'お店がスケジュールを公開していません' };

  const base = new Date(`${date}T00:00:00+09:00`).getTime();
  const from = new Date(base + 6 * 3600_000).toISOString();
  const to = new Date(base + 30 * 3600_000).toISOString();

  const [{ data: sch }, { data: wd }, { data: bs, error: bErr }, { data: cf }] = await Promise.all([
    m.svc.from('therapist_schedules').select('start_time, end_time')
      .eq('therapist_id', m.therapistId).eq('schedule_date', date).eq('is_active', true),
    m.svc.from('crm_work_days').select('room, break_start_min, break_end_min')
      .eq('salon_id', m.salonId).eq('therapist_id', m.therapistId).eq('business_date', date).maybeSingle(),
    // ★ 第1213便: キャンセルの予約も読む（消えたように見せず「キャンセル」と出すため）。画面側でタイムラインからは外す
    m.svc.from('salon_bookings').select('id, customer_id, slot_start, slot_end, course_min, course_name, customer_name, crm_items, status, pay_total, price_total')
      .eq('salon_id', m.salonId).eq('therapist_id', m.therapistId)
      .gte('slot_start', from).lt('slot_start', to).order('slot_start').order('id'),
    // ★ 第1412便: お店の報酬確定（あれば、確定の報酬＋手当を出す＝CRM のセラピスト欄と同じ）
    m.svc.from('crm_pay_confirms').select('pay_total, allowance')
      .eq('salon_id', m.salonId).eq('therapist_id', m.therapistId).eq('business_date', date).maybeSingle(),
  ]);
  if (bErr) return { ok: false, error: '読み込めませんでした' };

  const shifts: Array<{ startMin: number; endMin: number }> = [];
  for (const r of sch ?? []) {
    const s = hmToMin(r.start_time);
    let e = hmToMin(r.end_time);
    if (s == null || e == null) continue;
    if (e <= s) e += 1440; // 翌日にまたぐ
    // ★ 第1412便: 朝6時より前に始まる出勤（00:00〜05:30 開始）は、その日の営業日の翌0時台（第1408便 scheduleWindowUtc と同じ読み方）
    if (s < 6 * 60) shifts.push({ startMin: s + 1440, endMin: e + 1440 });
    else shifts.push({ startMin: s, endMin: e });
  }
  // ★ 第630便: 台帳にひも付く予約のお客様について、本人のニックネームと、本人の接客の順番を引く
  const custIds = [...new Set((bs ?? []).map((b) => b.customer_id).filter((v) => v != null).map(Number))];
  const nick = new Map<number, string>();
  const order = new Map<number, string[]>(); // customer_id → この人の本人の予約 id（日時順）
  if (custIds.length > 0) {
    const [{ data: nk }, { data: hist }] = await Promise.all([
      m.svc.from('cast_customer_nicknames').select('customer_id, nickname')
        .eq('therapist_id', m.therapistId).in('customer_id', custIds),
      m.svc.from('salon_bookings').select('id, customer_id, slot_start')
        .eq('salon_id', m.salonId).eq('therapist_id', m.therapistId).neq('status', 'cancelled')
        .in('customer_id', custIds).order('slot_start').order('id'),
    ]);
    for (const r of nk ?? []) nick.set(Number(r.customer_id), String(r.nickname ?? ''));
    for (const r of hist ?? []) {
      const k = Number(r.customer_id);
      const arr = order.get(k) ?? [];
      arr.push(String(r.id));
      order.set(k, arr);
    }
  }

  // ★ 第2060便: 料金を見せるお店だけ、ポイント利用を読む（OFF のお店では料金を1円も返さない）
  const priceOn = await readPriceOn(m.svc, m.salonId);
  const pts = priceOn ? await pointsYenBySalon(m.svc, m.salonId) : new Map<string, number>();
  const bookings: CastScheduleBooking[] = (bs ?? []).map((b) => {
    const s = Math.round((new Date(String(b.slot_start)).getTime() - base) / 60000);
    // ★ 第2140便（2026-12-20・オイルクエスト様）: 終わりは施術の終わり（開始＋course_min・延長込み）。slot_end はインターバル込みなので、course_min が無い古い予約だけに使う
    const cm = Number(b.course_min) || 0;
    const e = cm > 0 ? s + cm : b.slot_end ? Math.round((new Date(String(b.slot_end)).getTime() - base) / 60000) : s + 60;
    const it = itemsOf(b.crm_items);
    const cid = b.customer_id == null ? null : Number(b.customer_id);
    return {
      startMin: s,
      endMin: Math.max(e, s + 10),
      course: String(b.course_name ?? ''),
      customerName: String(b.customer_name ?? ''),
      nomination: it.nomination,
      nominationName: it.nominationName,
      extensions: it.extensions,
      options: it.options,
      bookingId: String(b.id),
      canNickname: cid != null,
      nickname: cid != null ? (nick.get(cid) ?? '') : '',
      visitNo: cid != null ? ((order.get(cid) ?? []).indexOf(String(b.id)) + 1 || null) : null,
      price: priceOn ? priceOf(b.crm_items, b.price_total, pts.get(String(b.id)) ?? 0) : null,
      cancelled: String(b.status) === 'cancelled',
    };
  });

  return {
    ok: true,
    day: {
      date,
      dayStartMin: en.dayStartMin,
      dayEndMin: en.dayEndMin,
      room: String(wd?.room ?? ''),
      shifts,
      breakStartMin: wd?.break_start_min == null ? null : Number(wd.break_start_min),
      breakEndMin: wd?.break_end_min == null ? null : Number(wd.break_end_min),
      bookings,
      // ★ 第1412便: 報酬の合計。確定済みなら 確定の報酬＋手当、まだなら キャンセル以外の予約の報酬の合計（CRM のセラピスト欄と同じ）
      pay: cf
        ? (Number(cf.pay_total) || 0) + (Number(cf.allowance) || 0)
        : (bs ?? []).filter((b) => String(b.status) !== 'cancelled').reduce((a, b) => a + (Number(b.pay_total) || 0), 0),
      payConfirmed: !!cf,
    },
  };
}

// ── これからの予約（第1211便・2026-10-06・カッキーさん） ─────────────────────────
// ★ 「スケジュール」タブのバッジ（まだ見ていない新しい予約の数）と、スケジュールの下の「これからの予約」の一覧に使う。
// ★ ねらい: 3日後・3週間後の事前予約を見落とさない。1日ずつ「翌日 ▶」を押さなくても、先の予約が1か所で分かる。
// ★★ 何日先まで、の期限は置かない（カッキーさんの確認: 3週間先の予約が2週間の窓に入るまで出ない、を避ける）。
//   代わりに件数で頭打ち（近い順に UPCOMING_LIMIT 件）。1人のセラピストの先の予約がこれを超えることは、まず無い。
// ★ 返すのは本人の、まだ終わっていない予約だけ。時間・コース・お客様の名前・指名のバッジ。電話番号・料金・報酬は返さない。
// ★★ 第1213便（2026-10-06・カッキーさん）: キャンセルされた予約も返す（cancelled=true）。
//   ・以前は一覧から消えるだけで、セラピストから見ると「予約がいきなり無くなった」になっていた。
//   ・「見た」の印（sig）はキャンセルで別の値になる＝キャンセルも「まだ見ていないお知らせ」としてバッジに数える。
//   ・★ 出せるのは【キャンセル】にした予約だけ。お店が【削除】した予約は DB に行が残らないので出せない。
//     ★ 第1227便: 「キャンセル後に同じ枠へ新しい予約が入るとキャンセル行が消される」はやめた（UNIQUE をキャンセル以外だけに）＝キャンセル表示は残る。
export type CastUpcomingBooking = {
  bookingId: string;
  /** 「見た」の印に使う値＝予約 id＋開始時刻（キャンセルは末尾に :x）。★ 時間が変わる・キャンセルになる・キャンセルから戻ると別の値＝もう一度「新しい」になる */
  sig: string;
  /** ★ 第1213便: キャンセルになった予約か */
  cancelled: boolean;
  /** その予約の営業日（朝6時区切り）YYYY-MM-DD。一覧で押したときに開く日 */
  date: string;
  /** その営業日 0:00（JST）からの分。翌日にまたぐと 1440 を超える */
  startMin: number;
  endMin: number;
  course: string;
  customerName: string;
  nomination: CrmNominationBadge | null;
};

const UPCOMING_LIMIT = 50;

export async function getCastUpcomingBookings(viewAs: number | null = null): Promise<{ ok: true; items: CastUpcomingBooking[] } | { ok: false; error: string }> {
  const m = await meRead(viewAs);
  if (!m) return { ok: false, error: 'ログインしてください' };
  const en = await readEnabled(m.svc, m.salonId);
  // ★ お店がスケジュールを公開していないときは「0件」（タブ自体が出ないので、バッジも一覧も出ない）
  if (!en.on) return { ok: true, items: [] };

  const now = Date.now();
  // ★ いま接客中の予約も「これから」に入れる（始まりが少し前でも、終わりがまだ先なら残す）ので、6時間前から読んで下で絞る
  const { data: bs, error } = await m.svc
    .from('salon_bookings')
    .select('id, slot_start, slot_end, course_min, course_name, customer_name, crm_items, status')
    .eq('salon_id', m.salonId)
    .eq('therapist_id', m.therapistId)
    .gte('slot_start', new Date(now - 6 * 3600_000).toISOString())
    .order('slot_start')
    .order('id')
    .limit(UPCOMING_LIMIT + 10);
  if (error) return { ok: false, error: '読み込めませんでした' };

  const items: CastUpcomingBooking[] = [];
  for (const b of bs ?? []) {
    const s = new Date(String(b.slot_start)).getTime();
    if (!Number.isFinite(s)) continue;
    const eRaw = b.slot_end ? new Date(String(b.slot_end)).getTime() : NaN;
    const cm = Number(b.course_min) || 0; // ★ 第2140便: 施術の終わり（インターバルを入れない）
    const e = cm > 0 ? s + cm * 60_000 : Number.isFinite(eRaw) ? eRaw : s + 60 * 60_000;
    if (e <= now) continue; // もう終わった予約
    // 営業日（朝6時区切り・JST）: 0:00〜5:59 に始まる予約は前の日のぶん
    const date = new Date(s + 9 * 3600_000 - 6 * 3600_000).toISOString().slice(0, 10);
    const base = new Date(`${date}T00:00:00+09:00`).getTime();
    const startMin = Math.round((s - base) / 60000);
    const cancelled = String(b.status) === 'cancelled';
    items.push({
      bookingId: String(b.id),
      sig: `${String(b.id)}:${s}${cancelled ? ':x' : ''}`,
      cancelled,
      date,
      startMin,
      endMin: Math.max(Math.round((e - base) / 60000), startMin + 10),
      course: String(b.course_name ?? ''),
      customerName: String(b.customer_name ?? ''),
      nomination: itemsOf(b.crm_items).nomination,
    });
    if (items.length >= UPCOMING_LIMIT) break;
  }
  return { ok: true, items };
}

/**
 * 予約のお客様に、本人だけのニックネームを付ける／変える／消す（第630便）。
 * ★ 画面からは予約 id だけ受け取り、サーバーで「本人の予約か」を確かめてから customer_id を引く（customer_id は画面に出さない）。
 * ★ 空文字で消す。30文字まで。
 */
export async function setCastCustomerNickname(
  bookingId: string,
  nickname: string,
): Promise<{ ok: true; nickname: string } | { ok: false; error: string }> {
  const m = await me();
  if (!m) return { ok: false, error: 'ログインしてください' };
  const en = await readEnabled(m.svc, m.salonId);
  if (!en.on) return { ok: false, error: 'お店がスケジュールを公開していません' };
  const name = String(nickname ?? '').replace(/\s+/g, ' ').trim();
  if ([...name].length > 30) return { ok: false, error: 'ニックネームは30文字までです' };
  if (!bookingId) return { ok: false, error: '予約が見つかりません' };

  const { data: bk } = await m.svc.from('salon_bookings').select('customer_id')
    .eq('id', bookingId).eq('salon_id', m.salonId).eq('therapist_id', m.therapistId).maybeSingle();
  if (!bk) return { ok: false, error: '予約が見つかりません' };
  if (bk.customer_id == null) return { ok: false, error: '電話番号が無い予約には付けられません' };
  const customerId = Number(bk.customer_id);

  if (!name) {
    const { error } = await m.svc.from('cast_customer_nicknames').delete()
      .eq('therapist_id', m.therapistId).eq('customer_id', customerId);
    if (error) return { ok: false, error: '保存できませんでした' };
    return { ok: true, nickname: '' };
  }
  const { error } = await m.svc.from('cast_customer_nicknames').upsert(
    { therapist_id: m.therapistId, customer_id: customerId, nickname: name, updated_at: new Date().toISOString() },
    { onConflict: 'therapist_id,customer_id' },
  );
  if (error) return { ok: false, error: '保存できませんでした' };
  return { ok: true, nickname: name };
}
