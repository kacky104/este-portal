'use server';

import { normalizePhone } from '@/app/lib/validation/phone';
import { dbMessage } from '@/app/lib/crm/dbError';
import { type CrmBookingSearch, type CrmBookingListRow, type CrmBookingListTotals } from '@/app/lib/crm/types';
import { assertCrm, businessWindow, validDate, readFail, therapistNames, displayTel, consentMap } from '@/app/lib/crm/server/core';

// ── 予約一覧・検索（第571便・2026-09-20）─────────────────
/** 一覧に1回で出す件数（「さらに見る」で続きを読む） */
const BOOKING_LIST_PAGE = 200;
/** Supabase が1回に返す上限 */
const DB_PAGE = 1000;

/**
 * 日付の範囲（営業日・最大1年）と条件で予約を探す。新しい順。
 * ★★ 第2202便（カッキーさん）: 件数の上限をなくした。
 *   ・件数・売上・報酬の合計は、いつも条件に合う【全部の予約】から出す（最初の1回だけ・要る列だけを読む）
 *   ・一覧は 200件ずつ（offset から）。続きは「さらに見る」で読む
 */
export async function searchCrmBookings(
  salonId: number,
  f: CrmBookingSearch,
  offset = 0,
): Promise<{ ok: true; rows: CrmBookingListRow[]; totals: CrmBookingListTotals | null } | { ok: false; error: string }> {
  const auth = await assertCrm(salonId);
  if (!auth.ok) return auth;
  if (!validDate(f.from) || !validDate(f.to) || f.from > f.to) return { ok: false, error: '日付の範囲が正しくありません' };
  const days = (new Date(`${f.to}T00:00:00Z`).getTime() - new Date(`${f.from}T00:00:00Z`).getTime()) / 86400000;
  if (days > 366) return { ok: false, error: '期間は1年以内にしてください' };
  const start = Number.isInteger(offset) && offset > 0 ? offset : 0;
  const svc = auth.svc;
  const text = String(f.q ?? '').trim().slice(0, 40);
  // ★ 一覧と合計で、同じ条件を使う（2つの条件がずれないように1か所で作る）
  const query = <C extends string>(cols: C, withCount = false) => {
    let q = svc.from('salon_bookings')
      .select(cols, withCount ? { count: 'exact' } : undefined)
      .eq('salon_id', salonId)
      .gte('slot_start', businessWindow(f.from).startISO)
      .lt('slot_start', businessWindow(f.to).endISO);
    if (f.therapistId === 0) q = q.is('therapist_id', null);
    else if (f.therapistId) q = q.eq('therapist_id', f.therapistId);
    if (f.status === 'active') q = q.neq('status', 'cancelled');
    else if (f.status === 'unconfirmed') q = q.eq('status', 'new');
    else if (f.status === 'cancelled') q = q.eq('status', 'cancelled');
    else if (f.status === 'bad') q = q.eq('status', 'cancelled').eq('cancel_bad', true);
    if (f.source === 'web' || f.source === 'manual') q = q.eq('source', f.source);
    if (text) {
      const digits = normalizePhone(text).replace(/[^0-9]/g, '');
      if (digits.length >= 3 && digits.length === normalizePhone(text).length) q = q.ilike('customer_tel', `%${digits}%`);
      else q = q.ilike('customer_name', `%${text.replace(/[%_\\]/g, '')}%`);
    }
    return q;
  };

  /** 条件に合う予約ぜんぶの件数と合計。読めない所が1つでもあれば投げる（少ない合計を出さない） */
  const readTotals = async (): Promise<CrmBookingListTotals> => {
    const sumPage = (from: number, withCount = false) =>
      query('status, price_total, pay_total', withCount).order('id').range(from, from + DB_PAGE - 1);
    const out: CrmBookingListTotals = { count: 0, cancels: 0, sales: 0, pay: 0 };
    const add = (list: Array<{ status: unknown; price_total: unknown; pay_total: unknown }>) => list.forEach((b) => {
      out.count += 1;
      if (b.status === 'cancelled') { out.cancels += 1; return; }
      out.sales += Number(b.price_total) || 0;
      out.pay += Number(b.pay_total) || 0;
    });
    const first = await sumPage(0, true);
    if (first.error) throw new Error(first.error.message);
    add(first.data ?? []);
    const all = first.count ?? 0;
    // ★ 1,000件を超えるときは、続きを5つずつ同時に読む（1年ぶんでも待たせない）
    for (let from = DB_PAGE; from < all; from += DB_PAGE * 5) {
      const starts = [0, 1, 2, 3, 4].map((i) => from + i * DB_PAGE).filter((x) => x < all);
      for (const r of await Promise.all(starts.map((x) => sumPage(x)))) {
        if (r.error) throw new Error(r.error.message);
        add(r.data ?? []);
      }
    }
    return out;
  };

  const [listRes, totalsRes] = await Promise.all([
    query('id, slot_start, slot_end, therapist_id, course_name, customer_name, customer_tel, customer_id, status, cancel_bad, source, price_total, pay_total, received_by')
      .order('slot_start', { ascending: false }).order('id').range(start, start + BOOKING_LIST_PAGE - 1),
    start === 0 ? readTotals().then((v) => ({ v, e: null as unknown })).catch((e: unknown) => ({ v: null, e })) : null,
  ]);
  if (listRes.error) return { ok: false, error: dbMessage(listRes.error) };
  if (totalsRes && !totalsRes.v) return readFail(totalsRes.e);
  let names: Map<number, string>;
  try {
    names = await therapistNames(svc, salonId);
  } catch (e) {
    return readFail(e); // ★ 第1987便
  }
  const rows = (listRes.data ?? []).map((b) => ({
    id: String(b.id),
    slotStartISO: String(b.slot_start),
    slotEndISO: String(b.slot_end),
    therapistName: b.therapist_id == null ? 'フリー' : names.get(Number(b.therapist_id)) ?? '(不明)',
    courseName: String(b.course_name ?? ''),
    customerName: String(b.customer_name ?? ''),
    customerTel: displayTel(b.customer_tel), // ★ 第1220便: 削除済み（0000000000）は出さない
    customerId: b.customer_id == null ? null : Number(b.customer_id),
    status: String(b.status),
    cancelBad: Boolean(b.cancel_bad),
    source: String(b.source ?? ''),
    priceTotal: b.price_total == null ? null : Number(b.price_total),
    payTotal: b.pay_total == null ? null : Number(b.pay_total),
    receivedBy: String(b.received_by ?? ''),
    consentAt: null as string | null,
  }));
  let cMap: Map<string, string>;
  try {
    cMap = await consentMap(svc, salonId, rows.map((r) => r.id));
  } catch (e) {
    return readFail(e); // ★ 第1987便（同意書の印を「無し」と出さない）
  }
  rows.forEach((r) => { r.consentAt = cMap.get(r.id) ?? null; });
  return { ok: true, rows, totals: totalsRes?.v ?? null };
}
