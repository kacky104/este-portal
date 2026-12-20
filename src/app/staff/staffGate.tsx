// /staff のページを開く前の確かめ（第2163便で page.tsx・billing/page.tsx から1か所にまとめた）。
// ★ ログイン → 名簿 → 4つの数字 の順。ok のときだけ中身を読んでよい。運営本人には数字を聞かない。
import type { ReactNode } from 'react';
import { createClient } from '@/app/lib/supabase/server';
import { ADMIN_UUID } from '@/app/lib/admin';
import { readOpsStaffHidden } from '@/app/lib/opsStaff';
import { hasStaffPin, staffPinExpiresAt } from '@/app/lib/opsStaffPin';
import type { OpsStaffItem } from '@/lib/opsStaffItems';
import { StaffPinGate } from './StaffPinGate';
import { staffSections, type StaffSection } from './staffNav';

export type StaffGate =
  | { ok: true; isAdmin: boolean; hidden: OpsStaffItem[]; sections: StaffSection[]; pinUntil: string | null }
  | { ok: false; view: ReactNode };

export async function staffGate(): Promise<StaffGate> {
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user) return { ok: false, view: null };
  if (user.id === ADMIN_UUID) return { ok: true, isAdmin: true, hidden: [], sections: staffSections([]), pinUntil: null };
  const hidden = await readOpsStaffHidden(user.id);
  if (hidden === null) return { ok: false, view: null };
  const pinUntil = await staffPinExpiresAt(user.id);
  if (!pinUntil) {
    const has = await hasStaffPin(user.id);
    return {
      ok: false,
      view: has === null
        ? <p className="px-4 py-20 text-center text-[15px] text-slate-600">読み込めませんでした。時間をおいて、画面を更新してください。</p>
        : <StaffPinGate key={has ? 'enter' : 'set'} mode={has ? 'enter' : 'set'} />,
    };
  }
  return { ok: true, isAdmin: false, hidden, sections: staffSections(hidden), pinUntil };
}
