'use client';

import Link from 'next/link';
import { safeAction, useCrmLinks } from '../CrmBase';
import { useEffect, useState } from 'react';
import { getCrmTherapists } from '@/app/actions/crmCustomers';
import { searchCrmBookings } from '@/app/actions/crmBookingList';
import { CRM_RECEIVED_LABEL, isUnreceived, yen, type CrmBookingListRow, type CrmBookingListTotals, type CrmBookingSearch, type CrmReceivedBy, type CrmTherapist } from '@/app/lib/crm/types';
import { CrmShell, useCrmAccess } from '../CrmShell';
import { ConsentView } from '../ConsentView';
import { getBusinessDateJST } from '@/lib/dutyStatus';

// フクエスCRM「予約一覧」（第571便・2026-09-20）。★ 日付をまたいで予約を探す（先月のキャンセル・担当ごと・名前や電話で）。
// ★ 行の日時を押すとその日のスケジュール、名前を押すと顧客台帳（ひも付いている人だけ）を開く。

/** 営業日（朝6時区切り）の YYYY-MM-DD。★ 第1986便: 正本は lib/dutyStatus（写しを4か所に持たない） */
const businessTodayJST = (): string => getBusinessDateJST();
function monthStart(d: string): string { return `${d.slice(0, 7)}-01`; }
function dt(iso: string): string {
  return new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}
function hm(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}
function businessDateOf(iso: string): string {
  return new Date(new Date(iso).getTime() + 9 * 3600_000 - 6 * 3600_000).toISOString().slice(0, 10);
}
function shiftDays(d: string, n: number): string {
  return new Date(new Date(`${d}T00:00:00Z`).getTime() + n * 86400_000).toISOString().slice(0, 10);
}
function shiftMonth(d: string, n: number): { from: string; to: string } {
  const [y, m] = d.split('-').map(Number);
  const s = new Date(Date.UTC(y, m - 1 + n, 1));
  const e = new Date(Date.UTC(y, m + n, 0));
  return { from: s.toISOString().slice(0, 10), to: e.toISOString().slice(0, 10) };
}

// ★ 第1975便（点検 §5）: 行の中のリンク（日時・お客様・電話）は高さ18px で押しにくかった → 見た目の行の高さは変えずに、押せる範囲だけ上下に広げた（-my-1.5 py-1.5＝約30px）
export default function CrmBookingsPage() {
  const { access, adminSalonQuery } = useCrmAccess();
  return (
    <CrmShell access={access} adminSalonQuery={adminSalonQuery} current="bookings">
      {(a) => <BookingsBody salonId={a.salonId} adminSalonQuery={adminSalonQuery} autoReceivedFrom={a.moneyEnabled ? a.autoReceivedFrom : null} moneyEnabled={a.moneyEnabled} />}
    </CrmShell>
  );
}

const STATUS_OPTIONS: Array<[CrmBookingSearch['status'], string]> = [
  ['all', 'すべて'], ['active', 'キャンセル以外'], ['unconfirmed', '未確定'], ['cancelled', 'キャンセル'], ['bad', '悪質キャンセル'],
];

function BookingsBody({ salonId, adminSalonQuery, autoReceivedFrom, moneyEnabled }: { salonId: number; adminSalonQuery: string; /** ★ 第1415便 */ autoReceivedFrom: string | null; moneyEnabled: boolean }) {
  const crm = useCrmLinks();
  const today = businessTodayJST();
  // ★ 第1218便: 既定の期間は「今月1日〜月末」（前は〜今日で、これからの予約＝未確定のネット予約が既定で出なかった）
  const [f, setF] = useState<CrmBookingSearch>({ from: monthStart(today), to: shiftMonth(today, 0).to, therapistId: null, status: 'all', source: '', q: '' });
  const [qInput, setQInput] = useState('');
  // ★ 第1228便: 「未受領」の判定（開始を過ぎたか）に使う今の時刻（開いたときの1回）
  const [nowMs] = useState(() => Date.now());
  // 結果は「どの条件の結果か（key）」と一緒に持つ（条件が変わったら読み込み中として出す）
  const [res, setRes] = useState<{ key: string; rows: CrmBookingListRow[]; totals: CrmBookingListTotals | null; err: string } | null>(null);
  // ★ 第2202便: 「さらに見る」（200件ずつ）。読んでいる最中の条件と、読めなかったときの文
  const [moreKey, setMoreKey] = useState('');
  const [moreErr, setMoreErr] = useState<{ key: string; text: string } | null>(null);
  const [therapists, setTherapists] = useState<CrmTherapist[]>([]);

  useEffect(() => {
    safeAction(getCrmTherapists(salonId)).then((r) => { if (r.ok) setTherapists(r.therapists); });
  }, [salonId]);

  const fKey = JSON.stringify(f);
  useEffect(() => {
    let alive = true;
    safeAction(searchCrmBookings(salonId, JSON.parse(fKey) as CrmBookingSearch)).then((r) => {
      if (!alive) return;
      setRes(r.ok ? { key: fKey, rows: r.rows, totals: r.totals, err: '' } : { key: fKey, rows: [], totals: null, err: r.error });
    });
    return () => { alive = false; };
  }, [salonId, fKey]);
  const rows = res && res.key === fKey ? res.rows : null;
  const totals = res && res.key === fKey ? res.totals : null;
  const err = res && res.key === fKey ? res.err : '';

  // 名前・電話は入力が止まって0.4秒で探す
  useEffect(() => {
    const t = setTimeout(() => setF((cur) => (cur.q === qInput ? cur : { ...cur, q: qInput })), 400);
    return () => clearTimeout(t);
  }, [qInput]);

  const list = rows ?? [];
  const hasMore = !!totals && list.length < totals.count;
  const loadMore = async () => {
    if (moreKey === fKey) return;
    const key = fKey;
    setMoreKey(key); setMoreErr(null);
    const r = await safeAction(searchCrmBookings(salonId, JSON.parse(key) as CrmBookingSearch, list.length));
    setMoreKey((k) => (k === key ? '' : k));
    if (!r.ok) { setMoreErr({ key, text: r.error }); return; }
    // ★ 見ているあいだに予約が増えると、同じ予約がもう一度返ることがある → id で重ねない。1件も増えなければ、これで全部とみなす
    setRes((cur) => {
      if (!cur || cur.key !== key) return cur;
      const seen = new Set(cur.rows.map((b) => b.id));
      const add = r.rows.filter((b) => !seen.has(b.id));
      if (add.length === 0 && cur.totals) return { ...cur, totals: { ...cur.totals, count: cur.rows.length } };
      return { ...cur, rows: [...cur.rows, ...add] };
    });
  };
  const sel = 'border border-slate-300 bg-white px-2 py-1.5 text-[13px]';
  const sep = adminSalonQuery ? '&' : '?';

  return (
    <div className="mx-auto max-w-6xl px-3 py-4">
      {/* 条件 */}
      <div className="flex flex-wrap items-end gap-2 border border-slate-200 bg-white p-3">
        <div>
          <p className="text-[11px] font-bold text-slate-500">期間（営業日）</p>
          <div className="flex items-center gap-1">
            <input type="date" className={sel} value={f.from} onChange={(e) => e.target.value && setF({ ...f, from: e.target.value })} />
            <span className="text-slate-400">〜</span>
            <input type="date" className={sel} value={f.to} onChange={(e) => e.target.value && setF({ ...f, to: e.target.value })} />
          </div>
        </div>
        <div className="flex gap-1">
          <button type="button" onClick={() => setF({ ...f, ...shiftMonth(f.from, -1) })} className="bg-[#3f51b5] px-2 py-1.5 text-[12px] font-bold text-white">◀ 前月</button>
          <button type="button" onClick={() => setF({ ...f, from: monthStart(today), to: shiftMonth(today, 0).to })} className="bg-pink-400 px-2 py-1.5 text-[12px] font-bold text-white">今月</button>
          <button type="button" onClick={() => setF({ ...f, ...shiftMonth(f.from, 1) })} className="bg-[#3f51b5] px-2 py-1.5 text-[12px] font-bold text-white">次月 ▶</button>
          {/* ★ 第1218便: 今日（営業日）から60日先まで */}
          <button type="button" onClick={() => setF({ ...f, from: today, to: shiftDays(today, 60) })} className="border border-[#3f51b5] bg-white px-2 py-1.5 text-[12px] font-bold text-[#3f51b5]">今後</button>
        </div>
        <div>
          <p className="text-[11px] font-bold text-slate-500">担当</p>
          <select className={sel} value={f.therapistId == null ? '' : String(f.therapistId)} onChange={(e) => setF({ ...f, therapistId: e.target.value === '' ? null : Number(e.target.value) })}>
            <option value="">全員</option>
            <option value="0">フリー（担当未定）</option>
            {therapists.map((t) => <option key={t.id} value={t.id}>{t.name}{t.isActive ? '' : '（非公開）'}</option>)}{/* ★ is_active は公開／非公開（10-06 低-1）。「在籍なし」は誤解を招くので直した */}
          </select>
        </div>
        <div>
          <p className="text-[11px] font-bold text-slate-500">状態</p>
          <select className={sel} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as CrmBookingSearch['status'] })}>
            {STATUS_OPTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div>
          <p className="text-[11px] font-bold text-slate-500">入り口</p>
          <select className={sel} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value as CrmBookingSearch['source'] })}>
            <option value="">すべて</option>
            <option value="web">フクエス（ネット予約）</option>
            <option value="manual">店で受付</option>
          </select>
        </div>
        <div className="min-w-[180px] flex-1">
          <p className="text-[11px] font-bold text-slate-500">名前・電話番号（一部でも）</p>
          <input className={`${sel} w-full`} value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="例）田中／5678" inputMode="search" />
        </div>
      </div>

      {/* 合計 */}
      <p className="my-2 text-[13px] font-bold text-slate-700">
        {rows == null ? '探しています…' : totals && (
          <>
            {totals.count.toLocaleString()}件（キャンセル {totals.cancels.toLocaleString()}件）／ 売上 <span className="text-[#3f51b5]">{yen(totals.sales)}</span> ／ 女子報酬 <span className="text-[#3f51b5]">{yen(totals.pay)}</span>
          </>
        )}
      </p>
      {err && <p className="mb-2 text-[13px] font-bold text-rose-600">{err}</p>}

      {rows && list.length === 0 && !err && (
        <p className="border border-slate-200 bg-white p-8 text-center text-[14px] text-slate-400">この条件の予約はありません</p>
      )}
      {/* ★ 第1231便（カッキーさん）: スマホはカード型（横スクロールなしで1件が全部見える）。PC は今までの表。 */}
      {list.length > 0 && (
        <div className="divide-y divide-slate-200 border border-slate-200 bg-white md:hidden">
          {list.map((b) => {
            const cancelled = b.status === 'cancelled';
            const received = b.receivedBy ? CRM_RECEIVED_LABEL[b.receivedBy as CrmReceivedBy] ?? '' : (moneyEnabled && isUnreceived(b, nowMs, autoReceivedFrom)) ? '未受領' : '';
            return (
              <div key={b.id} className={`px-3 py-2 text-[13px] ${cancelled ? 'text-slate-400' : ''}`}>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <Link href={`${crm.href('/')}${adminSalonQuery}${sep}date=${businessDateOf(b.slotStartISO)}`} className="-my-1.5 inline-block py-1.5 font-bold text-indigo-600">
                    {dt(b.slotStartISO)}
                  </Link>
                  <span className="text-slate-400">〜{hm(b.slotEndISO)}</span>
                  {cancelled
                    ? <span className={`px-1 text-[11px] font-bold text-white ${b.cancelBad ? 'bg-rose-600' : 'bg-slate-400'}`}>{b.cancelBad ? '悪質キャンセル' : 'キャンセル'}</span>
                    : b.status === 'new' ? <span className="bg-pink-500 px-1 text-[11px] font-bold text-white">未確定</span> : <span className="text-[11px] text-slate-500">確定</span>}
                  {received && <span className={`ml-auto text-[11px] font-bold ${received === '未受領' ? 'text-rose-600' : 'text-slate-500'}`}>{received}</span>}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2">
                  <span className="font-bold text-slate-700">{b.therapistName}</span>
                  <span className="text-slate-300">／</span>
                  {b.customerId ? (
                    <Link href={`${crm.href('/customers')}${adminSalonQuery}${sep}customer=${b.customerId}`} className="-my-1.5 inline-block py-1.5 font-bold text-slate-800 underline decoration-dotted underline-offset-2">
                      {b.customerName || '(名前なし)'}
                    </Link>
                  ) : (
                    <span>{b.customerName || '(名前なし)'}</span>
                  )}
                  {b.source === 'web' && <span className="border border-pink-500 px-1 text-[10px] font-bold text-pink-600">ﾌｸｴｽ</span>}
                  {b.customerTel && <a href={`tel:${b.customerTel.replace(/[^0-9+]/g, '')}`} className="-my-1.5 inline-block py-1.5 text-[11px] text-slate-400 underline decoration-dotted">{b.customerTel}</a>}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[12px] text-slate-600">
                  {b.courseName && <span>{b.courseName}</span>}
                  <span>料金 <span className="font-bold text-slate-800">{yen(b.priceTotal)}</span></span>
                  <span>報酬 <span className="font-bold text-slate-800">{yen(b.payTotal)}</span></span>
                  {b.consentAt && (
                    <ConsentView
                      salonId={salonId}
                      bookingId={b.id}
                      consentAt={b.consentAt}
                      bookingLabel={`${dt(b.slotStartISO)}〜${hm(b.slotEndISO)}`}
                      therapistName={b.therapistName}
                      customerName={b.customerName}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {list.length > 0 && (
        <div className="hidden overflow-x-auto border border-slate-200 bg-white md:block">
          <table className="w-full min-w-[860px] text-[13px]">
            <thead className="bg-slate-50 text-[11px] font-bold text-slate-500">
              <tr>
                <th className="px-2 py-2 text-left">日時</th>
                <th className="px-2 py-2 text-left">担当</th>
                <th className="px-2 py-2 text-left">お客様</th>
                <th className="px-2 py-2 text-left">コース</th>
                <th className="px-2 py-2 text-left">状態</th>
                <th className="px-2 py-2 text-right">料金</th>
                <th className="px-2 py-2 text-right">報酬</th>
                <th className="px-2 py-2 text-left">受領</th>
                <th className="px-2 py-2 text-left">同意書</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map((b) => {
                const cancelled = b.status === 'cancelled';
                return (
                  <tr key={b.id} className={cancelled ? 'text-slate-400' : ''}>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      <Link href={`${crm.href('/')}${adminSalonQuery}${sep}date=${businessDateOf(b.slotStartISO)}`} className="-my-1.5 inline-block py-1.5 font-bold text-indigo-600 hover:underline">
                        {dt(b.slotStartISO)}
                      </Link>
                      <span className="text-slate-400">〜{hm(b.slotEndISO)}</span>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5">{b.therapistName}</td>
                    <td className="px-2 py-1.5">
                      {b.customerId ? (
                        <Link href={`${crm.href('/customers')}${adminSalonQuery}${sep}customer=${b.customerId}`} className="-my-1.5 inline-block py-1.5 font-bold text-slate-800 hover:underline">
                          {b.customerName || '(名前なし)'}
                        </Link>
                      ) : (
                        <span>{b.customerName || '(名前なし)'}</span>
                      )}
                      {b.source === 'web' && <span className="ml-1 border border-pink-500 px-1 text-[10px] font-bold text-pink-600">ﾌｸｴｽ</span>}
                      {b.customerTel && <span className="ml-1 text-[11px] text-slate-400">{b.customerTel}</span>}
                    </td>
                    <td className="px-2 py-1.5">{b.courseName}</td>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      {cancelled
                        ? <span className={`px-1 text-[11px] font-bold text-white ${b.cancelBad ? 'bg-rose-600' : 'bg-slate-400'}`}>{b.cancelBad ? '悪質キャンセル' : 'キャンセル'}</span>
                        : b.status === 'new' ? <span className="bg-pink-500 px-1 text-[11px] font-bold text-white">未確定</span> : '確定'}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-right">{yen(b.priceTotal)}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-right">{yen(b.payTotal)}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-[12px]">{b.receivedBy ? CRM_RECEIVED_LABEL[b.receivedBy as CrmReceivedBy] ?? '' : (moneyEnabled && isUnreceived(b, nowMs, autoReceivedFrom)) ? '未受領' : ''}</td>
                    <td className="min-w-[140px] px-2 py-1.5 text-[12px]">
                      {b.consentAt ? (
                        <ConsentView
                          salonId={salonId}
                          bookingId={b.id}
                          consentAt={b.consentAt}
                          bookingLabel={`${dt(b.slotStartISO)}〜${hm(b.slotEndISO)}`}
                          therapistName={b.therapistName}
                          customerName={b.customerName}
                        />
                      ) : <span className="text-slate-300">—</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {hasMore && totals && (
        <div className="py-4 text-center">
          <p className="mb-2 text-[12px] text-slate-500">新しい順に {list.length.toLocaleString()}件を出しています（全部で {totals.count.toLocaleString()}件）</p>
          <button type="button" disabled={moreKey === fKey} onClick={() => void loadMore()} className="border border-[#3f51b5] bg-white px-8 py-2.5 text-[14px] font-bold text-[#3f51b5] disabled:opacity-50">
            {moreKey === fKey ? '読み込み中…' : 'さらに見る'}
          </button>
          {moreErr && moreErr.key === fKey && <p className="mt-2 text-[13px] font-bold text-rose-600">{moreErr.text}</p>}
        </div>
      )}
    </div>
  );
}
