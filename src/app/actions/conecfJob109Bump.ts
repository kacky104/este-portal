'use server';

import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { ADMIN_UUID } from '@/app/lib/admin';
import { getCalendarDateJST } from '@/lib/dutyStatus';
import { isConecfStopped, CONECF_STOPPED_MESSAGE } from '@/lib/setPlan';
import { startRelayFlow } from '@/app/lib/media/relayFlow';
import { operatorActingSalonId, scopeConecfSalon } from '@/app/lib/conecf/actingSalon';
import { sanitizeJob109Times } from '@/lib/job109Bump';

// はじめての風俗アルバイト（www.fuzoku-job109.com）の上位表示ボタンの受け口（第2073便・2026-12-02・カッキーさん）。
// ★ 運営が /admin で ON（admin_enabled）にした店だけ、コネックエフに出る。店舗様は自動の ON/OFF・時刻と「今すぐ押す」。
// ★ 表は conecf_job109_bump（追加SQL_第2073便）。★ 押すのは中継の流れ（lib/job109BumpFlow.ts）。周は /api/admin/ekichika-bump。

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

async function resolve(write: boolean) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, error: 'ログインが必要です' };
  const svc = createServiceClient();
  const actingId = await operatorActingSalonId(user.id);
  const { data: salon } = await scopeConecfSalon(svc.from('salons').select('id, conecf_enabled_at, crm_until'), user.id, actingId)
    .limit(1).maybeSingle();
  if (!salon) return { ok: false as const, error: '店舗情報が見つかりません' };
  if (write && !salon.conecf_enabled_at) return { ok: false as const, error: '保存するには、ホームで「コネックエフに切り替える」を押してください' };
  if (write && isConecfStopped({ conecfEnabledAt: salon.conecf_enabled_at as string | null, crmUntil: (salon.crm_until as string | null) ?? null }, getCalendarDateJST())) {
    return { ok: false as const, error: CONECF_STOPPED_MESSAGE };
  }
  return { ok: true as const, svc, salonId: Number(salon.id), userId: user.id };
}

async function requireAdmin(): Promise<boolean> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return !!user && user.id === ADMIN_UUID;
}

const NOT_OPEN = 'はじめての風俗アルバイトの上位表示は使えるようになっていません。運営事務局までご連絡ください';

export type ConecfJob109Bump = {
  auto: boolean; timesMin: number[];
  readAt: string | null; lastAt: string | null; lastOutcome: string | null; lastRemaining: number | null;
  /** はじめての風俗アルバイトの ID・パスワードが登録されているか（無ければ画面で「ID・パスワード登録」へ案内する） */
  hasLogin: boolean;
};

export async function getConecfJob109Bump(): Promise<Result<ConecfJob109Bump | null>> {
  const r = await resolve(false);
  if (!r.ok) return r;
  const { data: x, error } = await r.svc.from('conecf_job109_bump')
    .select('auto, times_min, read_at, last_at, last_outcome, last_remaining')
    .eq('salon_id', r.salonId).eq('admin_enabled', true).maybeSingle();
  if (error || !x) return { ok: true, data: null };
  const { data: cred } = await r.svc.from('salon_media_credentials').select('slot').eq('salon_id', r.salonId).eq('provider', 'job109').eq('slot', 1).maybeSingle();
  return {
    ok: true,
    data: {
      auto: x.auto === true,
      timesMin: sanitizeJob109Times(x.times_min),
      readAt: (x.read_at as string | null) ?? null, lastAt: (x.last_at as string | null) ?? null,
      lastOutcome: (x.last_outcome as string | null) ?? null,
      lastRemaining: x.last_remaining == null ? null : Number(x.last_remaining),
      hasLogin: !!cred,
    },
  };
}

export async function saveConecfJob109Bump(input: { auto: boolean; timesMin: number[] }): Promise<Result<null>> {
  const r = await resolve(true);
  if (!r.ok) return r;
  const times = sanitizeJob109Times(input.timesMin);
  if (input.auto === true && times.length === 0) return { ok: false, error: '押す時刻を1つ以上入れてください' };
  const { data: cur } = await r.svc.from('conecf_job109_bump').select('salon_id').eq('salon_id', r.salonId).eq('admin_enabled', true).maybeSingle();
  if (!cur) return { ok: false, error: NOT_OPEN };
  const { error } = await r.svc.from('conecf_job109_bump')
    .update({ auto: input.auto === true, times_min: times, updated_at: new Date().toISOString() })
    .eq('salon_id', r.salonId).eq('admin_enabled', true);
  if (error) return { ok: false, error: '保存できませんでした。時間をおいてお試しください' };
  return { ok: true, data: null };
}

/** ★ いま1回押す（残りが0なら押さない・前に押してから10分以内なら押さない。どちらも相手の画面で確かめてから） */
export async function runConecfJob109BumpNow(): Promise<Result<{ note: string }>> {
  const r = await resolve(true);
  if (!r.ok) return r;
  const { data: row } = await r.svc.from('conecf_job109_bump').select('read_at').eq('salon_id', r.salonId).eq('admin_enabled', true).maybeSingle();
  if (!row) return { ok: false, error: NOT_OPEN };
  if (row.read_at && Date.now() - Date.parse(String(row.read_at)) < 2 * 60000) return { ok: false, error: 'いま押しているところです。2分ほどおいてください' };
  await r.svc.from('conecf_job109_bump').update({ read_at: new Date().toISOString() }).eq('salon_id', r.salonId);
  try {
    const f = await startRelayFlow({
      salonId: r.salonId, provider: 'job109', slot: 1, intent: 'bump_push', actor: 'shop:' + r.userId,
      job109Bump: { force: true },
    });
    if (!f.ok) {
      await r.svc.from('conecf_job109_bump').update({ read_at: (row.read_at as string | null) ?? null }).eq('salon_id', r.salonId);
      return { ok: false, error: f.note };
    }
    return { ok: true, data: { note: f.note } };
  } catch (e) {
    console.error('[conecf] はじめての風俗アルバイトの上位表示を始められなかった', (e as Error).message);
    return { ok: false, error: '始められませんでした。時間をおいてお試しください' };
  }
}

// ── 運営 ──
export async function adminGetJob109Bump(salonId: number): Promise<Result<{ enabled: boolean }>> {
  if (!(await requireAdmin())) return { ok: false, error: '運営のみ操作できます' };
  const { data, error } = await createServiceClient().from('conecf_job109_bump').select('admin_enabled').eq('salon_id', Number(salonId)).maybeSingle();
  if (error) return { ok: false, error: '読めませんでした（追加SQL_第2073便は流しましたか？）: ' + error.message };
  return { ok: true, data: { enabled: data?.admin_enabled === true } };
}

export async function adminSetJob109Bump(input: { salonId: number; enabled: boolean }): Promise<Result<null>> {
  if (!(await requireAdmin())) return { ok: false, error: '運営のみ操作できます' };
  const salonId = Number(input.salonId);
  if (!Number.isInteger(salonId) || salonId <= 0) return { ok: false, error: '指定が不正です' };
  const svc = createServiceClient();
  const { data: cur } = await svc.from('conecf_job109_bump').select('salon_id').eq('salon_id', salonId).maybeSingle();
  const res = cur
    ? await svc.from('conecf_job109_bump').update({ admin_enabled: input.enabled === true, ...(input.enabled ? {} : { auto: false }), updated_at: new Date().toISOString() }).eq('salon_id', salonId)
    : await svc.from('conecf_job109_bump').insert({ salon_id: salonId, admin_enabled: input.enabled === true });
  if (res.error) return { ok: false, error: '保存できませんでした: ' + res.error.message };
  return { ok: true, data: null };
}
