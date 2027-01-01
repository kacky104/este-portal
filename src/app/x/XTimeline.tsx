'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type { XProfile } from './xProfile';
import type { XPost, FeedItem } from './xPosts';
import type { ShopShowcase } from './xShops';
import { XComposeFab } from './XComposeFab';
import { XPostCard } from './XPostCard';
import { XBannerSlider } from './XBannerSlider';
import type { XBanner } from './xBanners';
import { XAuthGateModal } from './XAuthGateModal';
import { reportPost } from './xModerationActions';
import { useIncrementalList } from './useIncrementalList'; // ★ 第1002便: 30件ずつ描く
import { XFollowRows } from './XFollowRows';
import { VerifiedBadge } from './VerifiedBadge';
import { AutoFitName } from './AutoFitName';
import { XShopCardImages } from './XShopCardImages';
import { useXEngagement } from './useXEngagement';
import { useXToast } from './useXToast';
import type { FollowUser } from './xFollows';
import { X_SHOW_NEW_TAB_EVENT, type XTimelineTab } from './xTimelineShared';

export function XTimeline({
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
  myAffiliatedShop,
  banners,
  initialTab,
  prefLabels,
}: {
  // ★ 第2279便: 都道府県の印（アカウントの id → 「福岡」など）。全国版の見本 /zenkoku/x だけが渡す。
  //   渡すと、投稿の名前の横に印が付き、「お店」タブは都道府県ごとの見出しで並ぶ。渡さなければ今までどおり。
  prefLabels?: Record<string, string>;
  me: XProfile | null;
  loggedIn: boolean;
  recommended: XPost[];
  shopShowcases: ShopShowcase[]; // お店タブ：承認済み全店（画像は認証×バナー設置で0/4/8枚に上限適用済み・サーバで30分シードシャッフル済み）
  followingFeed: FeedItem[]; // フォロー中タブ：投稿＋リポストをマージ済み（サーバで sortAt 降順・重複排除）
  initialLikedIds: string[];
  initialFolloweeIds: string[];
  initialSavedIds: string[];
  initialRepostedIds: string[];
  initialRepostCounts: Record<string, number>;
  // セラピスト本人のフォロワー一覧（2つ目タブを「フォロワー」に置き換えて表示）。それ以外は未使用。
  myFollowers?: FollowUser[];
  myAffiliatedShop?: { handle: string; displayName: string } | null;
  banners?: XBanner[]; // 運営設定のバナースライダー（全タブ共通・タブバー直下）。空なら非表示。
  // ★ 最初に開くタブ。★ 第1207便: 指定が無いときも「新着」（開いたとき・再読み込みしたときは、いつも新着から）。
  initialTab?: XTimelineTab;
}) {
  const [tab, setTab] = useState<XTimelineTab>(initialTab ?? 'new');
  // バナースライダーのシャッフル：タブを切り替えるたびに並びをシャッフルし、key を変えて
  // スライダーを先頭から再スタートさせる。初期表示はサーバー順のまま（hydration mismatch 回避＝
  // Math.random はクリック時のみ）。
  const [shuffledBanners, setShuffledBanners] = useState<XBanner[] | null>(null);
  const [bannerShuffleKey, setBannerShuffleKey] = useState(0);
  const selectTab = (key: XTimelineTab) => {
    setTab(key);
    if ((banners?.length ?? 0) > 1) {
      const arr = [...banners!];
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      setShuffledBanners(arr);
      setBannerShuffleKey(k => k + 1);
    }
  };
  // セラピスト本人はフォローしない仕様＝「フォロー中」フィードが常に空。代わりに2つ目タブを
  // 「フォロワー（自分をフォローしている人の一覧）」に置き換える。user/shop/未ログインは従来どおり。
  const isTherapist = me?.kind === 'therapist';
  const followers = myFollowers ?? [];
  const { toast, showToast } = useXToast();
  const [myNewPosts, setMyNewPosts] = useState<XPost[]>([]);
  const [gateOpen, setGateOpen] = useState(false); // 未ログイン／未開設アクション時のモーダル
  // ── 「…」ドロワーの通報（未ログイン/未開設はアカウント作成モーダルへ）。★ 第990便: ミュート・ブロックは廃止 ──
  const handleReport = async (post: XPost, reason: string) => {
    if (!me) { setGateOpen(true); return; }
    const res = await reportPost({ targetProfileId: post.author.id, postId: post.id, reason });
    showToast(res.ok ? '通報を受け付けました。ご協力ありがとうございます' : res.error);
  };

  // いいね/フォローの状態・権限・操作は共通フックに集約（プロフィールページと共有）。
  const eng = useXEngagement({
    me,
    posts: useMemo(
      () => [...recommended, ...followingFeed.map((f) => f.post)],
      [recommended, followingFeed]
    ),
    initialLikedIds,
    initialFolloweeIds,
    initialSavedIds,
    initialRepostedIds,
    initialRepostCounts,
    onToast: showToast,
    onAuthRequired: () => setGateOpen(true),
  });

  // 投稿成功 → おすすめ先頭に差し込み＋いいねマップ登録。
  const onPosted = (post: XPost) => {
    setMyNewPosts((prev) => [post, ...prev]);
    eng.registerPost(post);
    // ★ 第1196便: 新着タブで投稿したときは新着のまま（新着の先頭にも入る）。ほかのタブからは今までどおり「おすすめ」へ。
    setTab((t) => (t === 'new' ? 'new' : 'recommended'));
    showToast('投稿しました');
  };

  // おすすめ表示：自分の新規投稿 + サーバー取得分（重複除去）。
  const recommendedView = useMemo(() => {
    const seen = new Set<string>();
    return [...myNewPosts, ...recommended]
      .filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
  }, [myNewPosts, recommended]);

  // ★★ 第1196便（2026-10-05・カッキーさん）: 新着タブ＝投稿順（新しい順）。
  //   ★ 中身は「おすすめ」と同じ投稿（直近のぶん）を、30分シャッフルの前の並び＝投稿日時の新しい順に戻しただけ。
  //     ★ 読み取りは増えない（サーバーから届いた配列を並べ替えるだけ）。リポストは流さない（おすすめと同じ）。
  const newView = useMemo(
    // ★ 日時は数字にして比べる（DB の「+00:00」と、投稿直後の「Z」で書き方が違っても順番が狂わない）
    () => [...recommendedView].sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)),
    [recommendedView]
  );

  // ★ 第1196便: ヘッダーの中央のロゴを /x の上で押したとき → 新着タブへ切り替える（一番上へ戻るのはヘッダー側）。
  useEffect(() => {
    const onShowNew = () => setTab('new');
    window.addEventListener(X_SHOW_NEW_TAB_EVENT, onShowNew);
    return () => window.removeEventListener(X_SHOW_NEW_TAB_EVENT, onShowNew);
  }, []);

  const followingFeedView = followingFeed;
  const shopShowcasesView = shopShowcases;
  // ★ 第1002便: 一覧は最初 30 件だけ描き、下まで来たら次の 30 件を足す（並びはそのまま）
  const { visible: recVisible, hasMore: recHasMore, sentinelRef: recSentinelRef } = useIncrementalList(recommendedView);
  const { visible: folVisible, hasMore: folHasMore, sentinelRef: folSentinelRef } = useIncrementalList(followingFeedView);
  const { visible: newVisible, hasMore: newHasMore, sentinelRef: newSentinelRef } = useIncrementalList(newView);

  // 1枚のカードを描画（repostLabel を渡せばカード上部にリポストラベルが出る）。
  const renderCard = (p: XPost, repostLabel?: string) => {
    const ls = eng.likeState(p);
    const rs = eng.repostState(p);
    return (
      <XPostCard
        key={p.id}
        post={p}
        liked={ls.liked}
        likeCount={ls.count}
        following={eng.isFollowing(p.author.id)}
        showFollow={eng.showFollowFor(p.author)}
        likePending={eng.likePendingFor(p.id)}
        followPending={eng.followPendingFor(p.author.id)}
        onToggleLike={eng.toggleLike}
        onToggleFollow={eng.toggleFollow}
        saved={eng.isSaved(p.id)}
        savePending={eng.savePendingFor(p.id)}
        onToggleSave={eng.toggleSave}
        reposted={rs.reposted}
        repostCount={rs.count}
        repostPending={eng.repostPendingFor(p.id)}
        onToggleRepost={eng.toggleRepost}
        repostLabel={repostLabel}
        prefLabel={prefLabels?.[p.author.id]}
        moderation={{ onReport: handleReport }}
        flat
      />
    );
  };

  // おすすめ（通常投稿のみ・リポスト無し）。
  const renderList = (list: XPost[]) => list.map((p) => renderCard(p));

  // フォロー中（投稿＋リポスト）。リポストは「◯◯ さんがリポスト」ラベル付き。
  const renderFeed = (list: FeedItem[]) =>
    list.map((it) => renderCard(it.post, it.kind === 'repost' ? `${it.reposterName} さんがリポスト` : undefined));

  return (
    <div className="py-2">
      {/* タブ */}
      <div className="sticky top-14 z-30 -mx-4 px-4 bg-[color:var(--x-surface-translucent)] backdrop-blur-md border-b border-[color:var(--x-border-strong)]">
        <div className="flex">
          {/* ★ 第1196便: いちばん左に「新着」（投稿順）
              ★ 第1637便: セラピストは「ホーム・新着・おすすめ・お店」。ホームは自分のアカウントページへ移動するリンク。
                フォロワーはサイドバーの「フォロワー」から見る（タブからは外す） */}
          {isTherapist && me && (
            <Link
              href={`/x/u/${encodeURIComponent(me.handle)}`}
              className="flex-1 py-3 text-sm font-bold text-center transition-colors relative text-[color:var(--x-text-muted)] hover:text-[color:var(--x-text-secondary)]"
            >
              ホーム
            </Link>
          )}
          {(isTherapist
            ? ([['new', '新着'], ['recommended', 'おすすめ'], ['shops', 'お店']] as const)
            : ([['new', '新着'], ['recommended', 'おすすめ'], ['following', 'フォロー中'], ['shops', 'お店']] as const)
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => selectTab(key)}
              className={`flex-1 py-3 text-sm font-bold transition-colors relative ${
                tab === key ? 'text-[color:var(--x-accent)]' : 'text-[color:var(--x-text-muted)] hover:text-[color:var(--x-text-secondary)]'
              }`}
            >
              {label}
              {tab === key && <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-12 h-0.5 rounded-full bg-indigo-500" />}
            </button>
          ))}
        </div>
      </div>

      {/* 運営バナースライダー（全タブ共通・タブバー直下）。未設定なら出さない。
          タブ切替のたびにシャッフルした並びで先頭から再スタート（key で再マウント）。 */}
      {(banners?.length ?? 0) > 0 && <XBannerSlider key={bannerShuffleKey} banners={shuffledBanners ?? banners!} />}

      {/* タブ中身 */}
      {tab === 'new' ? (
        // ★ 第1196便: 新着（投稿順）。見た目はおすすめと同じ全幅行。
        newView.length === 0 ? (
          <Empty text="まだ投稿がありません" />
        ) : (
          <div className="x-feed -mx-4 divide-y divide-[color:var(--x-border)] border-b border-[color:var(--x-border)]">
            {renderList(newVisible)}
            {newHasMore && <div ref={newSentinelRef} className="py-6 text-center text-xs text-[color:var(--x-text-muted)]">読み込み中…</div>}
          </div>
        )
      ) : tab === 'recommended' ? (
        recommendedView.length === 0 ? (
          <Empty text="まだ投稿がありません" />
        ) : (
          // X風の全幅行＋区切り線（2026-07-10 実機評価で本採用）。タイムラインのみこの方式で、
          // プロフィール・投稿詳細・検索などは従来の浮遊カードのまま。
          <div className="x-feed -mx-4 divide-y divide-[color:var(--x-border)] border-b border-[color:var(--x-border)]">
            {renderList(recVisible)}
            {recHasMore && <div ref={recSentinelRef} className="py-6 text-center text-xs text-[color:var(--x-text-muted)]">読み込み中…</div>}
          </div>
        )
      ) : tab === 'shops' ? (
        // お店タブ：お店カード（店名＋アバター＋画像グリッド）の一覧。カード全体タップでプロフィールへ。
        // ※全幅グリッド方式を試験（2026-07-10）→実機評価でカード型（A方式）継続に確定し差し戻し済み。
        // ★★ 第1199便（2026-10-05・カッキーさん）: あらためて【端いっぱい】に。カード（角丸・枠・左右の余白）をやめ、
        //   新着・おすすめの投稿の行と同じ幅（-mx-4＝スマホは画面の端から端）に。お店とお店の間は区切り線。
        //   ★ 店名・地域の行だけ左右に余白（px-4）。画像の並び（4列）は余白なしで端まで。
        shopShowcasesView.length === 0 ? (
          <Empty text="表示できるお店がまだありません" />
        ) : (
          <div className="x-feed -mx-4 divide-y divide-[color:var(--x-border)] border-b border-[color:var(--x-border)]">
            {shopShowcasesView.map((s, i) => {
              // ★ 第2279便: 都道府県ごとの見出し（印が渡されたときだけ。並びは呼ぶ側で都道府県ごとにまとめてある）
              const pref = prefLabels?.[s.id];
              const prevPref = i > 0 ? prefLabels?.[shopShowcasesView[i - 1].id] : undefined;
              const head = prefLabels && pref && pref !== prevPref ? (
                <div className="flex items-baseline justify-between bg-[color:var(--x-inset)] px-4 py-2">
                  <h2 className="text-sm font-black text-[color:var(--x-text-primary)]">{pref}</h2>
                  <span className="text-xs font-bold text-[color:var(--x-text-secondary)] tabular-nums">
                    {shopShowcasesView.filter((o) => prefLabels[o.id] === pref).length}店
                  </span>
                </div>
              ) : null;
              return (
              <div key={s.id}>
              {head}
              <Link
                href={`/x/u/${encodeURIComponent(s.handle)}`}
                className={`block bg-[color:var(--x-surface)] pt-3 hover:opacity-95 transition-opacity ${s.images.length > 0 ? '' : 'pb-3'}`}
              >
                {/* 店名は1行自動縮小フィット（AutoFitShopName）・@ID は非表示（2026-07-10 変更）。バッジは縮めない。 */}
                <div className="flex items-center gap-2 mb-1 px-4">
                  <span className="w-8 h-8 rounded-full overflow-hidden border border-white shadow-sm bg-gradient-to-br from-indigo-300 to-sky-300 flex items-center justify-center flex-shrink-0">
                    {s.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={s.avatarUrl} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <span className="text-white font-bold text-sm">{s.displayName.charAt(0) || '?'}</span>
                    )}
                  </span>
                  <AutoFitName
                    name={s.displayName}
                    max={16}
                    min={11}
                    textClassName="font-bold text-[color:var(--x-text-primary)]"
                    after={
                      s.isVerified ? (
                        <span className="flex-shrink-0">
                          <VerifiedBadge kind="shop" />
                        </span>
                      ) : undefined
                    }
                  />
                </div>
                {/* 地域（x_profiles.address）。空なら行ごと非表示。 */}
                {s.address && (
                  <p className="text-xs text-[color:var(--x-text-secondary)] px-4 flex items-center gap-1">📍{s.address}</p>
                )}
                {/* ★ 第1199便: 画像は左右の余白なしで端まで（隙間は gap-0.5=2px のまま）。
                    画像0枚（未認証店など）はグリッドごと出さず、名前＋地域だけの行になる。 */}
                {/* ★ 第1238便: 認証店はフクエスのセラピスト写真から開くたびにランダム（XShopCardImages）。手で入れた画像の店は今までどおり。 */}
                <XShopCardImages
                  images={s.images}
                  pool={s.pool}
                  name={s.displayName}
                  gridClassName="grid grid-cols-4 gap-0.5 mt-2.5"
                  tileClassName="aspect-square w-full"
                />
              </Link>
              </div>
              );
            })}
          </div>
        )
      ) : isTherapist ? (
        // セラピスト：2つ目タブ＝自分のフォロワー一覧（人リスト）。フォローされた新しい順。
        <div className="pt-3">
          <p className="x-rescue-muted text-sm font-bold text-white/90 drop-shadow-sm px-1">
            {followers.length}人のフォロワー
            <span className="ml-1.5 text-xs font-bold text-white/70">（あなただけに表示）</span>
          </p>
          {/* ★ 第1633便: フォロワーは本人にしか見えないことを伝える（セラピストのフォロワー数・一覧は他の人には出していない） */}
          <p className="x-rescue-muted text-[11px] text-white/70 drop-shadow-sm mt-0.5 mb-2 px-1 leading-relaxed">
            あなたをフォローしている人は、ほかの人には表示されません。
          </p>
          <XFollowRows users={followers} emptyText="まだフォロワーがいません" />
        </div>
      ) : !loggedIn ? (
        <div className="py-14 text-center">
          <p className="x-rescue-muted text-sm text-white/90 mb-4 leading-relaxed px-6 drop-shadow-sm">
            ログインすると、フォローしたセラピスト・お店の新着がここに表示されます。
          </p>
          <div className="flex justify-center gap-2">
            <Link
              href="/x/signup"
              className="inline-block px-6 py-2.5 rounded-xl text-white font-bold text-sm shadow-md hover:opacity-95 transition-opacity"
              style={{ background: 'linear-gradient(100deg,#6366F1,#8B5CF6)' }}
            >
              新規登録
            </Link>
            <Link
              href="/x/login"
              className="x-rescue-outline inline-block px-6 py-2.5 rounded-xl border border-white/70 text-white font-bold text-sm hover:bg-white/10 transition-colors"
            >
              ログイン
            </Link>
          </div>
        </div>
      ) : followingFeedView.length === 0 ? (
        <Empty text="気になるセラピスト・お店をフォローすると、ここに新着が表示されます" />
      ) : (
        // おすすめタブと同じ全幅行方式（本採用）。
        <div className="x-feed -mx-4 divide-y divide-[color:var(--x-border)] border-b border-[color:var(--x-border)]">
          {renderFeed(folVisible)}
          {folHasMore && <div ref={folSentinelRef} className="py-6 text-center text-xs text-[color:var(--x-text-muted)]">読み込み中…</div>}
        </div>
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-slate-900/90 text-white text-sm font-bold shadow-lg">
          {toast}
        </div>
      )}

      <XAuthGateModal open={gateOpen} loggedIn={loggedIn} onClose={() => setGateOpen(false)} />

      {/* 右下の投稿FAB（therapist/shop かつ approved のときのみ）。タップで投稿モーダル。 */}
      {eng.canPost && me && (
        <XComposeFab me={me} myAffiliatedShop={myAffiliatedShop ?? null} onPosted={onPosted} />
      )}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="py-16 text-center">
      <p className="x-rescue-muted text-sm text-white/90 leading-relaxed px-6 drop-shadow-sm">{text}</p>
    </div>
  );
}
