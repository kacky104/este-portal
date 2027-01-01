'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { getCrmMonthStats } from '@/app/actions/crmReports';
import { listCrmDormantCustomers } from '@/app/actions/crmCustomers';
import { CRM_CATEGORY_LABEL, yen, type CrmDormantCustomer, type CrmMonthStats, type CrmStatRow } from '@/app/lib/crm/types';
import { safeAction, useCrmLinks } from '../CrmBase';
import { CrmShell, useCrmAccess } from '../CrmShell';

// フクエスCRM「レポート」（第540便・2026-09-19）。
// ★ 月ごとに、営業日（6:00〜翌6:00）で予約を数える。締めていない日も入る（日報は締めた日だけ）。
// ★ 売上・報酬は予約に入れた料金（料金を入れていない予約は0円で数え、件数を知らせる）。

function thisMonthJST(): string {
  return new Date(Date.now() + 9 * 3600_000 - 6 * 3600_000).toISOString().slice(0, 7);
}
function shiftMonth(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

export default function CrmStatsPage() {
  const { access, adminSalonQuery } = useCrmAccess();
  return (
    <CrmShell access={access} adminSalonQuery={adminSalonQuery} current="stats">
      {(a) => <StatsBody salonId={a.salonId} adminSalonQuery={adminSalonQuery} />}
    </CrmShell>
  );
}

function Bar({ value, max, color }: { value: number; max: number; color: string }) {
  const w = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-2.5 w-full bg-slate-100">
      <div className="h-full" style={{ width: `${value > 0 ? w : 0}%`, background: color }} />
    </div>
  );
}

function Table({ title, rows, color, note, action }: { title: string; rows: CrmStatRow[]; color: string; note?: string; action?: ReactNode }) {
  const max = Math.max(0, ...rows.map((r) => r.sales));
  const maxCount = Math.max(0, ...rows.map((r) => r.count));
  const useCount = max === 0;
  // ★ 第2204便: 指名の内訳（女子別だけ）。「その他」は、ある月だけ列を出す（足すと本数に合うように）
  const hasNoms = rows.some((r) => r.noms);
  const hasOther = rows.some((r) => (r.noms?.other ?? 0) > 0);
  return (
    <section className="border border-slate-200 bg-white">
      <div className="border-b border-slate-200 bg-slate-50 px-4 py-2">
        <div className="flex items-center gap-3">
          <h3 className="text-[15px] font-black text-slate-800">{title}</h3>
          {action}
        </div>
        {note && <p className="text-[12px] text-slate-500">{note}</p>}
      </div>
      {rows.length === 0 ? (
        <p className="p-4 text-[13px] text-slate-400">この月の予約はありません</p>
      ) : (
        <>
        {/* ★ 2026-10-09 点検（レイアウト）: スマホはカード型（名前と売上を太く、棒は下に）。PC は今までの表 */}
        <div className="divide-y divide-slate-100 md:hidden">
          {rows.map((r) => (
            <div key={r.key} className="px-3 py-2">
              <div className="flex items-center gap-2 text-[13px]">
                <span className="font-bold text-slate-800">{r.label}</span>
                <span className="ml-auto text-slate-600">{r.count}本</span>
                <span className="font-bold">{yen(r.sales)}</span>
              </div>
              {r.noms && <p className="text-[11px] text-slate-600">本指名 {r.noms.hon}・ネット {r.noms.net}・フリー {r.noms.free}{r.noms.other > 0 ? `・その他 ${r.noms.other}` : ''}</p>}
              <p className="text-[11px] text-slate-500">ｷｬﾝｾﾙ {r.cancels}・報酬 {yen(r.pay)}</p>
              <div className="mt-1"><Bar value={useCount ? r.count : r.sales} max={useCount ? maxCount : max} color={color} /></div>
            </div>
          ))}
        </div>
        <div className="hidden overflow-x-auto md:block">
          <table className={`w-full text-[13px] ${hasNoms ? 'min-w-[760px]' : 'min-w-[560px]'}`}>
            <thead>
              <tr className="text-[11px] font-bold text-slate-400">
                <th className="px-3 py-1.5 text-left">　</th>
                <th className="px-2 text-right">本数</th>
                {hasNoms && <><th className="whitespace-nowrap px-2 text-right">本指名</th><th className="whitespace-nowrap px-2 text-right">ネット指名</th><th className="whitespace-nowrap px-2 text-right">フリー</th></>}
                {hasOther && <th className="whitespace-nowrap px-2 text-right">その他</th>}
                <th className="px-2 text-right">ｷｬﾝｾﾙ</th>
                <th className="px-2 text-right">売上</th>
                <th className="px-2 text-right">報酬</th>
                <th className={`px-3 ${hasNoms ? 'w-[18%]' : 'w-[28%]'}`} />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.key}>
                  <td className="whitespace-nowrap px-3 py-1.5 font-bold text-slate-800">{r.label}</td>
                  <td className={`px-2 text-right ${hasNoms ? 'font-bold' : ''}`}>{r.count}</td>
                  {hasNoms && <><td className="px-2 text-right">{r.noms?.hon ?? 0}</td><td className="px-2 text-right">{r.noms?.net ?? 0}</td><td className="px-2 text-right">{r.noms?.free ?? 0}</td></>}
                  {hasOther && <td className="px-2 text-right text-slate-500">{r.noms?.other ?? 0}</td>}
                  <td className="px-2 text-right text-slate-500">{r.cancels}</td>
                  <td className="px-2 text-right font-bold">{yen(r.sales)}</td>
                  <td className="px-2 text-right">{yen(r.pay)}</td>
                  <td className="px-3"><Bar value={useCount ? r.count : r.sales} max={useCount ? maxCount : max} color={color} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </section>
  );
}

// ★ 第2257便（アロマメイ様）: 女子別の「グラフ」。売上の棒を大きく並べ、女子を押すとその子の指名の割合を円で出す。
//   数字は表と同じ（r.sales・r.noms）。円は本数の割合で、キャンセルは数えない。
const NOM_SLICES = [
  { key: 'hon', label: '本指名', color: '#DB2777' },
  { key: 'net', label: 'ネット指名', color: '#3f51b5' },
  { key: 'free', label: 'フリー', color: '#F59E0B' },
  { key: 'other', label: 'その他', color: '#94A3B8' },
] as const;

function NomPie({ row }: { row: CrmStatRow }) {
  const items = NOM_SLICES.map((s) => ({ ...s, n: row.noms?.[s.key] ?? 0 }));
  const total = items.reduce((x, i) => x + i.n, 0);
  if (total === 0) return <p className="text-[13px] text-slate-400">この月は、キャンセル以外の予約がありません</p>;
  const shown = items.filter((i) => i.n > 0);
  const point = (ratio: number) => {
    const a = ratio * 2 * Math.PI - Math.PI / 2; // 真上から時計まわり
    return `${(50 + 48 * Math.cos(a)).toFixed(3)} ${(50 + 48 * Math.sin(a)).toFixed(3)}`;
  };
  const slices = shown.map((it, idx) => {
    const from = shown.slice(0, idx).reduce((x, i) => x + i.n, 0) / total;
    const to = from + it.n / total;
    return { ...it, d: `M50 50 L${point(from)} A48 48 0 ${to - from > 0.5 ? 1 : 0} 1 ${point(to)} Z` };
  });
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-3 md:gap-x-6">
      <svg viewBox="0 0 100 100" className="h-28 w-28 shrink-0 md:h-44 md:w-44" role="img" aria-label={`${row.label}の指名の割合`}>
        {/* 1種類だけのときは弧が描けない（始点と終点が同じ）ので、丸で塗る */}
        {slices.length === 1
          ? <circle cx="50" cy="50" r="48" fill={slices[0].color} />
          : slices.map((s) => <path key={s.key} d={s.d} fill={s.color} stroke="#fff" strokeWidth="0.8" strokeLinejoin="round" />)}
      </svg>
      <ul className="space-y-1.5 text-[13px]">
        {items.filter((i) => i.key !== 'other' || i.n > 0).map((i) => (
          <li key={i.key} className="flex items-center gap-1.5 md:gap-2">
            <span className="h-3 w-3 shrink-0" style={{ background: i.color }} />
            <span className="w-[5.5em] text-slate-700">{i.label}</span>
            <span className="w-[3.5em] text-right font-bold text-slate-800">{i.n}本</span>
            <span className="w-[3em] text-right text-slate-500">{Math.round((i.n / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TherapistStats({ rows, view, setView, openKey, setOpenKey }: {
  rows: CrmStatRow[]; view: 'table' | 'graph'; setView: (v: 'table' | 'graph') => void; openKey: string; setOpenKey: (k: string) => void;
}) {
  const otherNote = rows.some((r) => (r.noms?.other ?? 0) > 0) ? '「その他」は、受付で指名を選んでいない予約などです' : '';
  const action = (
    <div className="flex">
      {([['table', '表'], ['graph', 'グラフ']] as const).map(([v, label]) => (
        <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={`border px-3 py-1 text-[12px] font-bold ${view === v ? 'border-[#3f51b5] bg-[#3f51b5] text-white' : 'border-slate-300 bg-white text-slate-600'}`}>
          {label}
        </button>
      ))}
    </div>
  );
  if (view === 'table') return <Table title="女子別" rows={rows} color="#3f51b5" note={otherNote || undefined} action={action} />;

  const max = Math.max(0, ...rows.map((r) => r.sales));
  const maxCount = Math.max(0, ...rows.map((r) => r.count));
  const useCount = max === 0; // 料金を入れていない店は、表と同じく本数の棒にする
  return (
    <section className="border border-slate-200 bg-white">
      <div className="border-b border-slate-200 bg-slate-50 px-4 py-2">
        <div className="flex items-center gap-3">
          <h3 className="text-[15px] font-black text-slate-800">女子別</h3>
          {action}
        </div>
        <p className="mt-1 text-[12px] text-slate-500">棒は{useCount ? '本数' : '売上'}です。女子を押すと、指名の割合（本数）が円グラフで出ます。{otherNote}</p>
      </div>
      {rows.length === 0 ? (
        <p className="p-4 text-[13px] text-slate-400">この月の予約はありません</p>
      ) : (
        <div className="divide-y divide-slate-100">
          {rows.map((r) => {
            const open = openKey === r.key;
            const value = useCount ? r.count : r.sales;
            const top = useCount ? maxCount : max;
            return (
              <div key={r.key}>
                <button type="button" aria-expanded={open} onClick={() => setOpenKey(open ? '' : r.key)} className={`flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left text-[13px] md:flex-nowrap ${open ? 'bg-indigo-50' : 'hover:bg-slate-50'}`}>
                  <span className="min-w-0 flex-1 truncate font-bold text-slate-800 md:w-36 md:flex-none">{r.label}</span>
                  <span className="order-last h-5 w-full bg-slate-100 md:order-none md:w-auto md:flex-1">
                    <span className="block h-full bg-[#3f51b5]" style={{ width: `${value > 0 && top > 0 ? Math.max(1, (value / top) * 100) : 0}%` }} />
                  </span>
                  <span className="whitespace-nowrap text-right text-slate-600 md:w-12">{r.count}本</span>
                  <span className="whitespace-nowrap text-right font-bold text-slate-800 md:w-24">{yen(r.sales)}</span>
                  <span className="w-4 text-center text-[11px] text-slate-400" aria-hidden>{open ? '▲' : '▼'}</span>
                </button>
                {open && <div className="border-t border-slate-100 px-4 py-4"><NomPie row={r} /></div>}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ★ 第1230便（カッキーさん）: 休眠客（しばらく来ていないお客様）。月に依らず「今」から数える。押すと顧客台帳でその人を開く。
function DormantSection({ salonId, adminSalonQuery }: { salonId: number; adminSalonQuery: string }) {
  const crm = useCrmLinks();
  const [days, setDays] = useState(90);
  const [res, setRes] = useState<{ days: number; customers: CrmDormantCustomer[]; total: number } | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let alive = true;
    safeAction(listCrmDormantCustomers(salonId, days)).then((r) => {
      if (!alive) return;
      if (!r.ok) { setErr(r.error); return; }
      setErr('');
      setRes({ days, customers: r.customers, total: r.total });
    });
    return () => { alive = false; };
  }, [salonId, days]);
  const list = res && res.days === days ? res : null;
  const sep = adminSalonQuery ? `${adminSalonQuery}&` : '?';
  const ymd = (iso: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric' }).format(new Date(iso));
  return (
    <section>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-black text-slate-800">しばらく来ていないお客様</h2>
        <div className="flex">
          {[30, 60, 90, 180].map((d) => (
            <button key={d} type="button" onClick={() => setDays(d)} className={`px-2.5 py-1 text-[12px] font-bold ${days === d ? 'bg-[#7C3AED] text-white' : 'border border-slate-300 bg-white text-slate-600'}`}>
              {d}日以上
            </button>
          ))}
        </div>
        {list && <span className="text-[12px] text-slate-500">{list.total}人{list.total > list.customers.length ? `（上から${list.customers.length}人まで表示）` : ''}</span>}
      </div>
      <p className="mt-1 text-[11px] text-slate-400">利用が1回以上あり、最終利用から{days}日以上たっていて、これからの予約が無いお客様。長く来ていない順。名前を押すと顧客台帳で開きます。</p>
      {err && <p className="mt-1 text-[13px] font-bold text-rose-600">{err}</p>}
      {!list ? (
        <p className="mt-2 text-[13px] text-slate-400">探しています…</p>
      ) : list.customers.length === 0 ? (
        <p className="mt-2 text-[13px] text-slate-400">該当するお客様はいません。</p>
      ) : (
        <>
        <div className="mt-2 divide-y divide-slate-100 border border-slate-200 bg-white md:hidden">
          {list.customers.map((c) => (
            <div key={c.id} className="px-3 py-2">
              <div className="flex items-center gap-2 text-[13px]">
                <Link href={`${crm.href('/customers')}${sep}customer=${c.id}`} className="font-bold text-[#3f51b5] underline decoration-dotted underline-offset-2">{c.name || '(名前なし)'}</Link>
                <span className="ml-auto whitespace-nowrap font-bold text-slate-800">{c.daysAgo}日</span>
              </div>
              <p className="text-[11px] text-slate-500">{CRM_CATEGORY_LABEL[c.category]}・利用 {c.visits}回・最終 {ymd(c.lastVisitISO)}</p>
            </div>
          ))}
        </div>
        <div className="mt-2 hidden overflow-x-auto border border-slate-200 bg-white md:block">
          <table className="w-full min-w-[420px] text-[13px]">
            <thead className="bg-slate-50 text-[11px] text-slate-500">
              <tr><th className="px-3 py-1.5 text-left">お客様</th><th className="px-2 text-left">分類</th><th className="px-2 text-right">利用</th><th className="px-2 text-right">最終利用</th><th className="px-2 text-right">経過</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.customers.map((c) => (
                <tr key={c.id}>
                  <td className="px-3 py-1.5">
                    <Link href={`${crm.href('/customers')}${sep}customer=${c.id}`} className="font-bold text-[#3f51b5] underline decoration-dotted underline-offset-2">{c.name || '(名前なし)'}</Link>
                  </td>
                  <td className="px-2 text-[12px] text-slate-600">{CRM_CATEGORY_LABEL[c.category]}</td>
                  <td className="px-2 text-right">{c.visits}回</td>
                  <td className="whitespace-nowrap px-2 text-right text-slate-600">{ymd(c.lastVisitISO)}</td>
                  <td className="whitespace-nowrap px-2 text-right font-bold text-slate-800">{c.daysAgo}日</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </section>
  );
}

function StatsBody({ salonId, adminSalonQuery }: { salonId: number; adminSalonQuery: string }) {
  const [ym, setYm] = useState(() => thisMonthJST());
  const [st, setSt] = useState<CrmMonthStats | null>(null);
  const [err, setErr] = useState('');
  // ★ 第2257便: 月を変えても、女子別の「グラフ」と開いている女子をそのままにする（集計中は下が消えるので、ここで持つ）
  const [thView, setThView] = useState<'table' | 'graph'>('table');
  const [thOpen, setThOpen] = useState('');

  useEffect(() => {
    let alive = true;
    safeAction(getCrmMonthStats(salonId, ym)).then((r) => {
      if (!alive) return;
      if (!r.ok) { setErr(r.error); return; }
      setErr('');
      setSt(r.stats);
    });
    return () => { alive = false; };
  }, [salonId, ym]);

  const t = st?.total;
  const payAll = t ? t.pay + t.allowance : 0;

  return (
    <div className="mx-auto max-w-5xl space-y-4 px-3 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[20px] font-black text-slate-800">{ym.slice(0, 4)}年{Number(ym.slice(5, 7))}月のレポート</span>
        <div className="flex">
          <button type="button" onClick={() => setYm(shiftMonth(ym, -1))} className="bg-[#3f51b5] px-3 py-1.5 text-[13px] font-bold text-white">◀ 前月</button>
          <button type="button" onClick={() => setYm(thisMonthJST())} className="bg-pink-400 px-3 py-1.5 text-[13px] font-bold text-white">今月</button>
          <button type="button" onClick={() => setYm(shiftMonth(ym, 1))} className="bg-[#3f51b5] px-3 py-1.5 text-[13px] font-bold text-white">次月 ▶</button>
        </div>
      </div>
      {err && <p className="text-[13px] font-bold text-rose-600">{err}</p>}
      {!st || st.ym !== ym ? (
        <p className="p-6 text-center text-[14px] text-slate-400">{err ? '' : '集計しています…'}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-px bg-slate-200 sm:grid-cols-4">
            {[
              ['売上', yen(t!.sales)],
              ['女子報酬（手当込み）', yen(payAll)],
              ['売上 − 報酬', yen(t!.sales - payAll)],
              ['本数', `${t!.count}本`],
              ['キャンセル', `${t!.cancels}本${t!.badCancels ? `（悪質${t!.badCancels}）` : ''}`],
              ['お客様', `${st.customers.people}人`],
              ['新規のお客様', `${st.customers.newPeople}人`],
              ['リピートのお客様', `${st.customers.repeatPeople}人`],
            ].map(([k, v]) => (
              <div key={k} className="bg-white px-3 py-2">
                <p className="text-[11px] font-bold text-slate-400">{k}</p>
                <p className="text-[18px] font-black text-slate-800">{v}</p>
              </div>
            ))}
          </div>
          {(t!.unpriced > 0 || st.customers.noTel > 0) && (
            <p className="border-l-4 border-amber-500 bg-amber-50 px-3 py-2 text-[12px] leading-relaxed text-amber-800">
              {t!.unpriced > 0 && <>料金を入れていない予約が {t!.unpriced} 本あります（売上・報酬は0円で数えています）。<br /></>}
              {st.customers.noTel > 0 && <>電話番号の無い予約が {st.customers.noTel} 本あります（お客様の人数には入りません）。</>}
            </p>
          )}
          {/* ★ 入り口別は今は出さない（2026-09-19・カッキーさんの指示）。集計（st.bySource）はサーバーに残してある。
              戻すときはここに <Table title="入り口別" rows={st.bySource} color="#DB2777" /> を置くだけ。 */}
          <TherapistStats rows={st.byTherapist} view={thView} setView={setThView} openKey={thOpen} setOpenKey={setThOpen} />
          <Table title="日別" rows={st.byDay} color="#0891b2" note="締めていない日も入ります（日報タブは締めた日だけ）" />
          <Table title="時間帯別（開始の時刻）" rows={st.byHour} color="#059669" />
          <Table title="支払い別" rows={st.byPayment} color="#D97706" note="受付・変更の「支払い」で入れた方法で分けています。カードと現金に分けた予約は金額ごとに振り分け（報酬は最初の方法に）。支払いを入れていない予約は「未設定」" />
          <Table title="指名別" rows={st.byNomination} color="#DB2777" note="料金表の「指名」で選んだ項目で分けています（受付で指名を押していない予約は「指名なし」）" />
          <Table title="新規／リピート（本数）" rows={st.byNewRepeat} color="#7C3AED" note="その人の初めての1本＝新規、2本目から＝リピート（前の月までの利用も見ます）" />
        </>
      )}
      <DormantSection salonId={salonId} adminSalonQuery={adminSalonQuery} />
    </div>
  );
}
