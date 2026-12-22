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

/** 営業日の読み込みの窓（その日の朝6時〜次の日の朝7時・日本時間）。CRM のスケジュールと同じ切り方 */
export function staffDayWindow(bizDateISO: string): { fromMs: number; toMs: number } {
  const fromMs = Date.parse(bizDateISO + 'T06:00:00+09:00');
  return { fromMs, toMs: fromMs + 25 * 3600_000 };
}
