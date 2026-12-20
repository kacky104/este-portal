import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { createClient } from '@/app/lib/supabase/server';
import { canOpenStaffPage } from '@/app/lib/opsStaff';

// 運営スタッフのページ（第2142便・2026-12-20・カッキーさん）。★ admin/layout.tsx と同じ形のサーバー側の守り。
export const metadata: Metadata = { title: '運営スタッフ', robots: { index: false, follow: false } };

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login?redirectTo=/staff');
  if (!(await canOpenStaffPage(user.id))) redirect('/');
  return <div className="mypage-font contents">{children}</div>;
}
