'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CardLink } from '@/components/CardLink';
import { StorageImage } from '@/components/StorageImage';
import { useSearchParams } from 'next/navigation';
import { createClient } from '@/app/lib/supabase/client';
import { ExpandableText } from './ExpandableText';
import { fetchDiaryPage, fetchDiaryWindow, DIARY_MORE, type DiaryEntry } from './feedShared';
import { DiaryDate } from '@/components/DiaryDate';
import { DiaryNewBadge } from '@/components/DiaryNewBadge';
import { DiaryGoodButton, getVoterKey, type GoodState } from './DiaryGood';

// 写メ日記フィード（縦に連続表示）。
// 既定（therapist フィード）はサーバーで取得済みの initialList を SSR 表示（ISR キャッシュ対象）。
// ?from=salon のときだけクライアントでサロン全体フィードに差し替える（searchParams 依存をクライアントへ隔離）。
// 表示マークアップは従来のサーバー版と同一。
// ★ 第2207便（2026-12-30）: 開いた日記の前後だけを出し、「さらに見る」で DIARY_MORE 件ずつ足す。
//   これまでは全件（店なら最大1,000件・画像約2,000枚）を一度に並べていた。画像は開いた日記より下を lazy にする。
export function DiaryFeed({
  initialList,
  initialHasNewer,
  initialHasOlder,
  currentId,
  currentIso,
  salonId,
  therapistId,
}: {
  initialList: DiaryEntry[];
  initialHasNewer: boolean;
  initialHasOlder: boolean;
  currentId: string;
  currentIso: string;
  salonId: string;
  therapistId: string;
}) {
  const fromSalon = useSearchParams().get('from') === 'salon';
  const [list, setList] = useState<DiaryEntry[]>(initialList);
  const [hasNewer, setHasNewer] = useState(initialHasNewer);
  const [hasOlder, setHasOlder] = useState(initialHasOlder);
  const [loading, setLoading] = useState<null | 'newer' | 'older'>(null);
  const [loadError, setLoadError] = useState<null | 'newer' | 'older'>(null);
  // 並びを丸ごと入れ替えた回数（＝開いた日記までスクロールし直す合図。「さらに見る」では増やさない）
  const [baseKey, setBaseKey] = useState(0);
  // いま出している並びが店全体か（「さらに見る」の読み先。差し替えに失敗したらセラピスト別のまま）
  const [salonScope, setSalonScope] = useState(false);

  // from=salon のときのみサロン全体フィードへ差し替える（既定は初期stateのサーバー取得分をそのまま使用）。
  useEffect(() => {
    if (!fromSalon) return;
    let cancelled = false;
    (async () => {
      try {
        const w = await fetchDiaryWindow(createClient(), { fromSalon: true, salonId, therapistId }, currentId, currentIso);
        if (cancelled || w.list.length === 0) return;
        setList(w.list); setHasNewer(w.hasNewer); setHasOlder(w.hasOlder);
        setSalonScope(true); setLoadError(null);
        setBaseKey((k) => k + 1);
      } catch { /* 読めないときはセラピスト別の並びのまま */ }
    })();
    return () => { cancelled = true; };
  }, [fromSalon, salonId, therapistId, currentId, currentIso]);

  // 上に足したとき、見ていた位置がずれないようにする（足す前のいちばん上の日記の位置を覚えておく）
  const keepRef = useRef<{ id: string; top: number } | null>(null);
  useLayoutEffect(() => {
    const k = keepRef.current;
    if (!k) return;
    keepRef.current = null;
    const el = document.getElementById(`diary-${k.id}`);
    if (!el) return;
    const diff = el.getBoundingClientRect().top - k.top;
    if (Math.abs(diff) > 1) window.scrollBy(0, diff);
  }, [list]);

  const loadMore = useCallback(async (dir: 'newer' | 'older') => {
    if (loading || list.length === 0) return;
    const edge = dir === 'newer' ? list[0] : list[list.length - 1];
    setLoading(dir); setLoadError(null);
    try {
      const r = await fetchDiaryPage(
        createClient(), { fromSalon: salonScope, salonId, therapistId },
        dir, edge.createdAt, new Set(list.map((d) => d.id)), DIARY_MORE,
      );
      if (dir === 'newer') {
        const el = document.getElementById(`diary-${edge.id}`);
        if (el && r.list.length > 0) keepRef.current = { id: edge.id, top: el.getBoundingClientRect().top };
        setList((cur) => { const have = new Set(cur.map((d) => d.id)); return [...r.list.filter((d) => !have.has(d.id)), ...cur]; });
        setHasNewer(r.hasMore);
      } else {
        setList((cur) => { const have = new Set(cur.map((d) => d.id)); return [...cur, ...r.list.filter((d) => !have.has(d.id))]; });
        setHasOlder(r.hasMore);
      }
    } catch {
      setLoadError(dir);
    } finally {
      setLoading(null);
    }
  }, [loading, list, salonScope, salonId, therapistId]);

  // ★ 第1591便: グッドの数と「自分が押したか」をまとめて取る。
  //   RPC が無い・失敗したときは goods=null のまま＝ボタン自体を出さない（SQL 適用前に push しても壊れない）。
  const supabase = useMemo(() => createClient(), []);
  const [goods, setGoods] = useState<Record<string, GoodState> | null>(null);
  useEffect(() => {
    let cancelled = false;
    const voter = getVoterKey();
    if (!voter || list.length === 0) return;
    (async () => {
      const { data, error } = await supabase.rpc('get_diary_goods', { p_diary_ids: list.map((d) => d.id), p_voter_key: voter });
      if (cancelled || error) return;
      const map: Record<string, GoodState> = {};
      for (const r of (data ?? []) as { diary_id: string; good_count: number; mine: boolean }[]) {
        map[String(r.diary_id)] = { count: Number(r.good_count) || 0, mine: !!r.mine };
      }
      setGoods(map);
    })();
    return () => { cancelled = true; };
  }, [list, supabase]);

  // 現在の日記まで自動スクロール（リスト確定後）。
  useEffect(() => {
    const el = document.getElementById(`diary-${currentId}`);
    if (el) el.scrollIntoView({ block: 'center' });
    // ★ 第2207便: 「さらに見る」で足しただけのときは動かさない（並びを入れ替えたときだけ）
  }, [baseKey, currentId]);

  const curIdx = list.findIndex((d) => d.id === String(currentId));
  const moreBtn = (dir: 'newer' | 'older', label: string) => (
    <div className="text-center">
      <button
        type="button"
        onClick={() => loadMore(dir)}
        disabled={loading !== null}
        className="w-full py-3 bg-white border border-pink-300 text-pink-600 text-sm font-bold shadow-sm hover:bg-pink-50 disabled:opacity-60"
      >
        {loading === dir ? '読み込み中…' : label}
      </button>
      {loadError === dir && <p className="mt-2 text-xs text-red-600">読み込めませんでした。もう一度押してください。</p>}
    </div>
  );

  return (
    <div className="space-y-6">
      {hasNewer && moreBtn('newer', '↑ 新しい日記をもっと見る')}
      {list.map((d, i) => {
        const isCurrent = d.id === String(currentId);
        // 開いた日記より下は、近づいたときだけ画像を読む（上はスクロール位置がずれないよう先に読む）
        const lazy = curIdx >= 0 && i > curIdx;
        return (
          <article
            key={d.id}
            id={`diary-${d.id}`}
            className={`scroll-mt-20 bg-white shadow-sm overflow-hidden border ${
              isCurrent ? 'border-pink-400 ring-2 ring-pink-300' : 'border-slate-200'
            }`}
          >
            {/* セラピストアイコン + 名前（左） + 投稿日時 */}
            <div className="px-5 sm:px-6 pt-2 pb-1">
              <div className="flex items-center gap-2 min-w-0 leading-none">
                <CardLink href={`/therapist/${d.therapistId}`} className="w-14 h-14 rounded-full overflow-hidden border-2 border-pink-100 shadow-sm flex-shrink-0 bg-gradient-to-br from-pink-300 to-rose-400 flex items-center justify-center">
                  {d.therapistImage ? (
                    // ★ 第2214便: 表示の大きさ（56px）に合わせた画像にする
                    <StorageImage src={d.therapistImage} alt={d.therapistName} width={56} height={56} sizes="56px" loading={lazy ? 'lazy' : 'eager'} className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-white text-xl font-bold">{(d.therapistName || '?').charAt(0)}</span>
                  )}
                </CardLink>
                <CardLink href={`/therapist/${d.therapistId}`} className="text-sm font-bold text-pink-600 hover:underline truncate min-w-0">
                  {d.therapistName || 'セラピスト'}
                </CardLink>
                <p className="flex-shrink-0" style={{ fontSize: '13px', color: '#999' }}>📅 <DiaryDate iso={d.createdAt} /><DiaryNewBadge iso={d.createdAt} /></p>
              </div>
            </div>

            <div className="px-5 sm:px-6 pb-5 sm:pb-6 space-y-4">
              {/* 画像 */}
              {/* ★ 第1402便（2026-10-11・カッキーさん）: 写真の無い日記は、プロフィール写真を出す（駅ちかと同じ見せ方）。
                  一覧（第1401便）でプロフィール写真を出すようにしたので、開いた先でも同じ写真が出るようにそろえる。
                  縦長の写真の頭が切れないよう上寄せ。プロフィール写真も無い方は、今までどおり文字だけ。 */}
              {(d.image || d.therapistImage) && (
                <div className="-mx-5 sm:-mx-6">
                  {/* ★ 第2214便: 画面の幅に合わせた軽い画像にする（PC は最大 672px・スマホは画面幅）。
                      width/height は読み込み前の場所取り（3:4）で、読み込んだあとは写真の縦横比になる（h-auto）。 */}
                  <StorageImage src={(d.image || d.therapistImage) as string} alt={d.title ?? d.therapistName} width={672} height={896} sizes="(min-width: 672px) 672px, 100vw" loading={lazy ? 'lazy' : 'eager'} className={`block w-full h-auto max-h-[70vh] object-cover${d.image ? '' : ' object-top'}`} />
                </div>
              )}

              {/* 題名＋グッド（★ 第1592便: グッドは題名の行の右端に大きく／★ 第1593便: 題名は1行・はみ出た分は「…」） */}
              {(d.title || goods) && (
                <div className="flex items-center justify-between gap-3">
                  {d.title ? (
                  <h2
                    className="text-xl sm:text-2xl font-bold w-fit min-w-0 truncate"
                    style={{
                      background: 'linear-gradient(to right, #ec4899, #f97316)',
                      WebkitBackgroundClip: 'text',
                      backgroundClip: 'text',
                      WebkitTextFillColor: 'transparent',
                      color: 'transparent',
                    }}
                  >
                    {d.title}
                  </h2>
                  ) : <span className="block h-8" />}
                  {/* ★ 第1594便: 高さ0の箱の中で題名の真ん中にそろえる＝ボタンで題名の行の縦幅が広がらない */}
                  {goods && (
                    <div className="flex-shrink-0 -mr-1 h-0 flex items-center">
                      <DiaryGoodButton
                        supabase={supabase}
                        diaryId={d.id}
                        size={30}
                        state={goods[d.id] ?? { count: 0, mine: false }}
                        onChange={(next) => setGoods((g) => ({ ...(g ?? {}), [d.id]: next }))}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* 本文（5行超は「続きを見る」で展開） */}
              {d.content && <ExpandableText text={d.content} />}

            </div>
          </article>
        );
      })}
      {hasOlder && moreBtn('older', '前の日記をもっと見る')}
    </div>
  );
}
