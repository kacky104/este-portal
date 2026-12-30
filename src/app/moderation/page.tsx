import { Suspense } from 'react';
import { CardLink } from '@/components/CardLink';
import { Logo } from '@/app/components/Logo';
import { ReviewModeration } from './ReviewModeration';
import { loadModerationReviews } from './loadReviews';
import { ApprovedReviewsPaginated } from './ApprovedReviewsPaginated';
import { ModerationTabs } from './ModerationTabs';
import { ModerationDocuments } from './ModerationDocuments';
import { ModerationJobs } from './ModerationJobs';
import { createClient } from '@/app/lib/supabase/server';
import { ADMIN_UUID, MODERATOR_UUIDS } from '@/app/lib/admin';
import { SiteNoticeBanner } from '@/app/components/SiteNoticeBanner';

// 口コミ審査画面（管理者専用）。layout.tsx のサーバーガードと合わせた二層防御。
// 読み込みは loadReviews.ts（第2149便で切り出し・/staff と共用）。
export const dynamic = 'force-dynamic';

export default async function ModerationPage() {
  const { views, approvedViews, hiddenViews } = await loadModerationReviews();
  const { data: { user } } = await (await createClient()).auth.getUser();
  const isAdmin = user?.id === ADMIN_UUID; // ★ 第2154便: 完全な削除は運営本人だけ

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="sticky top-0 z-50 bg-white/90 backdrop-blur-md border-b border-slate-200 shadow-sm">
        <div className="max-w-3xl mx-auto px-2 h-14 flex items-center justify-between">
          <Logo />
          <div className="flex items-center gap-4">
            <CardLink href="/" target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-slate-500 hover:text-pink-600 transition-colors">
              サイトを見る
            </CardLink>
          </div>
        </div>
      </header>
      <SiteNoticeBanner />

      <main className="max-w-3xl mx-auto px-4 py-8">
        {/* タブ（口コミ審査／求人／書類）。求人は /admin の求人管理と同内容（RLS: 管理者＋審査スタッフ）、
            書類は /admin と同じ書類置き場（RLS: 管理者＋審査スタッフ） */}
        <ModerationTabs
          jobs={<ModerationJobs />}
          // ★ 第2155便: 運営スタッフ（名簿の人）には書類・画像を出さない（/staff と同じ）
          documents={user && MODERATOR_UUIDS.includes(user.id) ? <ModerationDocuments /> : null}
          reviewsPending={
            <>
              <div className="flex items-center gap-2.5 mb-1">
                <div className="w-1 h-6 rounded-full bg-gradient-to-b from-orange-400 to-pink-600" />
                <h1 className="text-xl font-bold text-slate-900">口コミ審査</h1>
              </div>
              <p className="text-sm text-slate-500 mb-6">
                未承認の口コミ {views.length} 件。承認すると公開ページに表示されます。
              </p>

              {views.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center text-slate-400 text-sm">
                  審査待ちの口コミはありません。
                </div>
              ) : (
                <div className="space-y-4">
                  {views.map((v) => (
                    <ReviewModeration key={v.reviewId} {...v} />
                  ))}
                </div>
              )}
            </>
          }
          reviewsApproved={
            <>
              {/* ─── 承認済み（公開中）一覧：誤承認を非公開にする導線 ─── */}
              <div className="flex items-center gap-2.5 mb-1">
                <div className="w-1 h-6 rounded-full bg-gradient-to-b from-orange-400 to-pink-600" />
                <h2 className="text-xl font-bold text-slate-900">承認済みの口コミ</h2>
              </div>
              <p className="text-sm text-slate-500 mb-6">
                公開中 {approvedViews.length} 件。非公開にすると公開ページから消えます（「非公開」から戻せます）。
              </p>

              {approvedViews.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center text-slate-400 text-sm">
                  公開中の口コミはありません。
                </div>
              ) : (
                // 承認済みは溜まり続けるため 50件ずつページング（URL同期）。useSearchParams のため Suspense でラップ。
                <Suspense fallback={null}>
                  <ApprovedReviewsPaginated reviews={approvedViews} pageSize={50} />
                </Suspense>
              )}
            </>
          }
          reviewsHidden={
            <>
              <div className="flex items-center gap-2.5 mb-1">
                <div className="w-1 h-6 rounded-full bg-gradient-to-b from-orange-400 to-pink-600" />
                <h2 className="text-xl font-bold text-slate-900">非公開の口コミ</h2>
              </div>
              <p className="text-sm text-slate-500 mb-6">
                非公開 {hiddenViews.length} 件（審査で却下したものも入ります）。
              </p>
              {hiddenViews.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center text-slate-400 text-sm">
                  非公開の口コミはありません。
                </div>
              ) : (
                <Suspense fallback={null}>
                  <ApprovedReviewsPaginated reviews={hiddenViews} pageSize={50} hiddenList canDelete={isAdmin} />
                </Suspense>
              )}
            </>
          }
        />
      </main>
    </div>
  );
}
