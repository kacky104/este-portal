// フクエスCRM「スタッフ用ページ（部屋の空き状況）」の計算（第2183便・2026-12-23・アロマメイ様のご要望）。
//
// ★ ねらい: タオルや備品を補充するスタッフさんが、お客様の居ない部屋と時間を知るための、見るだけのページ。
// ★ このページに出すのは「部屋の名前・予約の時間帯・部屋メモ」だけ。
//   お客様の名前・電話番号・料金・女子の報酬・女子の名前は、読み込みもしない（app/lib/crm/staffView.ts）。
// ★ ここは純粋な計算だけ（DB を読まない）。点検: npm run check:crmstaffview

/** 専用アドレスの鍵の形（randomBytes(18) の base64url＝24文字。少し幅を持たせる） */
export const STAFF_VIEW_TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;

/** 次の予約がこの分数以内なら「まもなく予約」と出す（入れ違いでお客様と会わないように） */
export const STAFF_SOON_MIN = 15;

export type StaffSlot = { startMs: number; endMs: number };

export type StaffRoomState = {
  /** busy＝使用中／soon＝まもなく予約／free＝空き */
  state: 'busy' | 'soon' | 'free';
  /** busy のとき、いつまで */
  untilMs: number | null;
  /** 次の予約の始まり（無ければ null） */
  nextMs: number | null;
  /** いまより後に終わる時間帯（いまの分も含む・早い順） */
  rest: StaffSlot[];
};

/** 重なる・くっついている時間帯を1つにまとめて、早い順に並べる（続けて入っている予約は、ひと続きの「使用中」） */
export function mergeStaffSlots(slots: ReadonlyArray<StaffSlot>): StaffSlot[] {
  const xs = slots
    .filter((s) => Number.isFinite(s.startMs) && Number.isFinite(s.endMs) && s.endMs > s.startMs)
    .map((s) => ({ startMs: s.startMs, endMs: s.endMs }))
    .sort((a, b) => a.startMs - b.startMs);
  const out: StaffSlot[] = [];
  for (const s of xs) {
    const last = out[out.length - 1];
    if (last && s.startMs <= last.endMs) last.endMs = Math.max(last.endMs, s.endMs);
    else out.push(s);
  }
  return out;
}

/** その部屋の、いまの状態 */
export function staffRoomStateAt(slots: ReadonlyArray<StaffSlot>, nowMs: number): StaffRoomState {
  const rest = mergeStaffSlots(slots).filter((s) => s.endMs > nowMs);
  const cur = rest.find((s) => s.startMs <= nowMs) ?? null;
  const next = rest.find((s) => s.startMs > nowMs) ?? null;
  if (cur) return { state: 'busy', untilMs: cur.endMs, nextMs: next ? next.startMs : null, rest };
  if (next && next.startMs - nowMs <= STAFF_SOON_MIN * 60_000) return { state: 'soon', untilMs: null, nextMs: next.startMs, rest };
  return { state: 'free', untilMs: null, nextMs: next ? next.startMs : null, rest };
}

/** 時刻の書き方（日本時間）。営業日の次の日にかかる分は「翌1:30」 */
export function staffClock(ms: number, bizDateISO: string): string {
  const j = new Date(ms + 9 * 3600_000);
  const day = j.toISOString().slice(0, 10);
  const hm = j.getUTCHours() + ':' + String(j.getUTCMinutes()).padStart(2, '0');
  return day > bizDateISO ? '翌' + hm : hm;
}

/** その営業日の 0:00（日本時間）。タイムラインの「分」はここから数える（25:00 は 1500 分） */
export function staffDayBaseMs(bizDateISO: string): number {
  return Date.parse(bizDateISO + 'T00:00:00+09:00');
}

/**
 * ★ 第2184便: タイムラインの時間軸（その日 0:00 からの分・1時間きざみ）。
 *   ・もとはお店の設定の「スケジュールの表示時間」。予約がはみ出していれば、その分だけ広げる（見落とさないため）
 *   ・広げる限りは 朝6時〜翌朝7時（読み込みの窓と同じ）
 */
export function staffAxis(dayStartMin: number, dayEndMin: number, slots: ReadonlyArray<StaffSlot>, baseMs: number): { startMin: number; endMin: number } {
  let a = Number.isFinite(dayStartMin) ? dayStartMin : 600;
  let b = Number.isFinite(dayEndMin) ? dayEndMin : 1740;
  for (const s of slots) {
    a = Math.min(a, (s.startMs - baseMs) / 60_000);
    b = Math.max(b, (s.endMs - baseMs) / 60_000);
  }
  a = Math.max(360, Math.floor(a / 60) * 60);
  b = Math.min(1860, Math.ceil(b / 60) * 60);
  if (b <= a) b = a + 60;
  return { startMin: a, endMin: b };
}

/** 時間帯の、軸の上での位置（左からの％と幅の％）。軸の外にはみ出す分は切る。軸に入らなければ null */
export function staffBar(slot: StaffSlot, axis: { startMin: number; endMin: number }, baseMs: number): { leftPct: number; widthPct: number } | null {
  const total = axis.endMin - axis.startMin;
  const s = Math.max(axis.startMin, (slot.startMs - baseMs) / 60_000);
  const e = Math.min(axis.endMin, (slot.endMs - baseMs) / 60_000);
  if (!(e > s) || total <= 0) return null;
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return { leftPct: r(((s - axis.startMin) / total) * 100), widthPct: r(((e - s) / total) * 100) };
}

/** 営業日の読み込みの窓（その日の朝6時〜次の日の朝7時・日本時間）。CRM のスケジュールと同じ切り方 */
export function staffDayWindow(bizDateISO: string): { fromMs: number; toMs: number } {
  const fromMs = Date.parse(bizDateISO + 'T06:00:00+09:00');
  return { fromMs, toMs: fromMs + 25 * 3600_000 };
}
