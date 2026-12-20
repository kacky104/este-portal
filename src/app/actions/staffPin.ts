'use server';

// 運営スタッフの「4つの数字」を決める・入れる（第2163便・2026-12-20・カッキーさん）。判定は lib/opsStaffPin.ts。
// ★ 相手はログイン中の本人だけ（番号は受け取らない）。数字はログに出さない。
import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { isActiveOpsStaff } from '@/app/lib/opsStaff';
import { closeStaffPinSession, hashPin, newPinSalt, openStaffPinSession } from '@/app/lib/opsStaffPin';
import { isPinFormat, isWeakPin } from '@/lib/staffPin';

type Result = { ok: true } | { ok: false; error: string };
const FAILED: Result = { ok: false, error: 'うまくいきませんでした。時間をおいて、もう一度お試しください。' };

async function staffUserId(): Promise<string | null> {
  const { data: { user } } = await (await createClient()).auth.getUser();
  return user && (await isActiveOpsStaff(user.id)) ? user.id : null;
}

/** 初めての人（またはリセットのあと）が数字を決める。★ もう決めてある人は変えられない（リセットは運営本人だけ） */
export async function setMyStaffPin(pin: string): Promise<Result> {
  const userId = await staffUserId();
  if (!userId) return { ok: false, error: '運営スタッフ専用です。ログインし直してください。' };
  const v = String(pin ?? '');
  if (!isPinFormat(v)) return { ok: false, error: '数字を4つ入れてください' };
  if (isWeakPin(v)) return { ok: false, error: '0000 や 1234 のような数字は使えません。別の数字にしてください' };
  const salt = newPinSalt();
  const { error } = await createServiceClient().from('ops_staff_pins').insert({ user_id: userId, salt, pin_hash: hashPin(v, salt) });
  if (error) {
    if (error.code === '23505') return { ok: false, error: 'すでに決めてあります。画面を更新して、決めた数字を入れてください。' };
    console.error('[staffPin] 決められませんでした', error.code, error.message);
    return FAILED;
  }
  return (await openStaffPinSession(userId)) ? { ok: true } : FAILED;
}

export async function enterMyStaffPin(pin: string): Promise<Result> {
  const userId = await staffUserId();
  if (!userId) return { ok: false, error: '運営スタッフ専用です。ログインし直してください。' };
  const v = String(pin ?? '');
  if (!isPinFormat(v)) return { ok: false, error: '数字を4つ入れてください' };
  const svc = createServiceClient();
  const { data: row, error: rErr } = await svc.from('ops_staff_pins').select('salt').eq('user_id', userId).maybeSingle();
  if (rErr) return FAILED;
  if (!row) return { ok: false, error: '数字がリセットされています。画面を更新して、決め直してください。' };
  const { data, error } = await svc.rpc('ops_staff_pin_try', { p_user_id: userId, p_hash: hashPin(v, String(row.salt)) });
  const r = (Array.isArray(data) ? data[0] : data) as { result?: string; tries_left?: number; until?: string | null } | null;
  if (error || !r) { console.error('[staffPin] 確かめられませんでした', error?.message); return FAILED; }
  if (r.result === 'ok') return (await openStaffPinSession(userId)) ? { ok: true } : FAILED;
  if (r.result === 'locked') {
    const at = r.until ? new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: 'numeric', minute: '2-digit' }).format(new Date(r.until)) : '';
    return { ok: false, error: `5回まちがえたので、${at ? `${at} まで` : 'しばらく'}入れません。忘れたときは、運営の責任者にリセットを頼んでください。` };
  }
  if (r.result === 'none') return { ok: false, error: '数字がリセットされています。画面を更新して、決め直してください。' };
  return { ok: false, error: `数字がちがいます（あと${r.tries_left ?? 0}回まちがえると、15分入れません）` };
}

/** ログアウトの前に呼ぶ。次にログインしたとき、また数字を聞く */
export async function forgetStaffPinHere(): Promise<void> {
  await closeStaffPinSession();
}
