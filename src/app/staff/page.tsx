import { Suspense } from 'react';
import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { ADMIN_UUID } from '@/app/lib/admin';
import { canOpenStaffPage } from '@/app/lib/opsStaff';
import { isCrmActive } from '@/app/lib/crm/auth';
import { areaLabel } from '@/app/lib/areaLabel';
import { loadModerationReviews } from '@/app/moderation/loadReviews';
import { ReviewModeration } from '@/app/moderation/ReviewModeration';
import { ApprovedReviewsPaginated } from '@/app/moderation/ApprovedReviewsPaginated';
import { StaffSalonList, type StaffSalon } from './StaffSalonList';
import { StaffShell } from './StaffShell';
import { StaffTools } from './StaffTools';
import { ReviewTabs } from './ReviewTabs';
import { STAFF_TITLE, toReviewTab, toStaffSection, type ReviewTab } from './staffNav';

// 運営スタッフのページ（第2142便）。★ 第2149便: /admin と同じ左サイドバーの形に。開いた項目の分だけ読む。
export const dynamic = 'force-dynamic';

const EMPTY = 'rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-400 shadow-sm';

async function SalonSection() {
  const { data, error } = await createServiceClient()
    .from('salons').select('id, name, area, is_hidden, listing_plan, plan_tier, crm_until').order('id');
  const salons: StaffSalon[] = (data ?? [])
    .map((r) => ({
      id: Number(r.id), name: String(r.name ?? ''), area: r.area ? areaLabel(String(r.area)) : '', hidden: r.is_hidden === true,
      free: r.listing_plan === 'free', tier: (r.plan_tier as string | null) ?? null, crm: isCrmActive((r.crm_until as string | null) ?? null),
    }))
    // ★ 非表示の店は、契約がある店（見本の店・準備中の店）だけ出す
    .filter((s) => !s.hidden || s.crm);
  return error ? <p className="text-[14px] text-rose-600">読み込めませんでした。画面を更新してください。</p> : <StaffSalonList salons={salons} />;
}

async function ReviewSection({ initial, isAdmin }: { initial: ReviewTab; isAdmin: boolean }) {
  const { views, approvedViews, hiddenViews } = await loadModerationReviews();
  const note = 'mb-4 text-[14px] text-slate-600';
  return (
    <ReviewTabs initial={initial} tabs={[
      { id: 'reviews', label: '口コミ審査', count: views.length, body: (
        <>
          <p className={note}>承認すると公開ページに表示されます。</p>
          {views.length === 0 ? <div className={EMPTY}>審査待ちの口コミはありません。</div>
            : <div className="space-y-4">{views.map((v) => <ReviewModeration key={v.reviewId} {...v} />)}</div>}
        </>
      ) },
      { id: 'approved', label: '承認済み', count: approvedViews.length, body: (
        <>
          <p className={note}>非公開にすると公開ページから消えます（「非公開」から戻せます）。</p>
          {approvedViews.length === 0 ? <div className={EMPTY}>公開中の口コミはありません。</div>
            : <Suspense fallback={null}><ApprovedReviewsPaginated reviews={approvedViews} pageSize={50} /></Suspense>}
        </>
      ) },
      { id: 'hidden', label: '非公開', count: hiddenViews.length, body: (
        <>
          <p className={note}>審査で却下したものも入ります。</p>
          {hiddenViews.length === 0 ? <div className={EMPTY}>非公開の口コミはありません。</div>
            : <Suspense fallback={null}><ApprovedReviewsPaginated reviews={hiddenViews} pageSize={50} hiddenList canDelete={isAdmin} /></Suspense>}
        </>
      ) },
    ]} />
  );
}

export default async function StaffPage({ searchParams }: { searchParams: Promise<{ s?: string | string[] }> }) {
  // ★ layout と二重に確かめる（下で service_role を使うため）
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !(await canOpenStaffPage(user.id))) return null;

  const { s } = await searchParams;
  const section = toStaffSection(s);
  const { count } = await createServiceClient()
    .from('therapist_reviews').select('id', { count: 'exact', head: true }).eq('status', 'pending');

  return (
    <StaffShell section={section} pendingReviews={count ?? 0}>
      <h2 className="mb-4 text-lg font-black text-slate-800">{STAFF_TITLE[section]}</h2>
      {section === 'salons' ? <SalonSection />
        : section === 'reviews' ? <ReviewSection initial={toReviewTab(s)} isAdmin={user.id === ADMIN_UUID} />
          : <StaffTools />}
    </StaffShell>
  );
}
