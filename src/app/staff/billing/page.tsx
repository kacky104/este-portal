import { BillingAdmin } from '@/app/admin/billing/BillingAdmin';
import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { redirect } from 'next/navigation';
import { readOpsStaffHidden } from '@/app/lib/opsStaff';
import { ADMIN_UUID } from '@/app/lib/admin';
import { jstTodayYmd } from '@/app/lib/salonStats';
import { billingMonthForIssueDay } from '@/lib/billing';
import { StaffShell } from '../StaffShell';
import { STAFF_TITLE, staffSections } from '../staffNav';

// /staff の「請求書」（第2149便）。★ /moderation/billing と同じ中身。★ 第2160便: ほかの項目と同じ外枠（左のサイドバー）の中に出す。
// ★ 入れる人は staff/layout.tsx（ここでも確かめる）、操作の許可は billingAdmin.ts。
export const dynamic = 'force-dynamic';

export default async function StaffBillingPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const hidden = user.id === ADMIN_UUID ? [] : await readOpsStaffHidden(user.id);
  if (hidden === null) return null;
  const sections = staffSections(hidden);
  if (!sections.includes('billing')) redirect('/staff'); // ★ 第2162便
  const { count } = !sections.includes('reviews') ? { count: 0 } : await createServiceClient()
    .from('therapist_reviews').select('id', { count: 'exact', head: true }).eq('status', 'pending');
  return (
    <StaffShell section="billing" sections={sections} pendingReviews={count ?? 0}>
      <h2 className="mb-4 text-lg font-black text-slate-800">{STAFF_TITLE.billing}</h2>
      <BillingAdmin initialMonth={billingMonthForIssueDay(jstTodayYmd())} canEditSettings={user.id === ADMIN_UUID} embedded />
    </StaffShell>
  );
}
