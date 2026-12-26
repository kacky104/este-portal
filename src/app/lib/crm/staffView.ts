import { createServiceClient } from '@/app/lib/supabase/service';
import { businessDateJSTFrom } from '@/lib/dutyStatus';
import { isCrmActive } from '@/app/lib/crm/auth';
import { sharedRoomBands } from '@/app/lib/crm/roomShare';
import { STAFF_VIEW_TOKEN_RE, staffAxis, staffDayBaseMs, staffDayWindow, staffRoomStateAt, type StaffRoomState, type StaffSlot } from '@/lib/crmStaffView';

// フクエスCRM「スタッフ用ページ（部屋の空き状況）」の読み込み（第2183便・2026-12-23・アロマメイ様のご要望）。
// ★★ ログインなしで開くページなので、読む列をここで絞る。
//   読むのは: 部屋の名前と色・部屋メモ／その日の出勤の部屋（だれがどの部屋か）／予約の時間帯と状態。
//   読まないのは: お客様の名前・電話番号・備考／料金・報酬・支払い／女子の名前・写真。
//   ★ 列を足すときは「スタッフさんに見せてよいか」をカッキーさんに確かめてから。
// ★★ 第2190便（2026-12-26・アロマメイ様のご要望）: お店が設定で「女子の名前を出す」にしたときだけ、女子の名前を読む（crm_staff_views.show_names）。
//   既定は出さない。出すのは名前だけ（写真・報酬・連絡先は読まない）。
// ★ 鍵（token）は crm_staff_views（追加SQL_第2183便）。お店が「作り直す」「止める」と前のアドレスは開けない。
// ★ フクエスCRM の契約が切れている店は開けない。

/** slots＝その日の予約の時間帯ぜんぶ（終わった分も・早い順・1件ずつ）。タイムラインの帯に使う（第2184便） */
/** name＝その予約の女子の名前（お店が「女子の名前を出す」にしたときだけ入る） */
export type StaffViewSlot = StaffSlot & { name?: string };
/** names＝その日その部屋に居る女子の名前（「女子の名前を出す」のときだけ） */
export type StaffViewRoom = StaffRoomState & { room: string; colorKey: string; note: string; slots: StaffViewSlot[]; names: string[] };

export type StaffView =
  | { ok: false }
  | { ok: true; salonName: string; dateISO: string; nowMs: number; baseMs: number; showNames: boolean; axis: { startMin: number; endMin: number }; rooms: StaffViewRoom[]; unplaced: number };

export async function loadStaffView(token: string): Promise<StaffView> {
  if (!STAFF_VIEW_TOKEN_RE.test(token)) return { ok: false };
  const svc = createServiceClient();
  // ★ 第2190便: 列の名前を並べずに読む（show_names の列がまだ無い＝SQL 前でも、今までどおり開ける）
  const link = await svc.from('crm_staff_views').select('*').eq('token', token).maybeSingle();
  if (link.error || !link.data) return { ok: false };
  const salonId = Number(link.data.salon_id);
  const showNames = (link.data as { show_names?: unknown }).show_names === true;

  const nowMs = Date.now();
  const dateISO = businessDateJSTFrom(nowMs);
  const { fromMs, toMs } = staffDayWindow(dateISO);

  const [salonRes, setRes, dayRes, bookRes] = await Promise.all([
    svc.from('salons').select('name, crm_until').eq('id', salonId).maybeSingle(),
    svc.from('crm_settings').select('rooms, room_colors, room_notes, day_start_min, day_end_min').eq('salon_id', salonId).maybeSingle(),
    svc.from('crm_work_days').select('therapist_id, room, room_salon_id').eq('salon_id', salonId).eq('business_date', dateISO),
    svc.from('salon_bookings').select('therapist_id, slot_start, slot_end, status')
      .eq('salon_id', salonId).lt('slot_start', new Date(toMs).toISOString()).gt('slot_end', new Date(fromMs).toISOString()),
  ]);
  if (salonRes.error || !salonRes.data || setRes.error || dayRes.error || bookRes.error) {
    console.error('[crm] スタッフ用ページを読めなかった', salonId, salonRes.error?.message ?? setRes.error?.message ?? dayRes.error?.message ?? bookRes.error?.message ?? '店が無い');
    return { ok: false };
  }
  if (!isCrmActive((salonRes.data.crm_until as string | null) ?? null)) return { ok: false };

  const st = setRes.data;
  const rooms = Array.isArray(st?.rooms) ? (st.rooms as unknown[]).map(String).filter(Boolean) : [];
  const colors = st?.room_colors && typeof st.room_colors === 'object' && !Array.isArray(st.room_colors) ? (st.room_colors as Record<string, unknown>) : {};
  const notes = st?.room_notes && typeof st.room_notes === 'object' && !Array.isArray(st.room_notes) ? (st.room_notes as Record<string, unknown>) : {};

  // その日、だれがどの部屋か（自店の部屋だけ。提携店の部屋を借りている方は、この店の部屋には数えない）
  const roomOf = new Map<number, string>();
  for (const r of dayRes.data ?? []) {
    const room = String(r.room ?? '').trim();
    if (!room) continue;
    if (r.room_salon_id != null && Number(r.room_salon_id) !== salonId) continue;
    roomOf.set(Number(r.therapist_id), room);
  }

  // ★ 第2190便: 女子の名前（「出す」のお店だけ読む・その日に部屋が決まっている方だけ）。読めなければ名前なしで出す（ページは止めない）
  const nameOf = new Map<number, string>();
  if (showNames && roomOf.size > 0) {
    const th = await svc.from('therapists').select('id, name').eq('salon_id', salonId).in('id', [...roomOf.keys()]);
    if (th.error) console.error('[crm] スタッフ用ページ: 女子の名前を読めなかった（名前なしで出す）', salonId, th.error.message);
    for (const t of th.data ?? []) { const n = String(t.name ?? '').trim(); if (n) nameOf.set(Number(t.id), n); }
  }
  const namesOf = new Map<string, string[]>();
  for (const [tid, room] of roomOf) {
    const n = nameOf.get(tid);
    if (n) namesOf.set(room, [...(namesOf.get(room) ?? []), n]);
  }

  const slotsOf = new Map<string, StaffViewSlot[]>();
  const put = (room: string, s: StaffViewSlot) => { const xs = slotsOf.get(room) ?? []; xs.push(s); slotsOf.set(room, xs); };
  let unplaced = 0;
  for (const b of bookRes.data ?? []) {
    if (String(b.status ?? '') === 'cancelled') continue;
    const s = { startMs: Date.parse(String(b.slot_start)), endMs: Date.parse(String(b.slot_end)) };
    if (!(s.endMs > s.startMs)) continue;
    const room = b.therapist_id == null ? '' : roomOf.get(Number(b.therapist_id)) ?? '';
    // ★ 部屋が分からない予約は、これからの分だけ数えて知らせる（終わった分は知らせない）
    if (!room || !rooms.includes(room)) { if (s.endMs > nowMs) unplaced++; continue; }
    const who = b.therapist_id == null ? undefined : nameOf.get(Number(b.therapist_id));
    put(room, who ? { ...s, name: who } : s);
  }

  // 提携店の部屋共有（第1669便）: 同じ部屋を使う相手の店の予約も「使用中」に数える。使っていない店では {} が返る
  const bands = await sharedRoomBands(svc, salonId, dateISO);
  for (const [tid, list] of Object.entries(bands)) {
    if (!roomOf.has(Number(tid))) continue;
    for (const band of list) {
      if (!rooms.includes(band.room)) continue;
      put(band.room, { startMs: Date.parse(band.startISO), endMs: Date.parse(band.endISO) });
    }
  }

  const baseMs = staffDayBaseMs(dateISO);
  const all = [...slotsOf.values()].flat();
  return {
    ok: true,
    salonName: String(salonRes.data.name ?? ''),
    dateISO,
    nowMs,
    baseMs,
    showNames,
    axis: staffAxis(Number(st?.day_start_min) || 600, Number(st?.day_end_min) || 1740, all, baseMs),
    unplaced,
    rooms: rooms.map((room) => {
      const n = notes[room];
      const note = n && typeof n === 'object' ? String((n as Record<string, unknown>).text ?? '').trim() : '';
      const slots = [...(slotsOf.get(room) ?? [])].sort((a, b) => a.startMs - b.startMs);
      return { room, colorKey: String(colors[room] ?? ''), note, slots, names: namesOf.get(room) ?? [], ...staffRoomStateAt(slots, nowMs) };
    }),
  };
}
