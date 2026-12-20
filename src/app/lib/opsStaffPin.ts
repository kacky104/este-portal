// 運営スタッフが /staff に入るときの「4つの数字」（第2163便・2026-12-20・カッキーさん）。
//
// ★ 1人ずつ別。数字そのものは残さない（1人ごとの合い言葉を混ぜて scrypt で変えたものだけ・表 ops_staff_pins）。
// ★ 合っていたら、そのブラウザに印（cookie）を置き、表 ops_staff_pin_sessions に STAFF_PIN_HOURS 時間だけ覚える。印はブラウザを閉じると消える。
// ★ まちがえた回数は DB の関数 ops_staff_pin_try が数える（5回で15分止める）。
// ★ 運営本人・店舗様には聞かない。読めなかったときは「入れていない」と同じ（通さない）。
// ★ 'use server' は付けない（下請け。action とページからだけ呼ぶ）。
import { createHash, randomBytes, scryptSync } from 'node:crypto';
import { cookies } from 'next/headers';
import { createServiceClient } from '@/app/lib/supabase/service';
import { STAFF_PIN_HOURS } from '@/lib/staffPin';

const COOKIE = 'ops_staff_pin';
const sha = (v: string) => createHash('sha256').update(v).digest('hex');
export const newPinSalt = () => randomBytes(16).toString('hex');
export const hashPin = (pin: string, salt: string) => scryptSync(pin, salt, 32).toString('hex');

/** このブラウザで数字を入れてあるか。入れてあれば、いつまでか（ISO）。なければ null */
export async function staffPinExpiresAt(userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const { data, error } = await createServiceClient()
    .from('ops_staff_pin_sessions').select('expires_at')
    .eq('token_hash', sha(token)).eq('user_id', userId).gt('expires_at', new Date().toISOString()).maybeSingle();
  if (error) { console.error('[opsStaffPin] 印を読めませんでした', error.message); return null; }
  return data ? String(data.expires_at) : null;
}

/** 数字を決めてあるか。読めないときは null */
export async function hasStaffPin(userId: string): Promise<boolean | null> {
  const { data, error } = await createServiceClient().from('ops_staff_pins').select('user_id').eq('user_id', userId).maybeSingle();
  if (error) { console.error('[opsStaffPin] 数字の有無を読めませんでした', error.message); return null; }
  return !!data;
}

/** 数字が合ったあと、このブラウザに印を置く（action からだけ呼べる） */
export async function openStaffPinSession(userId: string): Promise<boolean> {
  const svc = createServiceClient();
  await svc.from('ops_staff_pin_sessions').delete().eq('user_id', userId).lt('expires_at', new Date().toISOString());
  const token = randomBytes(32).toString('hex');
  const { error } = await svc.from('ops_staff_pin_sessions').insert({
    token_hash: sha(token), user_id: userId, expires_at: new Date(Date.now() + STAFF_PIN_HOURS * 3600_000).toISOString(),
  });
  if (error) { console.error('[opsStaffPin] 印を残せませんでした', error.message); return false; }
  // ★ 期限を付けない＝ブラウザを閉じると消える
  (await cookies()).set(COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' });
  return true;
}

/** ログアウトのとき、印を消す */
export async function closeStaffPinSession(): Promise<void> {
  const store = await cookies();
  const token = store.get(COOKIE)?.value;
  if (!token) return;
  await createServiceClient().from('ops_staff_pin_sessions').delete().eq('token_hash', sha(token));
  store.delete(COOKIE);
}
