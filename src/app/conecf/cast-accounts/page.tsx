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
  const FB = (k: Filter, label: string) => (
    <button type="button" onClick={() => setFilter(k)}
      className={`h-9 px-4 text-[13px] font-bold border ${filter === k ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}>
      {label}
    </button>
  );

  return (
    <div className="space-y-4">
      <p className="text-[13.5px] text-slate-500">
        セラピストページを登録しているかの一覧です。写真を押すと、ログインID・セラピストページへの入口・登録用のQRコードが出ます。
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <span className="h-9 inline-flex items-center px-3 bg-indigo-50 text-[13px] font-bold text-indigo-800">
          登録済み <b className="mx-1 text-[16px]">{linked}</b> / {rows.length}名
        </span>
        {FB('all', 'すべて')}
        {FB('none', '未登録のみ')}
        {FB('linked', '登録済みのみ')}
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="名前・IDで探す"
          className="ml-auto h-9 w-full sm:w-56 border border-slate-300 bg-white px-3 text-[14px] focus:outline-none focus:ring-2 focus:ring-indigo-200" />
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
