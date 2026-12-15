'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { XLogo } from './XLogo';
import { ensureMyXMemberProfile } from '@/app/actions/xProfile';

// 未ログイン／未開設のユーザーがアクション（いいね・フォロー等）をしたときに出すアカウント作成モーダル。
// loggedIn=false → 新規登録／ログイン導線。loggedIn=true（＝ログイン済みだが x_profiles 未開設）→ 開設導線。
// message: 未ログイン時の案内文をアクションに合わせて差し替え可（省略時は従来文言）。
export function XAuthGateModal({
  open,
  loggedIn,
  onClose,
  message,
}: {
  open: boolean;
  loggedIn: boolean;
  onClose: () => void;
  message?: string;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-4 bg-slate-950/50 backdrop-blur-sm">
      <div className="absolute inset-0" onClick={onClose} aria-hidden />
      <div className="relative w-full max-w-sm rounded-3xl bg-[color:var(--x-surface)] shadow-2xl border border-[color:var(--x-border)] p-7">
        <button
          type="button"
          onClick={onClose}
          aria-label="閉じる"
          className="absolute top-3 right-3 w-8 h-8 rounded-full text-[color:var(--x-text-muted)] hover:bg-[color:var(--x-inset)] flex items-center justify-center"
        >
          ✕
        </button>

        <div className="text-center mb-5">
          <XLogo size="lg" />
        </div>

        {loggedIn ? (
          // ── ★★ 第2118便: ログイン済み・アカウント未開設 ──
          //   会員は、ここで裏でアカウントを作って読み込み直す（開設の画面は無い）。
          //   お店のオーナー・セラピストには作らず、それぞれの入口を案内する。
          <LoggedInStart />
        ) : (
          // ── 未ログイン ──
          <>
            <p className="text-center text-sm text-[color:var(--x-text-primary)] leading-relaxed mb-6">
              {message ?? (
                <>
                  フクエックスでいいね・フォローするには<br />
                  <strong>フクエスの会員登録（無料）</strong>が必要です。
                </>
              )}
              <br />
              新規登録、またはログインして始めましょう。
            </p>
            <div className="space-y-2.5">
              <Link
                href="/x/signup"
                className="block w-full py-3 rounded-xl text-center text-white font-bold text-sm shadow-md hover:opacity-95 transition-opacity"
                style={{ background: 'linear-gradient(100deg,#6366F1,#8B5CF6)' }}
              >
                新規登録
              </Link>
              <Link
                href="/x/login"
                className="block w-full py-3 rounded-xl text-center border border-[color:var(--x-border-strong)] text-[color:var(--x-text-secondary)] font-bold text-sm hover:border-indigo-300 hover:text-[color:var(--x-accent)] transition-colors"
              >
                ログイン
              </Link>
            </div>
          </>
        )}

        <button
          type="button"
          onClick={onClose}
          className="block w-full mt-4 text-center text-xs text-[color:var(--x-text-muted)] hover:text-[color:var(--x-text-secondary)] transition-colors"
        >
          あとで
        </button>
      </div>
    </div>
  );
}

// ★★ 第2118便（2026-12-15・カッキーさん）: フクエス会員は開設なしで使える。最初の操作でここが開き、裏で会員のアカウントを作る。
function LoggedInStart() {
  const [state, setState] = useState<{ k: 'working' } | { k: 'done' } | { k: 'owner' } | { k: 'therapist' } | { k: 'error'; msg: string }>({ k: 'working' });
  useEffect(() => {
    let alive = true;
    void ensureMyXMemberProfile().then((r) => {
      if (!alive) return;
      if (r.ok) {
        setState({ k: 'done' });
        // 自分のアカウントを読み直すため、ページごと読み込み直す（もう一度押せば、いいね・フォローができる）
        window.setTimeout(() => window.location.reload(), 1200);
      } else if (r.role === 'owner') setState({ k: 'owner' });
      else if (r.role === 'therapist') setState({ k: 'therapist' });
      else setState({ k: 'error', msg: r.error });
    });
    return () => { alive = false; };
  }, []);
  const btn = 'block w-full py-3 rounded-xl text-center text-white font-bold text-sm shadow-md hover:opacity-95 transition-opacity';
  const grad = { background: 'linear-gradient(100deg,#6366F1,#8B5CF6)' };
  if (state.k === 'working') {
    return <p className="text-center text-sm text-[color:var(--x-text-primary)] leading-relaxed mb-2">フクエックスを使う準備をしています…</p>;
  }
  if (state.k === 'done') {
    return (
      <p className="text-center text-sm text-[color:var(--x-text-primary)] leading-relaxed mb-2">
        <strong>フクエス会員</strong>として、フクエックスを使えるようになりました。<br />もう一度押してください。
      </p>
    );
  }
  if (state.k === 'owner') {
    return (
      <>
        <p className="text-center text-sm text-[color:var(--x-text-primary)] leading-relaxed mb-6">
          お店のアカウントは、<strong>運営へのお申し込み</strong>で作成します。<br />お問い合わせからご連絡ください。
        </p>
        <Link href="/contact" className={btn} style={grad}>運営に問い合わせる</Link>
      </>
    );
  }
  if (state.k === 'therapist') {
    return (
      <>
        <p className="text-center text-sm text-[color:var(--x-text-primary)] leading-relaxed mb-6">
          セラピストのアカウントは、<strong>セラピストページ</strong>からボタン1つで開設できます。
        </p>
        <Link href="/cast" className={btn} style={grad}>セラピストページへ</Link>
      </>
    );
  }
  return <p className="text-center text-sm text-rose-600 leading-relaxed mb-2">{state.msg}</p>;
}
