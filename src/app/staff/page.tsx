import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { ADMIN_UUID } from '@/app/lib/admin';
import { readOpsStaffHidden } from '@/app/lib/opsStaff';
import type { OpsStaffItem } from '@/lib/opsStaffItems';
import { isCrmActive } from '@/app/lib/crm/auth';
import { areaLabel } from '@/app/lib/areaLabel';
import { loadModerationReviews } from '@/app/moderation/loadReviews';
import { ReviewModeration } from '@/app/moderation/ReviewModeration';
import { ApprovedReviewsPaginated } from '@/app/moderation/ApprovedReviewsPaginated';
import { StaffSalonList, type StaffSalon } from './StaffSalonList';
import { StaffShell } from './StaffShell';
import { StaffTools } from './StaffTools';
import { ReviewTabs } from './ReviewTabs';
import { STAFF_TITLE, staffSections, toReviewTab, toStaffSection, type ReviewTab } from './staffNav';

// 運営スタッフのページ（第2142便）。★ 第2149便: /admin と同じ左サイドバーの形に。開いた項目の分だけ読む。
export const dynamic = 'force-dynamic';

const EMPTY = 'rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-400 shadow-sm';

async function SalonSection({ hidden }: { hidden: OpsStaffItem[] }) {
  const { data, error } = await createServiceClient()
    .from('salons').select('id, name, area, is_hidden, listing_plan, plan_tier, crm_until').order('id');
  const salons: StaffSalon[] = (data ?? [])
    .map((r) => ({
      id: Number(r.id), name: String(r.name ?? ''), area: r.area ? areaLabel(String(r.area)) : '', hidden: r.is_hidden === true,
      free: r.listing_plan === 'free', tier: (r.plan_tier as string | null) ?? null, crm: isCrmActive((r.crm_until as string | null) ?? null),
    }))
    // ★ 非表示の店は、契約がある店（見本の店・準備中の店）だけ出す
    .filter((s) => !s.hidden || s.crm);
  return error ? <p className="text-[14px] text-rose-600">読み込めませんでした。画面を更新してください。</p> : <StaffSalonList salons={salons} hidden={hidden} />;
}

async function ReviewSection({ initial, isAdmin }: { initial: ReviewTab; isAdmin: boolean }) {
  const { views, approvedViews, hiddenViews } = await loadModerationReviews();
  return (
    <ReviewTabs initial={initial} tabs={[
      { id: 'reviews', label: '口コミ審査', count: views.length, body: (
        <>
          {views.length === 0 ? <div className={EMPTY}>審査待ちの口コミはありません。</div>
            : <div className="space-y-4">{views.map((v) => <ReviewModeration key={v.reviewId} {...v} />)}</div>}
        </>
      ) },
      { id: 'approved', label: '承認済み', count: approvedViews.length, body: (
        <>
          {approvedViews.length === 0 ? <div className={EMPTY}>公開中の口コミはありません。</div>
            : <Suspense fallback={null}><ApprovedReviewsPaginated reviews={approvedViews} pageSize={50} /></Suspense>}
        </>
      ) },
      { id: 'hidden', label: '非公開', count: hiddenViews.length, body: (
        <>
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
  if (!user) return null;
  const hidden = user.id === ADMIN_UUID ? [] : await readOpsStaffHidden(user.id);
  if (hidden === null) return null;
  const sections = staffSections(hidden);

  const { s } = await searchParams;
  // ★ 第2162便: 出さない項目の URL を開いたときは、出してよい項目の1つ目へ
  const asked = toStaffSection(s);
  const section = sections.includes(asked) ? asked : sections[0] ?? null;
  if (section === 'billing') redirect('/staff/billing');
  const { count } = !sections.includes('reviews') ? { count: 0 } : await createServiceClient()
    .from('therapist_reviews').select('id', { count: 'exact', head: true }).eq('status', 'pending');

  return (
    <StaffShell section={section} sections={sections} pendingReviews={count ?? 0}>
      <h2 className="mb-4 text-lg font-black text-slate-800">{section ? STAFF_TITLE[section] : ''}</h2>
      {section === null ? <div className={EMPTY}>使える項目がまだありません。運営の責任者に伝えてください。</div>
        : section === 'salons' ? <SalonSection hidden={hidden} />
        : section === 'reviews' ? <ReviewSection initial={toReviewTab(s)} isAdmin={user.id === ADMIN_UUID} />
          : <StaffTools />}
    </StaffShell>
  );
}
