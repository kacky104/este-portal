// 運営スタッフが、お店のフクエックス（店舗アカウント）の設定を代わりに直すときの判定（第2153便・2026-12-20・カッキーさん）。
//
// ★ フクエックスは「ログインしている本人のアカウント」で動くので、スタッフが /x を開くとスタッフ自身のアカウントになる。
//   なので /x の画面は使わず、/mypage/fukux/settings だけで、お店のプロフィール設定だけを直せるようにする。
// ★ 通すのは、/staff からマイページに理由を選んで入っている店だけ。相手は、その店の持ち主の店舗アカウント（kind=shop）だけ。
// ★ できない：アカウントの削除・IDの変更・投稿・メッセージ・いいね・フォロー・所属の申請と解除。
// ★ 'use server' は付けない（下請け。action とページからだけ呼ぶ）。
import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { staffMayOperate } from '@/app/lib/opsStaff';
import { XPROFILE_COLUMNS, type XProfile } from '@/app/x/xProfile';

export type StaffXShop = { ownerId: string; salonName: string; profile: XProfile };

/** denied … 入っていない・時間切れ／none … お店のアカウントがまだ無い（運営が /x/admin で作る） */
export async function resolveStaffXShop(salonId: number): Promise<{ ok: true; shop: StaffXShop } | { ok: false; reason: 'denied' | 'none' | 'error' }> {
  const id = Number(salonId);
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!(await staffMayOperate(user?.id, id, 'mypage'))) return { ok: false, reason: 'denied' };
  const svc = createServiceClient();
  const salon = await svc.from('salons').select('name, owner_id').eq('id', id).maybeSingle();
  if (salon.error) return { ok: false, reason: 'error' };
  const ownerId = (salon.data?.owner_id as string | null) ?? null;
  if (!ownerId) return { ok: false, reason: 'none' };
  const prof = await svc.from('x_profiles').select(XPROFILE_COLUMNS).eq('auth_user_id', ownerId).eq('kind', 'shop').eq('status', 'approved').maybeSingle();
  if (prof.error) { console.error('[xStaff] アカウントを読めませんでした', prof.error.message); return { ok: false, reason: 'error' }; }
  if (!prof.data) return { ok: false, reason: 'none' };
  return { ok: true, shop: { ownerId, salonName: String(salon.data?.name ?? ''), profile: prof.data as unknown as XProfile } };
}
