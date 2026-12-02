// ★ 第2079便（カッキーさん・コネクト様）: セラピストページ（/cast）を「メールアドレスの代わりに自由なID」でも登録・ログインできるようにする。
// ★ しくみ: ID は Supabase の Auth に「ID@cast-id.fukues.com」（★ 届かない・使わないアドレス）として登録する。
//   - 登録はサーバーで admin.createUser（email_confirm 済み）＝確認メールは飛ばない。
//   - ログイン欄に @ の無い文字を入れたら、この形に直してログインする。
//   - このドメインには招待メール・パスワード再設定メールを送らない（★ 送ると戻ってくるだけ）。パスワードはお店が決め直す。
// ★ 純粋な関数だけ（ブラウザ・サーバーの両方から使う）。

export const CAST_ID_DOMAIN = 'cast-id.fukues.com';
export const CAST_ID_HINT = '半角の英字・数字（4〜30文字。- _ . も使えます）';
export const CAST_ID_ERROR = 'IDは半角の英字・数字で4〜30文字にしてください（- _ . も使えます。最初の文字は英字か数字）。';

/** 前後の空白を取り、小文字にする（★ 大文字・小文字は同じIDとして扱う）。 */
export function normalizeCastLoginId(raw: string): string {
  return String(raw ?? '').trim().toLowerCase();
}

/** 使えるIDなら null、だめならエラー文言。 */
export function validateCastLoginId(raw: string): string | null {
  const id = normalizeCastLoginId(raw);
  if (!/^[a-z0-9][a-z0-9._-]{3,29}$/.test(id)) return CAST_ID_ERROR;
  if (/\.\./.test(id) || id.endsWith('.')) return CAST_ID_ERROR;
  return null;
}

export function castIdToEmail(raw: string): string {
  return `${normalizeCastLoginId(raw)}@${CAST_ID_DOMAIN}`;
}

export function isCastIdEmail(email: string | null | undefined): boolean {
  return String(email ?? '').trim().toLowerCase().endsWith(`@${CAST_ID_DOMAIN}`);
}

/** ID のアカウントなら ID を、そうでなければ null。 */
export function castIdFromEmail(email: string | null | undefined): string | null {
  const s = String(email ?? '').trim().toLowerCase();
  return isCastIdEmail(s) ? s.slice(0, s.length - CAST_ID_DOMAIN.length - 1) : null;
}

/** ログイン欄の入力（メールでもIDでも）を、ログインに使うメールアドレスに直す。 */
export function toCastLoginEmail(input: string): string {
  const s = String(input ?? '').trim();
  return s.includes('@') ? s : castIdToEmail(s);
}

/** お店が決め直すときの新しいパスワード（英字＋数字の10文字。見間違えやすい文字は使わない）。 */
export function makeCastTempPassword(rand: (n: number) => number): string {
  const letters = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const all = letters + digits;
  const out: string[] = [];
  for (let i = 0; i < 10; i++) out.push(all[rand(all.length)]);
  out[rand(5)] = letters[rand(letters.length)];
  out[5 + rand(5)] = digits[rand(digits.length)];
  return out.join('');
}
