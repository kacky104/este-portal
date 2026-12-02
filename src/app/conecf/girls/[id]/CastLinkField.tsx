'use client';

import { conecfConfirm } from '@/app/conecf/ConecfConfirm';
import { suggestEmailFix } from '@/lib/emailTypo';
import { useCallback, useState, type ReactNode } from 'react';
import { useLoadOnMount } from '../../conecfClientUtil';
import { CastInviteLinkButton } from '@/app/components/CastInviteLinkButton';
import {
  getCastLinkStatus, inviteCast, resendCastInvite, cancelCastInvite, unlinkCast, resetCastIdPassword,
} from '@/app/actions/castInvite';
import { castIdFromEmail } from '@/lib/castLoginId';

// ★ 第868便（カッキーさん）: コネックエフのセラピスト編集「基本情報」に /cast 連携用のメールアドレス。
// ★ 中身はマイページのセラピスト一覧の「セラピストアカウントに招待」と同じ（★ 同じ server action を使う）。
//   未招待 → メールを入れて「招待メールを送る」／招待中 → 再送・取り消し・別のメールで招待し直す／本人ログイン済み → 紐付け解除。
// ★ 下の「保存」とは別（★ このボタンを押した時点で招待メールが飛ぶ）。

// ★ 第879便: tone='pink' はフクエスのマイページ（セラピスト編集）用の見た目。既定はコネックエフの藍色
const TONES = {
  indigo: {
    input: 'w-full border border-slate-200 bg-white px-3 py-2 text-[15px] focus:outline-none focus:ring-2 focus:ring-indigo-200 placeholder:text-slate-300',
    btn: 'h-9 px-4 text-[13px] font-bold border disabled:opacity-50 whitespace-nowrap flex-none',
    primary: 'border-indigo-600 bg-indigo-600 text-white hover:bg-indigo-700',
    secondary: 'border-indigo-300 bg-white text-indigo-700 hover:bg-indigo-50',
  },
  pink: {
    input: 'w-full border border-slate-200 rounded-xl bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pink-200 placeholder:text-slate-300',
    btn: 'h-9 px-4 rounded-xl text-xs font-bold border disabled:opacity-50 whitespace-nowrap flex-none',
    primary: 'border-pink-500 bg-pink-500 text-white hover:bg-pink-600',
    secondary: 'border-pink-300 bg-white text-pink-600 hover:bg-pink-50',
  },
} as const;

type Status = { status: 'linked' | 'invited' | 'none'; email: string | null };

// ★ 第871便: note を渡すと下の説明文を差し替える（写メ日記タブでは写メ日記向けの説明）
export function CastLinkField({ therapistId, salonId, onToast, note, tone = 'indigo', autoOpenLink = false, therapistName, onAutoClosed, viewHref }: { therapistId: number; salonId: number; onToast: (m: string) => void; note?: ReactNode; tone?: keyof typeof TONES; autoOpenLink?: boolean; therapistName?: string; onAutoClosed?: () => void; /** ★ 第1777便: 連携済みのとき「ページを見る」（オーナー様が見るだけで開く）の行き先 */ viewHref?: string }) {
  const T = TONES[tone];
  const INPUT = T.input;
  const BTN = T.btn;
  const [st, setSt] = useState<Status | null>(null);
  const [loadErr, setLoadErr] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const tid = String(therapistId);

  const load = useCallback(async () => {
    const res = await getCastLinkStatus({ therapistId: tid, salonId });
    if (!res.ok) { setLoadErr(res.error); return; }
    setLoadErr('');
    setSt({ status: res.status, email: res.email });
  }, [tid, salonId]);

  useLoadOnMount(load);

  // ★ 第1780便（カッキーさん）: @ のあとの打ち間違い（cloud.com など）の確かめ。okFor＝「このまま送る」を押したアドレス
  const [fix, setFix] = useState<string | null>(null);
  const [okFor, setOkFor] = useState('');
  const onInvite = async () => {
    const v = email.trim();
    if (!v) { onToast('メールアドレスを入力してください'); return; }
    const sug = suggestEmailFix(v);
    if (sug && okFor !== v) { setFix(sug); return; }
    setFix(null);
    setBusy(true);
    const res = await inviteCast({ therapistId: tid, salonId, email: v });
    setBusy(false);
    if (!res.ok) { onToast(res.error); return; }
    setEmail('');
    await load();
    onToast(res.warning ?? '招待メールを送りました（本人がメールのリンクからパスワードを決めると /cast に入れます）');
  };

  const onResend = async () => {
    setBusy(true);
    const res = await resendCastInvite({ therapistId: tid, salonId });
    setBusy(false);
    onToast(res.ok ? (res.warning ?? '招待メールを送り直しました') : res.error);
  };

  const onCancel = async () => {
    if (!st?.email) return;
    if (!(await conecfConfirm(`招待を取り消します（${st.email}）。\nよろしいですか？`, { ok: '取り消す', danger: true }))) return;
    setBusy(true);
    const res = await cancelCastInvite({ therapistId: tid, salonId });
    setBusy(false);
    if (!res.ok) { onToast(res.error); return; }
    await load();
    onToast(res.warning ?? '招待を取り消しました');
  };

  const onUnlink = async () => {
    if (!(await conecfConfirm('このセラピストの本人ログイン（/cast）の連携を解除しますか？\n（アカウント自体は消えません。公開・出勤には影響しません）', { ok: '解除する', danger: true }))) return;
    setBusy(true);
    const res = await unlinkCast({ therapistId: tid, salonId });
    setBusy(false);
    if (!res.ok) { onToast(res.error); return; }
    await load();
    onToast('本人ログインの連携を解除しました');
  };

  // ★ 第2079便（カッキーさん・コネクト様）: IDで登録した方は、お店がパスワードを決め直す（新しいパスワードはこの場で1回だけ見える）
  const [newPw, setNewPw] = useState<{ loginId: string; password: string } | null>(null);
  const onResetPw = async () => {
    if (!(await conecfConfirm('パスワードを決め直します。\n今のパスワードは使えなくなります。新しいパスワードはこの画面で1回だけ表示されます。', { ok: '決め直す' }))) return;
    setBusy(true);
    const res = await resetCastIdPassword({ therapistId: tid, salonId });
    setBusy(false);
    if (!res.ok) { onToast(res.error); return; }
    setNewPw({ loginId: res.loginId, password: res.password });
  };
  const copyPw = async () => {
    if (!newPw) return;
    try { await navigator.clipboard.writeText(`ID：${newPw.loginId}\nパスワード：${newPw.password}`); onToast('コピーしました'); }
    catch { onToast('コピーできませんでした。手で写してください'); }
  };

  if (loadErr) return <p className="pt-2 text-[13px] text-slate-400">{loadErr}</p>;
  if (!st) return <p className="pt-2 text-[13px] text-slate-400">読み込み中…</p>;

  // ★ 第887便: メールが分からないときは「リンク・QRで招待」（本人が自分でメールを入れる）
  const linkRow = (
    <div className="flex flex-wrap items-center gap-2">
      {/* ★ 第1181便（カッキーさん）: 「メールアドレスが分からないときは」→「QRコードを送って設定。」 */}
      <span className="text-[12.5px] text-slate-500">QRコードを送って設定。</span>
      <CastInviteLinkButton therapistId={therapistId} salonId={salonId} onToast={onToast} tone={tone} onClosed={() => { void load(); onAutoClosed?.(); }}
        therapistName={therapistName}
        defaultOpen={autoOpenLink && st?.status === 'none'}
        lead={autoOpenLink ? `${therapistName ? therapistName + 'さんを' : ''}登録しました。続けてセラピストページに招待しましょう。` : undefined} />
    </div>
  );

  const inviteRow = (placeholder: string, label: string) => (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <input type="email" inputMode="email" autoComplete="off" className={INPUT} placeholder={placeholder}
          value={email} onChange={(e) => { setEmail(e.target.value); setFix(null); }} />
        <button type="button" disabled={busy} onClick={() => void onInvite()}
          className={`${BTN} ${T.primary}`}>
          {busy ? '送っています…' : label}
        </button>
      </div>
      {fix && (
        <div className="flex flex-wrap items-center gap-2 border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
          <span className="min-w-0"><b className="break-all">{fix}</b> ではありませんか？（@ のあとが違うと招待メールが届きません）</span>
          <span className="ml-auto flex gap-2">
            <button type="button" onClick={() => { setEmail(fix); setFix(null); }} className={`${BTN} ${T.primary}`}>これに直す</button>
            <button type="button" onClick={() => { setOkFor(email.trim()); setFix(null); }} className={`${BTN} ${T.secondary}`}>このままでよい</button>
          </span>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-1.5">
      {st.status === 'linked' && (
        <div className="flex flex-wrap items-center gap-3 pt-1.5">
          <span className="text-[14px] font-bold text-emerald-600">✓ 連携済み</span>
          {/* ★ 第2079便: ログインIDをそのまま見せる（IDの方は ID、メールの方はメールアドレスを伏せずに） */}
          {st.email && (castIdFromEmail(st.email)
            ? <span className="text-[14px] text-slate-700 break-all">ID：<b className="font-mono">{castIdFromEmail(st.email)}</b></span>
            : <span className="text-[14px] text-slate-700 break-all">{st.email}</span>)}
          {st.email && castIdFromEmail(st.email) && (
            <button type="button" disabled={busy} onClick={() => void onResetPw()}
              className={`${BTN} ${T.secondary}`}>
              パスワードを決め直す
            </button>
          )}
          {/* ★ 第1777便（カッキーさん）: セラピストページを見るだけで開く（別のタブ） */}
          {viewHref && (
            <a href={viewHref} target="_blank" rel="noopener noreferrer"
              className={`${BTN} ml-auto inline-flex items-center border bg-white`}>
              ページを見る
            </a>
          )}
          <button type="button" disabled={busy} onClick={() => void onUnlink()}
            className={`${BTN} ${viewHref ? '' : 'ml-auto '}border-slate-300 bg-white text-slate-500 hover:border-rose-300 hover:text-rose-600`}>
            {busy ? '処理中…' : '連携を解除'}
          </button>
        </div>
      )}

      {newPw && (
        <div className="border border-emerald-300 bg-emerald-50 px-3 py-2.5 space-y-1.5">
          <p className="text-[13px] font-bold text-emerald-800">新しいパスワードを決めました（この表示は1回だけです）</p>
          <p className="text-[14px] text-slate-800">ID：<b className="font-mono">{newPw.loginId}</b>　パスワード：<b className="font-mono tracking-wider">{newPw.password}</b></p>
          <p className="text-[12px] text-slate-500">セラピストさんに伝えてください。また忘れたときは、ここで何度でも決め直せます。</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => void copyPw()} className={`${BTN} ${T.primary}`}>コピー</button>
            <button type="button" onClick={() => setNewPw(null)} className={`${BTN} ${T.secondary}`}>閉じる</button>
          </div>
        </div>
      )}

      {st.status === 'invited' && (
        <>
          <div className="flex flex-wrap items-center gap-2 pt-1.5">
            <span className="text-[14px] font-bold text-amber-600">招待中</span>
            <span className="text-[14px] text-slate-700 break-all">{st.email}</span>
            <span className="text-[12.5px] text-slate-400">（本人のログイン待ち）</span>
            <div className="ml-auto flex gap-2">
              <button type="button" disabled={busy} onClick={() => void onResend()}
                className={`${BTN} ${T.secondary}`}>
                {busy ? '処理中…' : '招待を再送'}
              </button>
              <button type="button" disabled={busy} onClick={() => void onCancel()}
                className={`${BTN} border-rose-200 bg-white text-rose-600 hover:bg-rose-50`}>
                招待を取り消す
              </button>
            </div>
          </div>
          {inviteRow('別のメールアドレスで招待し直す', '招待し直す')}
          {linkRow}
        </>
      )}

      {st.status === 'none' && inviteRow('例）sample@example.com', '招待メールを送る')}
      {st.status === 'none' && linkRow}

      {note ?? (
        <p className="text-[12.5px] text-slate-400 leading-relaxed">
          {/* ★ 第874便 → 第1181便（カッキーさん）: 説明を1文に。メールで招待するか、QRコードをラインで送るかの2通り */}
          セラピストページと連携するためのメールアドレスです。セラピストさんのメールアドレスを入力して「招待メールを送る」か、QRコードをラインで送って設定してください（QRコードからは、メールの代わりにIDでも登録できます）。
          <span className="block">※ 下の「保存」とは別です（このボタンだけで送られます）。</span>
        </p>
      )}
    </div>
  );
}
