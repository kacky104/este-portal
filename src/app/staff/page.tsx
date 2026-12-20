import Link from 'next/link';
import { Logo } from '@/app/components/Logo';
import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { canOpenStaffPage } from '@/app/lib/opsStaff';
import { isCrmActive } from '@/app/lib/crm/auth';
import { areaLabel } from '@/app/lib/areaLabel';
import { StaffSalonList, type StaffSalon } from './StaffSalonList';

export const dynamic = 'force-dynamic';

export default async function StaffPage() {
  // ★ layout と二重に確かめる（下で service_role を使うため）
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !(await canOpenStaffPage(user.id))) return null;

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
    <div className="min-h-screen bg-slate-50">
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between px-3">
          <Logo />
          <Link href="/moderation" className="border border-slate-300 bg-white px-3 py-1.5 text-[13px] font-bold text-slate-700 hover:bg-slate-50">審査・求人・書類・請求書</Link>
        </div>
      </header>
      <main className="mx-auto max-w-4xl space-y-4 px-3 py-6">
        <h1 className="text-[20px] font-black text-slate-900">掲載店舗一覧</h1>
        <p className="text-[14px] leading-relaxed text-slate-600">
          お店の画面に入るのは、<b>お店から頼まれたとき</b>と、<b>不具合を調べるとき</b>だけです。入った日時と理由は記録されます。
        </p>
        {error ? <p className="text-[14px] text-rose-600">読み込めませんでした。画面を更新してください。</p> : <StaffSalonList salons={salons} />}
      </main>
    </div>
  );
}
