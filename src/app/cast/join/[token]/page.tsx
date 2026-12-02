'use client';

import { CAST_EMAIL_NOTE } from '@/lib/castInviteNote';
import Image from 'next/image';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { acceptCastInviteLink, acceptCastInviteLinkWithId, getCastInviteLinkInfo } from '@/app/actions/castInvite';
import { CAST_ID_HINT, castIdToEmail, normalizeCastLoginId, validateCastLoginId } from '@/lib/castLoginId';
import { PASSWORD_HINT, validatePassword } from '@/lib/password';
import { signInWithEmail } from '@/lib/auth';
import { CAST_LINK_BONUS } from '@/lib/rankingPoints';
import { suggestEmailFix } from '@/lib/emailTypo';

// ★ 第887便（カッキーさん）: 「リンク・QRで招待」の着地ページ。
// ★ セラピスト本人が自分のメールを入れる → 今までと同じ招待メールが届く → メールのリンクからパスワードを決めて連携。
// ★ ログイン不要（リンクを持っている人＝本人）。★ リンクは7日間・1回だけ（判断はサーバー: acceptCastInviteLink）。

type Info = { therapistName: string; salonName: string };

export default function CastJoinPage() {
  const params = useParams<{ token: string }>();
  const token = String(params?.token ?? '');
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ email: string; warning?: string } | null>(null);
  const [formError, setFormError] = useState('');
  // ★ 第1780便（カッキーさん）: @ のあとの打ち間違い（cloud.com など）の確かめ。okFor＝「このまま送る」を押したアドレス
  const [fix, setFix] = useState<string | null>(null);
  const [okFor, setOkFor] = useState('');
  // ★ 第2079便（カッキーさん・コネクト様）: メールの代わりに「自由なID」でも登録できる。ID は その場でアカウントを作って連携（メールは飛ばない）
  const [mode, setMode] = useState<'email' | 'id'>('email');
  const [loginId, setLoginId] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [idDone, setIdDone] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getCastInviteLinkInfo({ token }).then((r) => {
      if (!alive) return;
      if (r.ok) setInfo({ therapistName: r.therapistName, salonName: r.salonName });
      else setError(r.error);
    }).catch(() => { if (alive) setError('読み込めませんでした。時間をおいて開き直してください。'); });
    return () => { alive = false; };
  }, [token]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const v = email.trim();
    if (!v) { setFormError('メールアドレスを入れてください'); return; }
    const sug = suggestEmailFix(v);
    if (sug && okFor !== v) { setFix(sug); return; }
    setFix(null);
    setBusy(true);
    const r = await acceptCastInviteLink({ token, email: v });
    setBusy(false);
    if (!r.ok) { setFormError(r.error); return; }
    setDone({ email: v, warning: r.warning });
  };

  const submitId = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    const idErr = validateCastLoginId(loginId);
    if (idErr) { setFormError(idErr); return; }
    const pwErr = validatePassword(pw);
    if (pwErr) { setFormError(pwErr); return; }
    if (pw !== pw2) { setFormError('パスワードが2回とも同じになっていません。'); return; }
    setBusy(true);
    const r = await acceptCastInviteLinkWithId({ token, loginId, password: pw });
    if (!r.ok) { setBusy(false); setFormError(r.error); return; }
    // ★ そのままログインしてセラピストページへ（★ 入れなかったときはIDを見せてログイン画面へ案内）
    const li = await signInWithEmail(castIdToEmail(r.loginId), pw).catch(() => ({ ok: false }));
    if (li.ok) { window.location.assign('/cast'); return; }
    setBusy(false);
    setIdDone(r.loginId);
  };

  const INPUT_CLS = 'w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-pink-400 focus:border-transparent transition';
  const modeTabs = (
    <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
      {([['email', 'メールで登録'], ['id', 'IDで登録']] as const).map(([k, label]) => (
        <button key={k} type="button" onClick={() => { setMode(k); setFormError(''); }}
          className={`py-2 rounded-md text-[13px] font-bold transition ${mode === k ? 'bg-white text-pink-600 shadow-sm' : 'text-slate-500'}`}>
          {label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <Image src="/logo.png" alt="フクエス" width={48} height={48} priority className="w-12 h-12 mx-auto mb-4" />
          <h1 className="text-xl font-bold text-slate-900">セラピストページ連携</h1>
          <p className="text-sm text-slate-500 mt-1">フクエス セラピスト専用ページ</p>
        </div>

        {error ? (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 space-y-4 text-center">
            <p className="text-sm text-slate-700 leading-relaxed">{error}</p>
            <Link href="/cast/login" className="inline-block text-sm text-pink-600 font-medium hover:underline">セラピストログインへ</Link>
          </div>
        ) : !info ? (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 text-center text-sm text-slate-400">読み込み中…</div>
        ) : done ? (
          done.warning ? (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 space-y-4 text-center">
              <p className="text-sm text-slate-700 leading-relaxed">
                <b>{done.email}</b> はすでにフクエスに登録されています。
                セラピストログインから、このメールアドレスでログインすると連携されます。
              </p>
              <Link href="/cast/login" className="block w-full py-2.5 rounded-lg bg-pink-600 text-white text-sm font-semibold hover:bg-pink-700">
                セラピストログインへ
              </Link>
              {/* ★ 第962便: 招待メールは開いたがパスワードを決められなかった方（アカウントだけできている）はログインできないので、ここから設定する */}
              <p className="text-[12px] text-slate-500 leading-relaxed">
                パスワードをまだ決めていない方は、
                <Link href="/cast/forgot-password" className="text-pink-600 underline">パスワードを忘れた方</Link>
                から、メールで設定してください。
              </p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 space-y-3 text-center">
              <p className="text-sm font-bold text-slate-800">招待メールを送りました</p>
              <p className="text-sm text-slate-600 leading-relaxed">
                <b>{done.email}</b> に届いたメールのリンクを開き、パスワードを決めると連携が完了します。
              </p>
              <p className="text-xs text-slate-400 leading-relaxed">メールが見当たらないときは、迷惑メールのフォルダも確認してください。</p>
            </div>
          )
        ) : idDone ? (
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 space-y-4 text-center">
            <p className="text-sm font-bold text-slate-800">登録できました</p>
            <p className="text-sm text-slate-600 leading-relaxed">
              ID <b className="break-all">{idDone}</b> と、決めたパスワードでログインしてください。
            </p>
            <Link href="/cast/login" className="block w-full py-2.5 rounded-lg bg-pink-600 text-white text-sm font-semibold hover:bg-pink-700">
              セラピストログインへ
            </Link>
          </div>
        ) : mode === 'id' ? (
          <form onSubmit={submitId} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 space-y-5">
            <p className="text-sm text-slate-700 leading-relaxed">
              <b>{info.salonName || 'お店'}</b> の <b>{info.therapistName || 'セラピスト'}</b> さんとして、セラピストページと連携します。
            </p>
            {modeTabs}
            <div>
              <label htmlFor="cast-join-id" className="block text-sm font-medium text-slate-700 mb-1.5">ID（ご自分で決めてください）</label>
              <input id="cast-join-id" type="text" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username"
                value={loginId} onChange={(e) => setLoginId(e.target.value)} placeholder="例）nana123" className={INPUT_CLS} />
              <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">{CAST_ID_HINT}。大文字・小文字は同じIDになります。{loginId.trim() && !validateCastLoginId(loginId) ? `（ログインID：${normalizeCastLoginId(loginId)}）` : ''}</p>
            </div>
            <div>
              <label htmlFor="cast-join-pw" className="block text-sm font-medium text-slate-700 mb-1.5">パスワード</label>
              <input id="cast-join-pw" type={showPw ? 'text' : 'password'} autoComplete="new-password"
                value={pw} onChange={(e) => setPw(e.target.value)} className={INPUT_CLS} />
              <input aria-label="パスワード（確認）" type={showPw ? 'text' : 'password'} autoComplete="new-password"
                value={pw2} onChange={(e) => setPw2(e.target.value)} placeholder="もう一度" className={`${INPUT_CLS} mt-2`} />
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <p className="text-[11px] text-slate-400">{PASSWORD_HINT}</p>
                <button type="button" onClick={() => setShowPw((v) => !v)} className="text-[11px] text-pink-600 font-medium">{showPw ? '隠す' : '表示する'}</button>
              </div>
            </div>
            <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-[12px] leading-relaxed text-slate-600">
              メールアドレスは要りません。パスワードを忘れたときは、お店に決め直してもらえます。連携すると、セラピストランキングに毎週+{CAST_LINK_BONUS}ポイント加点されます。
            </p>
            {formError && <p className="text-sm text-red-500 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{formError}</p>}
            <button type="submit" disabled={busy}
              className="w-full py-2.5 rounded-lg bg-pink-600 text-white text-sm font-semibold hover:bg-pink-700 disabled:opacity-60 transition">
              {busy ? '登録しています…' : 'このIDで登録する'}
            </button>
          </form>
        ) : (
          <form onSubmit={submit} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-8 space-y-5">
            <p className="text-sm text-slate-700 leading-relaxed">
              <b>{info.salonName || 'お店'}</b> の <b>{info.therapistName || 'セラピスト'}</b> さんとして、セラピストページと連携します。
            </p>
            {modeTabs}
            <div>
              <label htmlFor="cast-join-email" className="block text-sm font-medium text-slate-700 mb-1.5">メールアドレス</label>
              <input
                id="cast-join-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                value={email}
                onChange={(e) => { setEmail(e.target.value); setFix(null); }}
                placeholder="example@mail.com"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-pink-400 focus:border-transparent transition"
              />
              {/* ★ 第1094便（カッキーさん）: ランキングの加点は、目立たせずにこの注意書きの続きに書く（数字は src/lib/rankingPoints.ts＝計算と同じ） */}
              <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">ご自分で確認できるメールアドレスを入れてください。招待メールが届きます。連携すると、セラピストランキングに毎週+{CAST_LINK_BONUS}ポイント加点されます。</p>
              {/* ★ 第1468便（カッキーさん）: 安心して登録してもらうための一文（lib/castInviteNote.ts） */}
              <p className="mt-3 flex gap-2 rounded-lg border border-emerald-100 bg-emerald-50 px-3 py-2.5 text-[12px] leading-relaxed text-emerald-800">
                <span aria-hidden className="flex-none">🔒</span>
                <span>{CAST_EMAIL_NOTE}</span>
              </p>
            </div>
            {fix && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 space-y-2">
                <p className="text-sm text-amber-900 leading-relaxed">
                  <b className="break-all">{fix}</b> ではありませんか？<br />
                  <span className="text-[12px]">@ のあとが違うと、招待メールが届きません。</span>
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => { setEmail(fix); setFix(null); }}
                    className="py-2 rounded-lg bg-pink-600 text-white text-[13px] font-bold">これに直す</button>
                  <button type="button" onClick={() => { setOkFor(email.trim()); setFix(null); }}
                    className="py-2 rounded-lg border border-slate-300 bg-white text-slate-600 text-[13px] font-bold">このままでよい</button>
                </div>
              </div>
            )}
            {formError && <p className="text-sm text-red-500 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{formError}</p>}
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-lg bg-pink-600 text-white text-sm font-semibold hover:bg-pink-700 disabled:opacity-60 transition"
            >
              {busy ? '送っています…' : '招待メールを受け取る'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
