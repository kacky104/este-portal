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

  // ★ 第2200便（アロマメイ様・オイルクエスト様）: メールで登録した方も、お店が新しいパスワードを作って教えられる
  // ★ 第2079便（カッキーさん・コネクト様）: IDで登録した方は、お店がパスワードを決め直す（新しいパスワードはこの場で1回だけ見える）
  const loginIdOf = castIdFromEmail(st?.email);
  const [newPw, setNewPw] = useState<{ loginId: string; password: string; mailed: boolean | null } | null>(null);
  const onResetPw = async () => {
    if (!(await conecfConfirm(`${therapistName ? therapistName + 'さんの' : ''}新しいパスワードを作ります。\n今のパスワードは使えなくなります。新しいパスワードはこの画面で1回だけ表示されます。${loginIdOf ? '' : '\nご本人にも、変わったことをメールでお知らせします。'}`, { ok: '作る' }))) return;
    setBusy(true);
    const res = await resetCastIdPassword({ therapistId: tid, salonId });
    setBusy(false);
    if (!res.ok) { onToast(res.error); return; }
    setNewPw({ loginId: res.loginId, password: res.password, mailed: res.mailed });
  };
  const copyPw = async () => {
    if (!newPw) return;
    try { await navigator.clipboard.writeText(`ログインID：${newPw.loginId}\nパスワード：${newPw.password}\nログイン：https://fukues.com/cast/login`); onToast('コピーしました'); }
    catch { onToast('コピーできませんでした。手で写してください'); }
  };

  if (loadErr) return <p className="pt-2 text-[13px] text-slate-400">{loadErr}</p>;
  if (!st) return <p className="pt-2 text-[13px] text-slate-400">読み込み中…</p>;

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

  // ★ 第2080便（カッキーさん・コネクト様）: 駅ちかの「女の子マイページ」のように、登録状況・ログインID・パスワード・登録URLを表で見せる
  const TH = tone === 'pink'
    ? 'w-[7.5rem] flex-none bg-pink-50 px-3 py-2.5 text-[12.5px] font-bold text-pink-800 sm:w-36'
    : 'w-[7.5rem] flex-none bg-indigo-50 px-3 py-2.5 text-[12.5px] font-bold text-indigo-800 sm:w-36';
  const ROW = 'flex border-t border-slate-200 first:border-t-0';
  const TD = 'min-w-0 flex-1 px-3 py-2.5 text-[14px] text-slate-800';
  const NONE = <span className="text-slate-400">-----</span>;

  return (
    <div className="space-y-1.5">
      <div className={`border border-slate-200 bg-white ${tone === 'pink' ? 'rounded-xl overflow-hidden' : ''}`}>
        {/* 登録状況 */}
        <div className={ROW}>
          <div className={TH}>登録状況</div>
          <div className={`${TD} flex flex-wrap items-center gap-2`}>
            {st.status === 'linked' && <span className="font-bold text-emerald-600">✓ 連携済み</span>}
            {st.status === 'invited' && <><span className="font-bold text-amber-600">招待中</span><span className="text-[12.5px] text-slate-400">（本人の登録待ち）</span></>}
            {st.status === 'none' && <span className="font-bold text-slate-500">未登録</span>}
            {st.status === 'linked' && (
              <span className="ml-auto flex flex-wrap gap-2">
                {/* ★ 第1777便（カッキーさん）: セラピストページを見るだけで開く（別のタブ） */}
                {viewHref && (
                  <a href={viewHref} target="_blank" rel="noopener noreferrer" className={`${BTN} inline-flex items-center border bg-white`}>ページを見る</a>
                )}
                <button type="button" disabled={busy} onClick={() => void onUnlink()}
                  className={`${BTN} border-slate-300 bg-white text-slate-500 hover:border-rose-300 hover:text-rose-600`}>
                  {busy ? '処理中…' : '連携を解除'}
                </button>
              </span>
            )}
          </div>
        </div>

        {/* ログインID（★ 第2079便: IDの方は ID、メールの方はメールアドレスを伏せずに） */}
        <div className={ROW}>
          <div className={TH}>ログインID</div>
          <div className={`${TD} break-all`}>
            {st.status === 'linked' && st.email
              ? (loginIdOf ? <b className="font-mono">{loginIdOf}</b> : st.email)
              : st.status === 'invited' && st.email
                ? <span className="text-slate-600">{st.email}<span className="text-[12px] text-slate-400">（招待メールを送った先）</span></span>
                : NONE}
          </div>
        </div>

        {/* パスワード（★ 今のパスワードは読めないので見せられない。忘れたときはお店が新しく作る・第2200便） */}
        <div className={ROW}>
          <div className={TH}>パスワード</div>
          <div className={`${TD} space-y-2`}>
            {st.status !== 'linked' ? NONE : (
              newPw ? (
                <div className="border border-emerald-300 bg-emerald-50 px-3 py-2 space-y-1.5">
                  <p className="text-[12.5px] font-bold text-emerald-800">新しいパスワード（この表示は1回だけです）</p>
                  <p className="font-mono text-[16px] font-bold tracking-wider text-slate-900">{newPw.password}</p>
                  <p className="text-[12px] text-slate-500">セラピストさんに伝えてください。また忘れたときは、ここで何度でも作れます。</p>
                  {newPw.mailed === true && <p className="text-[12px] text-slate-500">ご本人にも、変わったことをメールでお知らせしました。</p>}
                  {newPw.mailed === false && <p className="text-[12px] font-bold text-amber-700">ご本人へのお知らせメールは送れませんでした。パスワードが変わったことを伝えてください。</p>}
                  <div className="flex gap-2">
                    <button type="button" onClick={() => void copyPw()} className={`${BTN} ${T.primary}`}>IDとパスワードをコピー</button>
                    <button type="button" onClick={() => setNewPw(null)} className={`${BTN} ${T.secondary}`}>閉じる</button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono tracking-widest text-slate-500">●●●●●●●●</span>
                  <span className="text-[12px] text-slate-400">（今のパスワードは見られません。忘れたときは新しく作れます）</span>
                  <button type="button" disabled={busy} onClick={() => void onResetPw()} className={`${BTN} ml-auto ${T.secondary}`}>
                    {busy ? '処理中…' : '新しいパスワードを作る'}
                  </button>
                </div>
              )
            )}
          </div>
        </div>

        {/* 登録URL（★ 本人がメールアドレスで登録する） */}
        {st.status !== 'linked' && (
          <div className={ROW}>
            <div className={TH}>登録URL</div>
            <div className={`${TD} space-y-1`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12.5px] text-slate-500">QRコード・URLをLINEで送ると、本人がメールアドレスで登録します。</span>
                <CastInviteLinkButton therapistId={therapistId} salonId={salonId} onToast={onToast} tone={tone} onClosed={() => { void load(); onAutoClosed?.(); }}
                  therapistName={therapistName}
                  defaultOpen={autoOpenLink && st.status === 'none'}
                  lead={autoOpenLink ? `${therapistName ? therapistName + 'さんを' : ''}登録しました。続けてセラピストページに招待しましょう。` : undefined} />
              </div>
            </div>
          </div>
        )}

        {/* メールで招待（今までどおり） */}
        {st.status !== 'linked' && (
          <div className={ROW}>
            <div className={TH}>メールで招待</div>
            <div className={`${TD} space-y-2`}>
              {st.status === 'invited' && (
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} onClick={() => void onResend()} className={`${BTN} ${T.secondary}`}>
                    {busy ? '処理中…' : '招待を再送'}
                  </button>
                  <button type="button" disabled={busy} onClick={() => void onCancel()}
                    className={`${BTN} border-rose-200 bg-white text-rose-600 hover:bg-rose-50`}>
                    招待を取り消す
                  </button>
                </div>
              )}
              {st.status === 'invited'
                ? inviteRow('別のメールアドレスで招待し直す', '招待し直す')
                : inviteRow('例）sample@example.com', '招待メールを送る')}
            </div>
          </div>
        )}
      </div>

      {note ?? (
        <p className="text-[12.5px] text-slate-400 leading-relaxed">
          {/* ★ 第874便 → 第1181便（カッキーさん）: 説明を1文に。メールで招待するか、QRコードをラインで送るかの2通り */}
          ※ 下の「保存」とは別です（この欄のボタンだけで送られます）。
        </p>
      )}
    </div>
  );
}
