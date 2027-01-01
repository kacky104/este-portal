'use server';

import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';

// ★ 第2284便（2027-01-01・カッキーさん／アロマメイ様）: 「フクエックス開設のお願い」のセラピスト本人側。
//   ・お店から送る側は actions/castInvite.ts（sendXOpenRequests・お店の権限の確かめがそちらにあるため）。
//   ・表 x_open_requests は service_role 専用なので、ここで「ログイン中の本人のセラピスト」を確かめてから書く。
//   ・セラピストの id はブラウザから受け取らない（ログインから引く）。
// ★ 'use server' のファイルなので、async 関数だけを export する。

/** 本人が「今はしない」を選んだ。お願い中の行を「見送り」にする（帯はもう出ない・お店には「見送り」と見える）。 */
export async function declineMyXOpenRequest(): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'ログインが切れました。もう一度ログインしてください。' };
  const { data: t } = await supabase.from('therapists').select('id').eq('user_id', user.id).limit(1);
  const therapistId = t?.[0]?.id;
  if (therapistId == null) return { ok: false, error: 'セラピストページが見つかりませんでした。ページを開き直してください。' };
  const { error } = await createServiceClient()
    .from('x_open_requests')
    .update({ status: 'declined', responded_at: new Date().toISOString() })
    .eq('therapist_id', therapistId)
    .eq('status', 'pending');
  if (error) {
    console.error('[xOpenRequest] 見送りを書けなかった', error.code, error.message);
    return { ok: false, error: '保存できませんでした。もう一度押してください。' };
  }
  return { ok: true };
}
