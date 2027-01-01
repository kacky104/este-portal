import { getXContext } from '@/app/x/xProfile';
import {
  fetchRecommended,
  fetchMyFolloweeIds,
  fetchFollowingPosts,
  fetchMyLikedPostIds,
  fetchMySavedPostIds,
  fetchRepostMeta,
  fetchRepostsByReposters,
  mergePostsAndReposts,
  type FeedItem,
} from '@/app/x/xPosts';
import { fetchFollowUsers, type FollowUser } from '@/app/x/xFollows';
import { fetchShopShowcases } from '@/app/x/xShops';
import { fetchStoryGroups, fetchStoryAuthorsPublic, type StoryGroup } from '@/app/x/xStories';
import { XStoryBar } from '@/app/x/XStoryBar';
import { fetchOnDutyTherapists, fetchTherapistTotal } from '@/app/x/xOnDuty';
import { fetchXBanners } from '@/app/x/xBanners';
import { ZenkokuXHome } from './ZenkokuXHome';
import { prefShortOfKind } from './xPref';

// ★ 第2279便（2027-01-01・カッキーさん）: フクエックス全国版の見本（タイムライン）。
//   ★ 形：都道府県で分けず「全国でひとつのタイムライン」。見たい人だけ、いちばん上の「全国 ▼」から都道府県で絞る。
//   ★ 中身は今の /x と同じ読み取り（実際の投稿・出勤・お店）。新しい問い合わせ・DB の変更は無い。
//   ★ 今の /x にある「セラピスト本人あての所属申請の帯」「利用停止のお知らせ」は、見本では出していない（本番にするとき足す）。
//   ★ ログイン状態を読むので、今の /x と同じく毎回作る（保存しない）。
export const dynamic = 'force-dynamic';

export default async function ZenkokuXPage() {
  const [{ userId, profile }, recommended, shopShowcases, banners, onDuty, therapistTotal] = await Promise.all([
    getXContext(),
    fetchRecommended(),
    fetchShopShowcases(),
    fetchXBanners(),
    fetchOnDutyTherapists().catch(() => []),
    fetchTherapistTotal().catch(() => null),
  ]);

  let followingFeed: FeedItem[] = [];
  let followeeIds: string[] = [];
  let likedIds: string[] = [];
  let savedIds: string[] = [];
  if (profile) {
    followeeIds = await fetchMyFolloweeIds(profile.id);
    const [followingPosts, followingReposts] = await Promise.all([
      fetchFollowingPosts(followeeIds),
      fetchRepostsByReposters(followeeIds),
    ]);
    followingFeed = mergePostsAndReposts(followingPosts, followingReposts);
  }
  const allIds = [...new Set([...recommended.map((p) => p.id), ...followingFeed.map((f) => f.post.id)])];
  const meta = await fetchRepostMeta(profile?.id ?? null, allIds);
  if (profile) {
    [likedIds, savedIds] = await Promise.all([
      fetchMyLikedPostIds(profile.id, allIds),
      fetchMySavedPostIds(profile.id, allIds),
    ]);
  }

  let myFollowers: FollowUser[] = [];
  if (profile?.kind === 'therapist') myFollowers = await fetchFollowUsers(profile.id, 'followers');

  const storyGroups: StoryGroup[] = profile ? await fetchStoryGroups() : await fetchStoryAuthorsPublic();

  // 都道府県の印（アカウントの id → 「福岡」）。いまは決め打ち（xPref.ts）。
  const prefLabels: Record<string, string> = {};
  for (const p of [...recommended, ...followingFeed.map((f) => f.post)]) {
    const short = prefShortOfKind(p.author.kind);
    if (short) prefLabels[p.author.id] = short;
  }
  for (const s of shopShowcases) {
    const short = prefShortOfKind('shop');
    if (short) prefLabels[s.id] = short;
  }

  return (
    <div>
      <h1 className="sr-only">fukuX(フクエックス)｜メンズエステ専用SNS</h1>
      <ZenkokuXHome
        storyBar={<XStoryBar groups={storyGroups} me={profile} loggedIn={!!userId} />}
        onDuty={onDuty}
        therapistTotal={therapistTotal}
        prefLabels={prefLabels}
        me={profile}
        loggedIn={!!userId}
        recommended={recommended}
        shopShowcases={shopShowcases}
        followingFeed={followingFeed}
        initialLikedIds={likedIds}
        initialFolloweeIds={followeeIds}
        initialSavedIds={savedIds}
        initialRepostedIds={meta.repostedIds}
        initialRepostCounts={meta.counts}
        myFollowers={myFollowers}
        banners={banners}
      />
    </div>
  );
}
