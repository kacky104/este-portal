'use server';

import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { ADMIN_UUID } from '@/app/lib/admin';

// 公式HP（すぐるくん）の連携を、どの店に出すか（第2173便・2026-12-22・カッキーさん）。
// ★ エステ魂オプションと同じ考え方：運営が /admin で ON にした店だけ、コネックエフの「ID・パスワード登録」に出す。
// ★ 表は conecf_suguru（追加SQL_第2173便）。1店 = 1行。
// ★ この便では出す／出さないだけ。送る仕組み（ログイン・出勤）は次の便から。

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

async function requireAdmin(): Promise<boolean> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return !!user && user.id === ADMIN_UUID;
}

export async function adminGetSuguru(salonId: number): Promise<Result<{ enabled: boolean }>> {
  if (!(await requireAdmin())) return { ok: false, error: '運営のみ操作できます' };
  const { data, error } = await createServiceClient().from('conecf_suguru').select('admin_enabled').eq('salon_id', Number(salonId)).maybeSingle();
  if (error) return { ok: false, error: '読めませんでした（追加SQL_第2173便は流しましたか？）: ' + error.message };
  return { ok: true, data: { enabled: data?.admin_enabled === true } };
}

export async function adminSetSuguru(input: { salonId: number; enabled: boolean }): Promise<Result<null>> {
  if (!(await requireAdmin())) return { ok: false, error: '運営のみ操作できます' };
  const salonId = Number(input.salonId);
  if (!Number.isInteger(salonId) || salonId <= 0) return { ok: false, error: '指定が不正です' };
  const svc = createServiceClient();
  const { error } = await svc.from('conecf_suguru')
    .upsert({ salon_id: salonId, admin_enabled: input.enabled === true, updated_at: new Date().toISOString() }, { onConflict: 'salon_id' });
  if (error) return { ok: false, error: '保存できませんでした: ' + error.message };
  return { ok: true, data: null };
}
