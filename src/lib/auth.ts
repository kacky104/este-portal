// メール＋パスワード認証（Supabase Auth）の薄いラッパ。
// オーナーログインで使用中のブラウザクライアントを再利用する。
// エラーは日本語メッセージに整形して返す。
import { createClient } from '@/app/lib/supabase/client';
import type { Session } from '@supabase/supabase-js';
import { isCastIdEmail } from '@/lib/castLoginId';
// ★ 第987便: 8 秒たってもブラウザから返事が無いときだけ使う、サーバーからの予備の道
import { serverSignIn, serverSignUp, serverRequestPasswordReset, serverSignOut } from '@/app/actions/authFallback';

// ★★ 第987便（2026-09-29・カッキーさん）: LINE 等のアプリ内ブラウザでは、ブラウザの supabase-js が送る前に止まることがある。
//   ふだんは今まで通りブラウザから送り、FALLBACK_MS たっても返事が無いときだけサーバーから送り直す。
//   （全部サーバーにしないのは、Supabase の「同じ IP からのログイン回数の上限」に全員まとめて掛からないようにするため）
const FALLBACK_MS = 8000;
const TIMEOUT = Symbol('timeout');
function withTimeout<T>(p: Promise<T>, ms = FALLBACK_MS): Promise<T | typeof TIMEOUT> {
  return Promise.race([p, new Promise<typeof TIMEOUT>((r) => setTimeout(() => r(TIMEOUT), ms))]);
}
const NET_ERR = '通信できませんでした。電波のよい場所で、もう一度お試しください。';

function jpAuthError(message: string): string {
  const m = (message || '').toLowerCase();
  if (m.includes('invalid login credentials')) return 'メールアドレスまたはパスワードが正しくありません。';
  if (m.includes('email not confirmed')) return 'メール確認が完了していません。届いた確認メールのリンクから登録を完了してください。';
  if (m.includes('already registered') || m.includes('already been registered') || m.includes('user already')) return 'このメールアドレスは既に登録されています。ログインをお試しください。';
  // パスワードポリシー違反（弱いパスワード）。実ポリシー＝英字＋数字を含む8文字以上。
  if (m.includes('weak password') || m.includes('password is too') || m.includes('password should') || m.includes('should contain')) {
    return 'パスワードは英字と数字を含む8文字以上で入力してください。';
  }
  if (m.includes('unable to validate email') || m.includes('invalid email')) return 'メールアドレスの形式が正しくありません。';
  if (m.includes('signups not allowed')) return '現在、新規登録は受け付けていません。';
  if (m.includes('rate limit') || m.includes('too many')) return '試行回数が多すぎます。しばらく時間をおいてからお試しください。';
  if (m.includes('email rate limit')) return 'メール送信の上限に達しました。しばらく待ってからお試しください。';
  return 'エラーが発生しました。時間をおいて再度お試しください。';
}

/**
 * 新規登録。Confirm email が ON のとき session は返らない（needsConfirm=true）。
 * next: 確認メールのリンクから着地後（/auth/callback）に遷移させたい相対パス（既定は callback の '/'）。
 *       fukuX のサインアップは next='/x/onboarding' を渡して開設フローへ戻す。会員フローは未指定で従来どおり。
 */
export async function signUpWithEmail(
  email: string,
  password: string,
  next?: string
): Promise<{ ok: boolean; needsConfirm?: boolean; alreadyRegistered?: boolean; error?: string }> {
  const supabase = createClient();
  // 確認リンクの戻り先を実行環境に合わせる（local→localhost / 本番→本番ドメイン）。
  // /auth/callback でセッション交換（exchangeCodeForSession）し、確認完了＝自動ログインにする。
  // ※ Supabase の Redirect URLs 許可リストに各オリジン（/** 付き）の登録が前提。
  const emailRedirectTo =
    typeof window !== 'undefined'
      ? `${window.location.origin}/auth/callback${next ? `?next=${encodeURIComponent(next)}` : ''}`
      : undefined;
  const r = await withTimeout(supabase.auth.signUp({
    email,
    password,
    options: emailRedirectTo ? { emailRedirectTo } : undefined,
  }));
  if (r === TIMEOUT) {
    // ★ 予備の道。★ ブラウザ側が実は届いていた場合、サーバーの登録は「登録済み」扱いで返るため、
    //   その場合も「確認メールをご確認ください」の案内にする（列挙対策の案内と同じ）。
    try {
      const f = await serverSignUp(email, password, typeof window !== 'undefined' ? window.location.origin : '', next);
      if (!f.ok) return { ok: false, error: jpAuthError(f.message) };
      return { ok: true, alreadyRegistered: false, needsConfirm: true };
    } catch {
      return { ok: false, error: NET_ERR };
    }
  }
  const { data, error } = r;
  if (error) return { ok: false, error: jpAuthError(error.message) };
  // メール確認ON＋列挙対策により、既存メールでの signUp は user は返るが identities が空配列になる。
  // これを「登録済み」とみなす（実際には確認メールは送られない）。
  const alreadyRegistered = !!data.user && (data.user.identities?.length ?? 0) === 0;
  return { ok: true, alreadyRegistered, needsConfirm: !data.session };
}

/** ログイン。 */
export async function signInWithEmail(
  email: string,
  password: string
): Promise<{ ok: boolean; error?: string }> {
  const supabase = createClient();
  const r = await withTimeout(supabase.auth.signInWithPassword({ email, password }));
  if (r === TIMEOUT) {
    // ★ 予備の道: サーバーでログイン（ログインの cookie はサーバーの返事で付く）
    try {
      const f = await serverSignIn(email, password);
      if (!f.ok) return { ok: false, error: jpAuthError(f.message) };
      // ★ ブラウザ側にも知らせる（ログイン状態の見張りを動かすため）。止まっても待たない。
      void supabase.auth.setSession({ access_token: f.accessToken, refresh_token: f.refreshToken }).catch(() => {});
      return { ok: true };
    } catch {
      return { ok: false, error: NET_ERR };
    }
  }
  if (r.error) return { ok: false, error: jpAuthError(r.error.message) };
  return { ok: true };
}

/** ログアウト。 */
export async function signOut(): Promise<void> {
  const supabase = createClient();
  const r = await withTimeout(supabase.auth.signOut().then(() => true).catch(() => false));
  // ★ 返事が無い・失敗したときはサーバーからもログアウト（cookie を消す）
  if (r !== true) {
    try { await serverSignOut(); } catch { /* 何もしない */ }
  }
}

/**
 * パスワード再設定メールの送信。
 * 戻り先は /auth/callback?next=<next>（確認メールと同じ着地ルートを共有）。
 * next の既定は会員用の /reset-password（引数なし呼び出しは従来どおりの挙動）。
 * セラピスト用は next='/cast/reset-password' を渡すことで、再設定後に /cast 系へ戻せる
 * （callback は next を汎用処理し、next が /cast 配下なら失敗時は /cast/login に誘導する）。
 * メール列挙対策のため、UI 側は結果に関わらず同じ案内を出すこと。
 */
export async function requestPasswordReset(
  email: string,
  next: string = '/reset-password'
): Promise<{ ok: boolean; error?: string }> {
  // ★ 第2079便: IDで登録したセラピスト（届かないアドレス）には再設定メールを送らない（お店が決め直す）
  if (isCastIdEmail(email)) return { ok: false, error: 'IDで登録した方は、お店にパスワードの決め直しを頼んでください。' };
  const supabase = createClient();
  const redirectTo =
    typeof window !== 'undefined'
      ? `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`
      : undefined;
  const r = await withTimeout(supabase.auth.resetPasswordForEmail(
    email,
    redirectTo ? { redirectTo } : undefined
  ));
  if (r === TIMEOUT) {
    try {
      const f = await serverRequestPasswordReset(email, typeof window !== 'undefined' ? window.location.origin : '', next);
      if (!f.ok) return { ok: false, error: jpAuthError(f.message) };
      return { ok: true };
    } catch {
      return { ok: false, error: NET_ERR };
    }
  }
  if (r.error) return { ok: false, error: jpAuthError(r.error.message) };
  return { ok: true };
}

/**
 * ログイン中（リカバリーセッション含む）のパスワード更新。
 * エラーは整形せず生の message と code を返す（呼び出し側で種類ごとに出し分けるため。
 * 汎用整形だと「現在と同じパスワード」が形式エラーに誤マッピングされる）。
 */
export async function updatePassword(
  password: string
): Promise<{ ok: boolean; error?: string; code?: string }> {
  const supabase = createClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { ok: false, error: error.message, code: (error as { code?: string }).code };
  return { ok: true };
}

/** 現在のセッション取得。 */
export async function getSession(): Promise<Session | null> {
  const supabase = createClient();
  const { data } = await supabase.auth.getSession();
  return data.session;
}

/** 認証状態の購読。返り値で解除。 */
export function onAuthChange(cb: (session: Session | null) => void): () => void {
  const supabase = createClient();
  const { data } = supabase.auth.onAuthStateChange((_event, session) => cb(session));
  return () => data.subscription.unsubscribe();
}
