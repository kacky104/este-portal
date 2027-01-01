'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { PREFECTURES, REGIONS } from '@/app/lib/prefectures';
import { XOnDutyStrip } from '@/app/x/XOnDutyStrip';
import { XTimeline } from '@/app/x/XTimeline';
import type { OnDutyTherapist } from '@/app/x/xOnDuty';
import type { XProfile } from '@/app/x/xProfile';
import type { XPost, FeedItem } from '@/app/x/xPosts';
import type { ShopShowcase } from '@/app/x/xShops';
import type { XBanner } from '@/app/x/xBanners';
import type { FollowUser } from '@/app/x/xFollows';
import { useMe } from '@/app/x/XMeProvider';
import { X_SAMPLE_PREF_SHORT } from './xPref';

// ★ 第2279便（2027-01-01・カッキーさん）: フクエックス全国版の見本の中身（都道府県の絞り込み＋出勤中の帯＋タイムライン）。
//   ★ 最初は「全国」＝全部の投稿。都道府県を選ぶと、その都道府県のお店・セラピストの投稿とお店だけにする。
//     ・運営の投稿は、どの都道府県を選んでも出す（全国共通のお知らせ）。
//     ・「フォロー中」は絞らない（自分でフォローした人の投稿なので）。
//   ★ 絞り込みは、届いている投稿をこの画面の中で分けるだけ（読み直しはしない）。
//   ★ 選べるのは公開中の都道府県（prefectures.ts の xOpen＝いまは福岡）だけ。ほかは灰色で押せない（全国版の見本と同じ）。
export function ZenkokuXHome({
  storyBar,
  onDuty,
  therapistTotal,
  prefLabels,
  me,
  loggedIn,
  recommended,
  shopShowcases,
  followingFeed,
  initialLikedIds,
  initialFolloweeIds,
  initialSavedIds,
  initialRepostedIds,
  initialRepostCounts,
  myFollowers,
  banners,
}: {
  storyBar: ReactNode;
  onDuty: OnDutyTherapist[];
  therapistTotal: number | null;
  prefLabels: Record<string, string>;
  me: XProfile | null;
  loggedIn: boolean;
  recommended: XPost[];
  shopShowcases: ShopShowcase[];
  followingFeed: FeedItem[];
  initialLikedIds: string[];
  initialFolloweeIds: string[];
  initialSavedIds: string[];
  initialRepostedIds: string[];
  initialRepostCounts: Record<string, number>;
  myFollowers: FollowUser[];
  banners: XBanner[];
}) {
  const [pref, setPref] = useState<string | null>(null); // 選んだ都道府県の呼び名（「福岡」）。null＝全国
  const [open, setOpen] = useState(false);
  const { affiliatedShop } = useMe(); // 自分（セラピスト）の所属先＝投稿した直後のカードに「◯◯所属」を出すため

  const posts = useMemo(
    () => (pref ? recommended.filter((p) => p.author.kind === 'official' || prefLabels[p.author.id] === pref) : recommended),
    [pref, recommended, prefLabels]
  );
  // お店は都道府県ごとにまとめる（「お店」タブの見出し用）。同じ都道府県の中の並びは今までどおり（30分ごとのシャッフル）。
  const shops = useMemo(() => {
    const order = new Map(PREFECTURES.map((p, i) => [p.short, i]));
    const rank = (s: ShopShowcase) => order.get(prefLabels[s.id] ?? '') ?? 999;
    const list = pref ? shopShowcases.filter((s) => prefLabels[s.id] === pref) : shopShowcases;
    return list.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).map((v) => v.s);
  }, [pref, shopShowcases, prefLabels]);
  // ★ 出勤の帯はフクエスの出勤表から。いまフクエスに載っているのは福岡のお店だけなので、福岡以外を選んだら空（いまは選べない）。
  const duty = !pref || pref === X_SAMPLE_PREF_SHORT ? onDuty : [];

  const choose = (v: string | null) => {
    setPref(v);
    setOpen(false);
  };

  return (
    <div>
      {/* 都道府県の絞り込み（いちばん上・両端いっぱい） */}
      <div className="x-card -mx-4 bg-[color:var(--x-surface)] border-b border-[color:var(--x-border)]">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left"
        >
          <span className="flex items-center gap-1.5 text-sm font-black text-[color:var(--x-text-primary)]">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
              <circle cx="12" cy="10" r="3" />
            </svg>
            {pref ?? '全国'}
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`transition-transform ${open ? 'rotate-180' : ''}`}>
              <path d="m6 9 6 6 6-6" />
            </svg>
          </span>
          <span className="text-[11px] font-bold text-[color:var(--x-text-muted)]">都道府県でしぼる</span>
        </button>
        {open && (
          <div className="px-4 pb-3">
            <PrefChip label="全国" on={pref === null} onClick={() => choose(null)} wide />
            {REGIONS.map((r) => (
              <div key={r.key} className="mt-2.5">
                <p className="mb-1 text-[11px] font-bold text-[color:var(--x-text-secondary)]">{r.label}</p>
                <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                  {PREFECTURES.filter((p) => p.region === r.key).map((p) =>
                    p.xOpen ? (
                      <PrefChip key={p.slug} label={p.short} on={pref === p.short} onClick={() => choose(p.short)} />
                    ) : (
                      <span key={p.slug} className="flex h-9 items-center justify-center rounded-lg bg-[color:var(--x-inset)] text-[12px] text-[color:var(--x-text-muted)] opacity-60 whitespace-nowrap">
                        {p.short}
                      </span>
                    )
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {storyBar}

      <XOnDutyStrip items={duty} total={therapistTotal} title={`${pref ?? '全国'}の出勤中セラピスト`} />

      <XTimeline
        me={me}
        loggedIn={loggedIn}
        recommended={posts}
        shopShowcases={shops}
        followingFeed={followingFeed}
        initialLikedIds={initialLikedIds}
        initialFolloweeIds={initialFolloweeIds}
        initialSavedIds={initialSavedIds}
        initialRepostedIds={initialRepostedIds}
        initialRepostCounts={initialRepostCounts}
        myFollowers={myFollowers}
        myAffiliatedShop={affiliatedShop}
        banners={banners}
        initialTab="new"
        prefLabels={prefLabels}
      />
    </div>
  );
}

function PrefChip({ label, on, onClick, wide }: { label: string; on: boolean; onClick: () => void; wide?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`flex h-9 items-center justify-center rounded-lg border text-[12px] font-bold whitespace-nowrap transition ${wide ? 'w-full' : ''} ${
        on
          ? 'border-transparent bg-indigo-500 text-white'
          : 'border-[color:var(--x-border-strong)] bg-[color:var(--x-surface-hover)] text-[color:var(--x-text-primary)] hover:border-indigo-400'
      }`}
    >
      {label}
    </button>
  );
}
