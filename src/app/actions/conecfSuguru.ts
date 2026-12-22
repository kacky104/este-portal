'use server';

import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { ADMIN_UUID } from '@/app/lib/admin';
import { startRelayFlow } from '@/app/lib/media/relayFlow';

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

/**
 * ★★ 第2177便（カッキーさんの決定・案A）: 保存の試し「1マス送って戻す」。★ 運営だけ。
 *   中継（VPS）からの保存が通るかを、切り替えの日より前に確かめる。
 *   いちばん先の日の空のマスを1つ選び、12:00〜18:00 を入れる → 読み直す → 出勤なしに戻す → 読み直す（lib/suguruFlow.ts）。
 *   ★ 公式サイトにその出勤が出るのは、戻すまでの1〜2分。開店前に押すこと。結果は、その店の「更新結果」に残る。
 */
export async function adminStartSuguruCellTest(input: { salonId: number }): Promise<Result<{ note: string }>> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || user.id !== ADMIN_UUID) return { ok: false, error: '運営のみ操作できます' };
  const salonId = Number(input.salonId);
  if (!Number.isInteger(salonId) || salonId <= 0) return { ok: false, error: '指定が不正です' };
  const { data: row } = await createServiceClient().from('conecf_suguru').select('admin_enabled').eq('salon_id', salonId).maybeSingle();
  if (row?.admin_enabled !== true) return { ok: false, error: '先に「公式HP（すぐるくん）：ID・パスワード登録に出す」を ON にしてください' };
  try {
    const r = await startRelayFlow({ salonId, provider: 'suguru', slot: 1, intent: 'connect_test', actor: 'shop:' + user.id, suguruCellTest: true });
    if (!r.ok) return { ok: false, error: r.note };
    return { ok: true, data: { note: r.note } };
  } catch (e) {
    console.error('[conecf] 公式HP（すぐるくん）の保存の試しを始められなかった', (e as Error).message);
    return { ok: false, error: '始められませんでした。時間をおいてお試しください' };
  }
}
