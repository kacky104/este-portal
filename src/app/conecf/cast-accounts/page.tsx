'use client';

import { useCallback, useMemo, useState } from 'react';
import { ConecfShell } from '../ConecfShell';
import { useConecfHref } from '../ConecfBase';
import { useLoadOnMount } from '../conecfClientUtil';
import { useToast } from '@/app/components/useToast';
import { getSalonCastAccounts, sendXOpenRequests } from '@/app/actions/castInvite';
import { canSendXOpenRequest, X_OPEN_REQUEST_RESEND_DAYS, type XOpenRequestState } from '@/lib/xOpenRequest';
import { CastLinkField } from '../girls/[id]/CastLinkField';
import { FUKUES_ORIGIN } from '@/lib/crmHost';

// ★ 第2081便（2026-12-03・カッキーさん／コネクト様）: セラピストページ登録状況。
// ★ 駅ちかの「女の子マイページ」一覧のように、誰が登録していて誰がしていないかを写真で並べる。
// ★ 第2283便（2027-01-01・カッキーさん／アロマメイ様）: フクエックスの ID（@…）を写真の下と小窓に出す。「未開設の子だけ見る」の絞り込みも。
//   フクエックスは本人がセラピストページから開設するもの（お店・運営は作れない）なので、ここは見るだけ。
// ★ 写真を押すと小窓で ログインID・パスワード（伏せ字）・セラピストページを見る・登録URL（QR）を出す（中身は CastLinkField＝セラピスト編集と同じ）。

type Row = { id: string; name: string; imageUrl: string | null; isActive: boolean; status: 'linked' | 'invited' | 'none'; loginId: string | null; isIdAccount: boolean; xHandle: string | null; xReq: XOpenRequestState | null };
type Filter = 'all' | 'none' | 'linked';

// ★ 第2284便: 「フクエックス開設のお願い」の日付（日本時間の 月/日）
const mdJst = (iso: string | null | undefined) => {
  const d = iso ? new Date(iso) : null;
  return d && Number.isFinite(d.getTime()) ? d.toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric' }) : '';
};
const DAY_MS = 24 * 60 * 60 * 1000;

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
  // ★ 第2284便: 開設のお願い。nowMs は開いたときの時刻（送り直せるかの判定用・描くたびに時計を読まない）
  const [nowMs] = useState(() => Date.now());
  const [sending, setSending] = useState(false);
  const [bulkAsk, setBulkAsk] = useState(false);
  const [xNoneOnly, setXNoneOnly] = useState(false); // フクエックス未開設だけ（セラピストページ登録済みで、フクエックスがまだの子）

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
      && (!xNoneOnly || (r.status === 'linked' && !r.xHandle))
      && (!k || r.name.toLowerCase().includes(k) || (r.loginId ?? '').toLowerCase().includes(k) || (r.xHandle ?? '').toLowerCase().includes(k)));
  }, [rows, filter, q, xNoneOnly]);

  // お願いを送る（1人でも、まとめてでも同じ処理）。送れたら一覧を読み直す。
  const sendRequests = async (ids: string[]) => {
    if (sending || ids.length === 0) return;
    setSending(true);
    let r: Awaited<ReturnType<typeof sendXOpenRequests>>;
    try {
      r = await sendXOpenRequests({ salonId, therapistIds: ids });
    } catch {
      setSending(false);
      onToast('通信できませんでした。もう一度押してください。');
      return;
    }
    setSending(false);
    setBulkAsk(false);
    if (!r.ok) { onToast(r.error); return; }
    const skipped = r.recent + r.opened + r.notLinked;
    onToast(r.sent > 0
      ? `${r.sent}名に開設のお願いを送りました${skipped > 0 ? `（${skipped}名は送っていません）` : ''}`
      : '送れる子がいませんでした（開設済み・最近お願いした子には送りません）');
    if (r.sent > 0) {
      const at = new Date().toISOString();
      setOpen((o) => (o && ids.includes(o.id) && !o.xHandle && o.status === 'linked' ? { ...o, xReq: { status: 'pending', requestedAt: at, respondedAt: null } } : o));
    }
    void load();
  };

  if (error) return <p className="text-[14px] text-rose-600">{error}</p>;
  if (!rows) return <p className="text-[14px] text-slate-400">読み込み中…</p>;

  const linked = rows.filter((r) => r.status === 'linked').length;
  const pct = rows.length ? Math.round((linked / rows.length) * 100) : 0;
  const xOpened = rows.filter((r) => !!r.xHandle).length;
  const xNone = linked - xOpened; // セラピストページ登録済みで、フクエックスがまだの子
  // まとめて送れる子＝登録済み・未開設・（お願いが無い／前のお願いから日数がたった）
  const bulkIds = rows.filter((r) => r.status === 'linked' && !r.xHandle && canSendXOpenRequest(r.xReq, nowMs)).map((r) => r.id);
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
        {/* ★ 第2283便: フクエックスの開設状況（セラピストページ登録済みの子のうち何名か） */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-slate-100 pt-3">
          <p className="text-[13px] font-bold text-slate-600">フクエックス開設済み
            <span className="ml-2 font-normal text-slate-500"><b className="text-[18px] text-violet-700">{xOpened}</b> / {linked}名</span>
          </p>
          <button type="button" onClick={() => setXNoneOnly((v) => !v)} aria-pressed={xNoneOnly}
            className={`h-9 border px-3 text-[12.5px] font-bold ${xNoneOnly ? 'border-violet-600 bg-violet-600 text-white' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'}`}>
            未開設の子だけ見る<span className={`ml-1 text-[11.5px] ${xNoneOnly ? 'text-violet-100' : 'text-slate-400'}`}>{xNone}</span>
          </button>
        </div>
        {/* ★ 第2284便: 未開設の子へ、まとめて「開設のお願い」を送る（押すと確かめが出る） */}
        {xNone > 0 && (
          <div className="mt-2 border border-violet-100 bg-violet-50/60 px-3 py-2.5">
            {bulkAsk ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-0 flex-1 text-[13px] font-bold text-violet-900">{bulkIds.length}名に「開設のお願い」を送ります。よろしいですか？</p>
                <button type="button" disabled={sending} onClick={() => void sendRequests(bulkIds)}
                  className="h-9 border border-violet-600 bg-violet-600 px-4 text-[12.5px] font-bold text-white disabled:opacity-60">{sending ? '送信中…' : '送る'}</button>
                <button type="button" disabled={sending} onClick={() => setBulkAsk(false)}
                  className="h-9 border border-slate-300 bg-white px-3 text-[12.5px] font-bold text-slate-600">やめる</button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <p className="min-w-0 flex-1 text-[12px] leading-relaxed text-slate-500">
                  まだの子のセラピストページに「お店から開設のお願いが届いています」と出ます。開設するかどうかは、ご本人が選べます。
                </p>
                <button type="button" disabled={bulkIds.length === 0} onClick={() => setBulkAsk(true)}
                  className="h-9 border border-violet-600 bg-white px-3 text-[12.5px] font-bold text-violet-700 hover:bg-violet-50 disabled:border-slate-200 disabled:text-slate-400">
                  未開設の子にまとめてお願いを送る<span className="ml-1 text-[11.5px]">{bulkIds.length}</span>
                </button>
              </div>
            )}
          </div>
        )}
        <p className="mt-2 text-[12px] leading-relaxed text-slate-400">写真を押すと、ログインID・セラピストページ・登録用のQRコード・フクエックスの ID が出ます。</p>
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
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="名前・メールで探す"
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
                {r.status === 'linked' && r.isIdAccount ? `ID：${r.loginId}` : r.isActive ? ' ' : '非公開'}
              </p>
              {/* ★ 第2283便: フクエックスの ID。登録済みでまだの子は「フクエックス未開設」、セラピストページが未登録の子は空き */}
              <p className={`truncate text-center text-[11px] ${r.xHandle ? 'font-bold text-violet-700' : r.status === 'linked' && r.xReq ? (r.xReq.status === 'pending' ? 'font-bold text-violet-500' : 'font-bold text-amber-600') : 'text-slate-400'}`}>
                {r.xHandle ? `@${r.xHandle}`
                  : r.status !== 'linked' ? ' '
                  : r.xReq?.status === 'pending' ? 'フクエックス お願い中'
                  : r.xReq?.status === 'declined' ? 'フクエックス 見送り'
                  : 'フクエックス未開設'}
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
                note={false} />
              {/* ★ 第2283便: フクエックスの行（上の表と同じ見た目）。ID は一覧を読んだときのもの */}
              <div className="mt-3 flex border border-slate-200 bg-white">
                <div className="w-[7.5rem] flex-none bg-violet-50 px-3 py-2.5 text-[12.5px] font-bold text-violet-800 sm:w-36">フクエックス</div>
                <div className="min-w-0 flex-1 px-3 py-2.5 text-[14px] text-slate-800">
                  {open.xHandle ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <b className="break-all font-mono">@{open.xHandle}</b>
                      <a href={`${FUKUES_ORIGIN}/x/u/${encodeURIComponent(open.xHandle)}`} target="_blank" rel="noopener noreferrer"
                        className="ml-auto inline-flex h-9 items-center border border-slate-300 bg-white px-3 text-[12.5px] font-bold text-slate-700 hover:bg-slate-50">ページを見る</a>
                    </div>
                  ) : open.status === 'linked' ? (
                    <>
                      {/* ★ 第2284便: 開設のお願い（お願い中／見送り／まだ）と、送るボタン */}
                      <div className="flex flex-wrap items-center gap-2">
                        {open.xReq?.status === 'pending' ? (
                          <span className="font-bold text-violet-600">お願い中<span className="ml-1 text-[12.5px] font-normal text-slate-400">（{mdJst(open.xReq.requestedAt)} に送りました）</span></span>
                        ) : open.xReq?.status === 'declined' ? (
                          <span className="font-bold text-amber-600">見送り<span className="ml-1 text-[12.5px] font-normal text-slate-400">（{mdJst(open.xReq.respondedAt ?? open.xReq.requestedAt)}・ご本人が「今はしない」を選びました）</span></span>
                        ) : (
                          <span className="font-bold text-slate-500">未開設</span>
                        )}
                        {canSendXOpenRequest(open.xReq, nowMs) && (
                          <button type="button" disabled={sending} onClick={() => void sendRequests([open.id])}
                            className="ml-auto inline-flex h-9 items-center border border-violet-600 bg-violet-600 px-3 text-[12.5px] font-bold text-white disabled:opacity-60">
                            {sending ? '送信中…' : open.xReq ? 'もう一度お願いを送る' : '開設のお願いを送る'}
                          </button>
                        )}
                      </div>
                      <p className="mt-1 text-[12px] leading-relaxed text-slate-400">
                        {open.xReq && !canSendXOpenRequest(open.xReq, nowMs)
                          ? `次に送れるのは ${mdJst(new Date(Date.parse(open.xReq.requestedAt) + X_OPEN_REQUEST_RESEND_DAYS * DAY_MS).toISOString())} からです（${X_OPEN_REQUEST_RESEND_DAYS}日あけます）。`
                          : 'お願いを送ると、ご本人のセラピストページに案内が出ます。「開設する」を押すと開設されます（開設はご本人の自由です）。'}
                      </p>
                    </>
                  ) : (
                    <>
                      <span className="text-slate-400">-----</span>
                      <p className="mt-1 text-[12px] leading-relaxed text-slate-400">フクエックスは、セラピストページに登録したあとで開設できます。</p>
                    </>
                  )}
                </div>
              </div>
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
