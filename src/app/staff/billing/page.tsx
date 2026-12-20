import { BillingAdmin } from '@/app/admin/billing/BillingAdmin';
import { createServiceClient } from '@/app/lib/supabase/service';
import { redirect } from 'next/navigation';
import { jstTodayYmd } from '@/app/lib/salonStats';
import { billingMonthForIssueDay } from '@/lib/billing';
import { StaffShell } from '../StaffShell';
import { staffGate } from '../staffGate';
import { STAFF_TITLE } from '../staffNav';

// /staff の「請求書」（第2149便）。★ /moderation/billing と同じ中身。★ 第2160便: ほかの項目と同じ外枠（左のサイドバー）の中に出す。
// ★ 入れる人は staff/layout.tsx（ここでも確かめる）、操作の許可は billingAdmin.ts。
export const dynamic = 'force-dynamic';

export default async function StaffBillingPage() {
  const gate = await staffGate(); // ★ 第2163便: 4つの数字もここで
  if (!gate.ok) return gate.view;
  const { sections, isAdmin, pinUntil } = gate;
  if (!sections.includes('billing')) redirect('/staff'); // ★ 第2162便
  const { count } = !sections.includes('reviews') ? { count: 0 } : await createServiceClient()
    .from('therapist_reviews').select('id', { count: 'exact', head: true }).eq('status', 'pending');
  return (
    <StaffShell section="billing" sections={sections} pinUntil={pinUntil} pendingReviews={count ?? 0}>
      <h2 className="mb-4 text-lg font-black text-slate-800">{STAFF_TITLE.billing}</h2>
      <BillingAdmin initialMonth={billingMonthForIssueDay(jstTodayYmd())} canEditSettings={isAdmin} embedded />
    </StaffShell>
  );
}
