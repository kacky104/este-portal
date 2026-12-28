import { Resend } from 'resend';

// 第2200便（2026-12-29・アロマメイ様／オイルクエスト様）: お店がセラピストページの新しいパスワードを作ったことを、ご本人へ知らせるメール。
// ★ パスワードそのものは書かない（お店から伝える）。
// ★ 例外を投げない。送れなかったときは false（パスワードはもう変わっているので、呼ぶ側で画面に出す）。
export async function sendCastPasswordChangedMail(input: { to: string; salonName: string }): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error('[castPasswordMail] RESEND_API_KEY 未設定のため送信スキップ');
    return false;
  }
  const text = [
    `${input.salonName} が、あなたのページにログインするための新しいパスワードを作りました。`,
    'これまでのパスワードは使えません。新しいパスワードは、お店からお伝えします。',
    '',
    'ログイン',
    'https://fukues.com/cast/login',
    '',
    '自分で決めたパスワードに変えたいときは、こちらから変えられます。',
    'https://fukues.com/cast/forgot-password',
    '',
    '心当たりがないときは、上のページでパスワードを変えて、お店に確かめてください。',
    '',
    'フクエス運営事務局',
  ].join('\n');
  try {
    const { error } = await new Resend(apiKey).emails.send({
      from: 'フクエス運営事務局 <unei@send.fukues.com>',
      to: input.to,
      subject: '【フクエス】新しいパスワードが作られました',
      text,
    });
    if (error) { console.error('[castPasswordMail] 送信失敗:', error); return false; }
    return true;
  } catch (e) {
    console.error('[castPasswordMail] 送信エラー:', e);
    return false;
  }
}
