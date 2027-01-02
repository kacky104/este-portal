'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getDiaryWritePref, setDiaryWritePref } from '@/app/actions/mediaCredentials';
import { useConecfHref } from './ConecfBase';

// ★ 第2293便（2027-01-02・カッキーさん・複数の店舗様のご要望）:
//   コネックエフに切り替えずに、写メ日記だけフクエス（セラピストページ）で書いて駅ちかへ載せる、をお店が自分で選ぶ場所。
//   ★ 出すのは「フクエスCRM の契約店で、コネックエフに切り替える前のお店」だけ（page.tsx）。切り替え済みの店はもうフクエスから送っている。
//   ★ 中身はフクエスリンクのホームの「写メ日記の書き方」（第895便・mypage/media/DiaryWriteChoice.tsx）と同じ受け口
//     （getDiaryWritePref・setDiaryWritePref）。新しい仕組み・DB の変更は無い。送り先は駅ちかだけ。
//   ★ 駅ちかの ID・パスワード（ご同意つき）が無い店には、切り替えのボタンを出さない（ready=false）。
//     無いまま切り替えると、投稿用アドレスを読めず駅ちかへ届かないうえ、入口だけがフクエスに変わってしまうため。
//   ★ ご案内の文には、ほかの一括更新ツールのことは書かない（カッキーさん）。

type State = { pref: 'auto' | 'fukues'; total: number; withAddress: number; importing: boolean; ready: boolean };

export function DiaryOnlyCard({ salonId, staff, onToast }: { salonId: number; /** 運営スタッフとして操作中 */ staff: boolean; onToast: (m: string) => void }) {
  const href = useConecfHref();
  const [st, setSt] = useState<State | null>(null);
  const [ask, setAsk] = useState<'auto' | 'fukues' | null>(null);
  const [busy, setBusy] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [importNote, setImportNote] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void getDiaryWritePref({ salonId }).then((r) => { if (alive && r.ok) setSt(r.data); }).catch(() => {});
    return () => { alive = false; };
  }, [salonId]);

  // ★ 読めるまでは出さない（読めなかったときも出さない＝押せないボタンを見せない）
  if (!st) return null;

  const close = () => { setAsk(null); setAgreed(false); };
  const onGo = async (pref: 'auto' | 'fukues') => {
    setBusy(true);
    const r = await setDiaryWritePref({ salonId, pref });
    setBusy(false);
    if (!r.ok) { onToast(r.error); return; }
    setSt(r.data); close();
    setImportNote(r.data.addressImport);
    onToast(pref === 'fukues' ? '写メ日記を「フクエスで書く」にしました' : '写メ日記を「駅ちかで書く」に戻しました');
  };

  const confirmBox = (pref: 'auto' | 'fukues') => (
    <div className="border border-amber-300 bg-amber-50 px-4 py-3 space-y-2.5">
      <p className="text-[14px] font-bold text-amber-900">
        {pref === 'fukues' ? '写メ日記を「フクエスで書く」に切り替えますか？' : '写メ日記を「駅ちかで書く」に戻しますか？'}
      </p>
      <ul className="text-[13.5px] text-amber-900/90 leading-relaxed list-disc pl-5 space-y-0.5">
        {pref === 'fukues' ? (
          <>
            <li>セラピストは、セラピストページ（フクエス）から写メ日記を書きます。フクエス・フクエックス・駅ちかに載ります。</li>
            <li><b>まだフクエスで書いていない方の写メ日記は、今までどおり駅ちかから載せます</b>（フクエスで書き始めた方から、順に切り替わります）。</li>
            <li>フクエスで1度書いた方は、そのあと駅ちかに直接書いた写メ日記がフクエスに載らなくなります（同じ日記が2つ並ばないため）。</li>
            <li>駅ちかへは、投稿用メールアドレスが登録されているセラピストの分だけ届きます（いま {st.withAddress}/{st.total}名）。</li>
            <li>出勤・セラピスト・即ヒメは、今までどおり駅ちかから反映します。</li>
          </>
        ) : (
          <>
            <li>駅ちかに書いた写メ日記を、20分以内にフクエスに載せます。</li>
            <li>フクエスで書いた写メ日記は、駅ちかへ送らなくなります。</li>
          </>
        )}
      </ul>
      {staff && (
        <div className="border border-slate-300 bg-white px-3 py-2.5 space-y-2 text-[14px] font-bold text-slate-800">
          <p className="text-[12.5px] text-slate-500">運営スタッフの確認（お店の画面には出ません）</p>
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 h-5 w-5 flex-none accent-indigo-600" />
            お店から、了承をもらいました
          </label>
        </div>
      )}
      <div className="flex gap-2">
        <button type="button" onClick={close} disabled={busy} className="px-4 py-2 border border-slate-300 bg-white text-[14px] font-bold text-slate-600">やめる</button>
        <button type="button" onClick={() => void onGo(pref)} disabled={busy || (staff && !agreed)} className="px-5 py-2 bg-indigo-600 text-white text-[14px] font-bold disabled:opacity-50">
          {busy ? '切り替えています…' : pref === 'fukues' ? '切り替える' : '戻す'}
        </button>
      </div>
    </div>
  );

  // ── もう「フクエスで書く」になっている店 ──
  if (st.pref === 'fukues') {
    return (
      <div className="bg-white border-2 border-indigo-200 px-5 py-4 space-y-2.5">
        <p className="text-[16px] font-black text-indigo-800">写メ日記は「フクエスで書く」になっています</p>
        <p className="text-[14px] text-slate-600 leading-relaxed">
          セラピストページ（フクエス）で書いた写メ日記を、フクエス・フクエックス・駅ちかに載せています。出勤・セラピストは、今までどおり駅ちかから反映しています。
        </p>
        <div className="text-[13.5px] text-slate-600 leading-relaxed space-y-1">
          <p>
            駅ちかの投稿用アドレス：<b className="tabular-nums">{st.withAddress}/{st.total}名</b> 登録済み
            {st.withAddress < st.total && <span className="text-rose-600">（未登録の方の写メ日記は、駅ちかへ届きません）</span>}
          </p>
          {importNote === 'started' && <p className="text-slate-500">駅ちかから投稿用アドレスを読み込んでいます（数分かかります）。</p>}
          {importNote === 'no_credential' && (
            <p className="text-rose-600">
              駅ちかの ID・パスワードが使えないため、投稿用アドレスを読み込めませんでした。
              <Link href={href('/sites')} className="ml-1 font-bold underline underline-offset-4">ID・パスワード登録を開く ›</Link>
            </p>
          )}
          {st.importing && <p className="text-slate-500">まだフクエスで書いていない方の写メ日記は、駅ちかから載せています。</p>}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Link href={href('/cast-accounts')} className="text-[14px] font-bold text-indigo-700 underline underline-offset-4">セラピストページ登録状況を開く ›</Link>
          {!ask && <button type="button" onClick={() => setAsk('auto')} className="text-[13px] text-slate-500 underline underline-offset-4">「駅ちかで書く」に戻す</button>}
        </div>
        {ask === 'auto' && confirmBox('auto')}
      </div>
    );
  }

  // ── まだ「駅ちかで書く」の店 ──
  return (
    <div className="bg-white border-2 border-indigo-200 px-5 py-4 space-y-3">
      <p className="text-[16px] font-black text-indigo-800">写メ日記だけ、フクエスから駅ちかへ</p>
      <p className="text-[14px] text-slate-600 leading-relaxed">
        コネックエフに切り替えなくても、セラピストページ（フクエス）で書いた写メ日記を、フクエス・フクエックス・駅ちかに載せられます。出勤・セラピストは、今までどおり駅ちかから反映します。
      </p>
      {!st.ready ? (
        <div className="text-[14px] text-slate-600 leading-relaxed">
          <p>使うには、駅ちかの ID・パスワードの登録が必要です（セラピストごとの投稿用アドレスを読み込むため）。</p>
          <Link href={href('/sites')} className="inline-block mt-2 text-[14px] font-bold text-indigo-700 underline underline-offset-4">ID・パスワード登録を開く ›</Link>
        </div>
      ) : ask !== 'fukues' ? (
        <button type="button" onClick={() => setAsk('fukues')} className="px-5 py-2.5 bg-gradient-to-r from-indigo-700 to-indigo-500 text-white text-[15px] font-bold">
          写メ日記を「フクエスで書く」にする
        </button>
      ) : confirmBox('fukues')}
    </div>
  );
}
