'use server';

import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { ADMIN_UUID } from '@/app/lib/admin';
import { isOpsStopLevel, type OpsStopLevel } from '@/lib/opsStop';

// 店舗の利用の停止（第2217便・2026-12-31・カッキーさん）。★ 運営本人だけ。service role で読み書きする。
//   止める＝salon_ops_stops に1行足す／戻す＝その行に released_at を入れる（履歴として残る）。
//   ★ 今回の画面から入れるのは第1段階（'ops'＝操作を止める）だけ。第2段階（'ended'）は第2219便。
//   ★ 'use server' のファイルなので、async 関数以外を export しない。

type Err = { ok: false; error: string };

export type OpsStopAdminRow = {
  id: number; salonId: number; level: OpsStopLevel; note: string; stoppedAt: string; releasedAt: string | null;
};

async function requireRoot(): Promise<{ ok: true; userId: string } | Err> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'ログインが必要です' };
  if (user.id !== ADMIN_UUID) return { ok: false, error: '管理者専用です' };
  return { ok: true, userId: user.id };
}

const SELECT = 'id, salon_id, level, note, stopped_at, released_at';

function toRow(r: Record<string, unknown>): OpsStopAdminRow | null {
  if (!isOpsStopLevel(r.level)) return null;
  return {
    id: Number(r.id),
    salonId: Number(r.salon_id),
    level: r.level,
    note: (r.note as string | null) ?? '',
    stoppedAt: String(r.stopped_at),
    releasedAt: (r.released_at as string | null) ?? null,
  };
}

function missingTable(message: string): boolean {
  return /salon_ops_stops/.test(message) && /does not exist|schema cache|Could not find/i.test(message);
}

/** いま止めている店の一覧（掲載店舗一覧の札に使う） */
export async function listActiveOpsStops(): Promise<{ ok: true; data: OpsStopAdminRow[] } | Err> {
  const auth = await requireRoot();
  if (!auth.ok) return auth;
  const { data, error } = await createServiceClient()
    .from('salon_ops_stops').select(SELECT).is('released_at', null).order('stopped_at', { ascending: false }).limit(1000);
  if (error) return missingTable(error.message) ? { ok: true, data: [] } : { ok: false, error: `読み込めませんでした（${error.message}）` };
  return { ok: true, data: (data ?? []).map((r) => toRow(r as Record<string, unknown>)).filter((r): r is OpsStopAdminRow => r !== null) };
}

/** 1店の、いまの状態と履歴（新しい順・20件まで） */
export async function getSalonOpsStops(salonId: number): Promise<{ ok: true; ready: boolean; data: OpsStopAdminRow[] } | Err> {
  const auth = await requireRoot();
  if (!auth.ok) return auth;
  if (!Number.isInteger(salonId) || salonId <= 0) return { ok: false, error: '店舗が不正です' };
  const { data, error } = await createServiceClient()
    .from('salon_ops_stops').select(SELECT).eq('salon_id', salonId).order('stopped_at', { ascending: false }).limit(20);
  if (error) return missingTable(error.message) ? { ok: true, ready: false, data: [] } : { ok: false, error: `読み込めませんでした（${error.message}）` };
  return { ok: true, ready: true, data: (data ?? []).map((r) => toRow(r as Record<string, unknown>)).filter((r): r is OpsStopAdminRow => r !== null) };
}

/** 止める。★ すでに止めている店は断る（段階を変えるときは、いったん戻してから） */
export async function stopSalonOps(input: { salonId: number; note?: string }): Promise<{ ok: true } | Err> {
  const auth = await requireRoot();
  if (!auth.ok) return auth;
  const salonId = Number(input.salonId);
  if (!Number.isInteger(salonId) || salonId <= 0) return { ok: false, error: '店舗が不正です' };
  const note = String(input.note ?? '').trim().slice(0, 500);
  const svc = createServiceClient();
  const { data: salon, error: salonErr } = await svc.from('salons').select('id').eq('id', salonId).maybeSingle();
  if (salonErr || !salon) return { ok: false, error: '店舗が見つかりません' };
  const { data: cur, error: curErr } = await svc.from('salon_ops_stops').select('id').eq('salon_id', salonId).is('released_at', null).limit(1).maybeSingle();
  if (curErr) return { ok: false, error: missingTable(curErr.message) ? '先に SQL（追加SQL_第2217便）を流してください' : `読み込めませんでした（${curErr.message}）` };
  if (cur) return { ok: false, error: 'この店舗は、すでに止めています' };
  const { error } = await svc.from('salon_ops_stops').insert({ salon_id: salonId, level: 'ops', note: note || null, stopped_by: auth.userId });
  if (error) return { ok: false, error: `止められませんでした（${error.message}）` };
  return { ok: true };
}

/** 元に戻す */
export async function releaseSalonOps(input: { salonId: number }): Promise<{ ok: true } | Err> {
  const auth = await requireRoot();
  if (!auth.ok) return auth;
  const salonId = Number(input.salonId);
  if (!Number.isInteger(salonId) || salonId <= 0) return { ok: false, error: '店舗が不正です' };
  const { data, error } = await createServiceClient()
    .from('salon_ops_stops')
    .update({ released_at: new Date().toISOString(), released_by: auth.userId })
    .eq('salon_id', salonId).is('released_at', null).select('id');
  if (error) return { ok: false, error: `戻せませんでした（${error.message}）` };
  if (!data || data.length === 0) return { ok: false, error: 'この店舗は止めていません' };
  return { ok: true };
}
