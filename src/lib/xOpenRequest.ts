// ★ 第2284便（2027-01-01・カッキーさん／アロマメイ様）: お店からセラピストへの「フクエックス開設のお願い」。
//   ・記録の表は x_open_requests（service_role 専用・1人1行）。pending＝お願い中／declined＝本人が「今はしない」。
//   ・開設済みかどうかはこの表に書かない（フクエックスのアカウント x_profiles があるかで分かる）。
//   ・開設は本人の任意（2026-10-14 の決まり）。お願いが届いても、アカウントが勝手に作られることはない。
//   ・メールでは知らせない（カッキーさん 1/1「今回は見送り」）。セラピストページ（/cast）の帯だけ。
// ★ ここはサーバーでもブラウザでも読める決まりごとだけを置く（DB を読む処理は actions 側）。

/** 同じ子へもう一度お願いを送れるまでの日数 */
export const X_OPEN_REQUEST_RESEND_DAYS = 7;

export type XOpenRequestState = {
  status: 'pending' | 'declined';
  requestedAt: string; // いちばん新しいお願いの日時
  respondedAt: string | null; // 「今はしない」を選んだ日時
};

/** もう一度送れるか（前のお願いから決まった日数がたったか）。お願いが無ければ送れる。 */
export function canSendXOpenRequest(req: XOpenRequestState | null, nowMs: number): boolean {
  if (!req) return true;
  const at = Date.parse(req.requestedAt);
  if (!Number.isFinite(at)) return true;
  return nowMs - at >= X_OPEN_REQUEST_RESEND_DAYS * 24 * 60 * 60 * 1000;
}

/** 表がまだ無い（SQL を流す前）ときのエラーか */
export function isXOpenRequestTableMissing(err: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!err) return false;
  return err.code === '42P01' || err.code === 'PGRST205' || /x_open_requests/.test(err.message ?? '') && /does not exist|schema cache/i.test(err.message ?? '');
}
