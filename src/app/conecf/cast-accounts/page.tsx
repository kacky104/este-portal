'use client';

import { useCallback, useMemo, useState } from 'react';
import { ConecfShell } from '../ConecfShell';
import { useConecfHref } from '../ConecfBase';
import { useLoadOnMount } from '../conecfClientUtil';
import { useToast } from '@/app/components/useToast';
import { getSalonCastAccounts } from '@/app/actions/castInvite';
import { CastLinkField } from '../girls/[id]/CastLinkField';

// ★ 第2081便（2026-12-03・カッキーさん／コネクト様）: セラピストページ登録状況。
// ★ 駅ちかの「女の子マイページ」一覧のように、誰が登録していて誰がしていないかを写真で並べる。
// ★ 写真を押すと小窓で ログインID・パスワード（伏せ字）・セラピストページを見る・登録URL（QR）を出す（中身は CastLinkField＝セラピスト編集と同じ）。

type Row = { id: string; name: string; imageUrl: string | null; isActive: boolean; status: 'linked' | 'invited' | 'none'; loginId: string | null; isIdAccount: boolean };
type Filter = 'all' | 'none' | 'linked';

const BADGE: Record<Row['status'], { label: string; cls: string }> = {
  linked: { label: '登録済み', cls: 'bg-emerald-600 text-white' },
  invited: { label: '招待中', cls: 'bg-amber-500 text-white' },
  none: { label: '未登録', cls: 'bg-slate-400 text-white' },
};

function Body({ salonId, onToast }: { salonId: number; onToast: (m: string) => void }) {
  const href = useConecfHref();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Row | null>(null);

  const load = useCallback(async () => {
    const r = await getSalonCastAccounts({ salonId });
    if (!r.ok) { setError(r.error); return; }
    setError('');
    // ★ 公開中の方を先に、その中は登録済み → 招待中 → 未登録、名前の順
    const order = { linked: 0, invited: 1, none: 2 } as const;
    setRows([...r.rows].sort((a, b) =>
      Number(b.isActive) - Number(a.isActive) || order[a.status] - order[b.status] || a.name.localeCompare(b.name, 'ja')));
  }, [salonId]);
  useLoadOnMount(load);

  const shown = useMemo(() => {
    const k = q.trim().toLowerCase();
    return (rows ?? []).filter((r) =>
      (filter === 'all' || (filter === 'linked' ? r.status === 'linked' : r.status !== 'linked'))
      && (!k || r.name.toLowerCase().includes(k) || (r.loginId ?? '').toLowerCase().includes(k)));
  }, [rows, filter, q]);

  if (error) return <p className="text-[14px] text-rose-600">{error}</p>;
  if (!rows) return <p className="text-[14px] text-slate-400">読み込み中…</p>;

  const linked = rows.filter((r) => r.status === 'linked').length;
  const pct = rows.length ? Math.round((linked / rows.length) * 100) : 0;
  // ★ 第2084便（カッキーさん）: SP で上が散らかっていた → 説明は1行・数は帯・切り替えは3つ並びのつまみ・検索は1行
  const TABS: Array<[Filter, string, number]> = [
    ['all', 'すべて', rows.length],
    ['none', '未登録', rows.length - linked],
    ['linked', '登録済み', linked],
  ];

  return (
    <div className="space-y-3">
      <div className="border border-slate-200 bg-white px-4 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-[13px] font-bold text-slate-600">登録済み</p>
          <p className="text-[13px] text-slate-500"><b className="text-[22px] text-indigo-700">{linked}</b> / {rows.length}名（{pct}%）</p>
        </div>
        <div className="mt-2 h-1.5 w-full bg-slate-100">
          <div className="h-full bg-indigo-600" style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-slate-400">写真を押すと、ログインID・セラピストページ・登録用のQRコードが出ます。</p>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="grid grid-cols-3 border border-slate-300 bg-white sm:w-[22rem]">
          {TABS.map(([k, label, n]) => (
            <button key={k} type="button" onClick={() => setFilter(k)}
              className={`h-10 text-[13px] font-bold border-l first:border-l-0 border-slate-300 ${filter === k ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>
              {label}<span className={`ml-1 text-[11.5px] ${filter === k ? 'text-indigo-100' : 'text-slate-400'}`}>{n}</span>
            </button>
          ))}
        </div>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="名前・IDで探す"
          className="h-10 w-full border border-slate-300 bg-white px-3 text-[14px] focus:outline-none focus:ring-2 focus:ring-indigo-200 sm:ml-auto sm:w-60" />
      </div>

      {shown.length === 0 ? (
        <p className="py-10 text-center text-[14px] text-slate-400">当てはまるセラピストはいません</p>
      ) : (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 xl:grid-cols-10">
          {shown.map((r) => (
            <button key={r.id} type="button" onClick={() => setOpen(r)}
              className={`group border border-slate-200 bg-white p-1.5 text-left hover:border-indigo-400 hover:shadow ${r.isActive ? '' : 'opacity-60'}`}>
              <p className="truncate text-center text-[13px] font-bold text-slate-800">{r.name || '（名前なし）'}</p>
              <div className="mt-1 aspect-square w-full overflow-hidden bg-slate-100">
                {r.imageUrl
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={r.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                  : <div className="flex h-full items-center justify-center text-[12px] text-slate-400">写真なし</div>}
              </div>
              <p className="mt-1 truncate text-center text-[11px] text-slate-500">
                {r.status === 'linked' ? (r.isIdAccount ? `ID：${r.loginId}` : 'メールで登録') : r.isActive ? ' ' : '非公開'}
              </p>
              <p className={`mt-1 py-1 text-center text-[12.5px] font-bold ${BADGE[r.status].cls}`}>{BADGE[r.status].label}</p>
            </button>
          ))}
        </div>
      )}

      {open && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 px-3 py-10" onClick={() => { setOpen(null); void load(); }}>
          <div className="w-full max-w-xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3 border-b border-slate-200 px-4 py-3">
              {open.imageUrl
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={open.imageUrl} alt="" className="h-12 w-12 flex-none object-cover" />
                : <div className="h-12 w-12 flex-none bg-slate-100" />}
              <p className="min-w-0 flex-1 truncate text-[16px] font-bold text-slate-800">{open.name}</p>
              <a href={href(`/girls/${open.id}`)} className="text-[12.5px] font-bold text-indigo-600 hover:underline">編集画面へ</a>
              <button type="button" onClick={() => { setOpen(null); void load(); }} aria-label="閉じる"
                className="h-9 w-9 flex-none text-[20px] text-slate-400 hover:text-slate-700">×</button>
            </div>
            <div className="p-4">
              <CastLinkField therapistId={Number(open.id)} salonId={salonId} onToast={onToast} therapistName={open.name}
                viewHref={href(`/cast-view/${open.id}`)}
                note={<p className="text-[12px] text-slate-400">「ページを見る」で、このセラピストさんのセラピストページを見られます（見るだけ）。</p>} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ConecfCastAccountsPage() {
  const { toast, showToast } = useToast();
  return (
    <ConecfShell current="castAccounts" title="セラピストページ登録状況" toast={toast} wide>
      {(a) => (a.salonId ? <Body salonId={a.salonId} onToast={showToast} /> : <p className="text-[14px] text-slate-400">店舗を選んでください</p>)}
    </ConecfShell>
  );
}
