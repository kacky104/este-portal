import { Suspense } from 'react';
import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { canOpenStaffPage } from '@/app/lib/opsStaff';
import { isCrmActive } from '@/app/lib/crm/auth';
import { areaLabel } from '@/app/lib/areaLabel';
import { loadModerationReviews } from '@/app/moderation/loadReviews';
import { ReviewModeration } from '@/app/moderation/ReviewModeration';
import { ApprovedReviewsPaginated } from '@/app/moderation/ApprovedReviewsPaginated';
import { StaffSalonList, type StaffSalon } from './StaffSalonList';
import { StaffShell } from './StaffShell';
import { StaffTools } from './StaffTools';
import { STAFF_TITLE, toStaffSection } from './staffNav';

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
  return (
    <>
      <p className="mb-4 text-[14px] leading-relaxed text-slate-600">
        お店の画面に入るのは、<b>お店から頼まれたとき</b>と、<b>不具合を調べるとき</b>だけです。入った日時と理由は記録されます。
      </p>
      {error ? <p className="text-[14px] text-rose-600">読み込めませんでした。画面を更新してください。</p> : <StaffSalonList salons={salons} />}
    </>
  );
}

async function ReviewSection({ approved }: { approved: boolean }) {
  const { views, approvedViews } = await loadModerationReviews();
  if (!approved) {
    return (
      <div className="max-w-3xl">
        <p className="mb-4 text-[14px] text-slate-600">未承認の口コミ {views.length} 件。承認すると公開ページに表示されます。</p>
        {views.length === 0 ? <div className={EMPTY}>審査待ちの口コミはありません。</div>
          : <div className="space-y-4">{views.map((v) => <ReviewModeration key={v.reviewId} {...v} />)}</div>}
      </div>
    );
  }
  return (
    <div className="max-w-3xl">
      <p className="mb-4 text-[14px] text-slate-600">公開中 {approvedViews.length} 件。削除すると公開ページから消えます（元に戻せません）。</p>
      {approvedViews.length === 0 ? <div className={EMPTY}>公開中の口コミはありません。</div>
        : <Suspense fallback={null}><ApprovedReviewsPaginated reviews={approvedViews} pageSize={50} /></Suspense>}
    </div>
  );
}

export default async function StaffPage({ searchParams }: { searchParams: Promise<{ s?: string | string[] }> }) {
  // ★ layout と二重に確かめる（下で service_role を使うため）
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !(await canOpenStaffPage(user.id))) return null;

  const section = toStaffSection((await searchParams).s);
  const { count } = await createServiceClient()
    .from('therapist_reviews').select('id', { count: 'exact', head: true }).eq('status', 'pending');

  return (
    <StaffShell section={section} pendingReviews={count ?? 0}>
      <h2 className="mb-4 text-lg font-black text-slate-800">{STAFF_TITLE[section]}</h2>
      {section === 'salons' ? <SalonSection />
        : section === 'reviews' || section === 'approved' ? <ReviewSection approved={section === 'approved'} />
          : <StaffTools key={section} kind={section} />}
    </StaffShell>
  );
}
