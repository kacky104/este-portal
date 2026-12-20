import { BillingAdmin } from '@/app/admin/billing/BillingAdmin';
import { createClient } from '@/app/lib/supabase/server';
import { ADMIN_UUID } from '@/app/lib/admin';
import { jstTodayYmd } from '@/app/lib/salonStats';
import { billingMonthForIssueDay } from '@/lib/billing';

// /staff の「請求書」（第2149便）。★ /moderation/billing と同じ中身・戻り先だけ違う。入れる人は staff/layout.tsx、操作の許可は billingAdmin.ts。
export const dynamic = 'force-dynamic';

export default async function StaffBillingPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return <BillingAdmin initialMonth={billingMonthForIssueDay(jstTodayYmd())} canEditSettings={user?.id === ADMIN_UUID} backHref="/staff" backLabel="← 運営スタッフページ" />;
}
