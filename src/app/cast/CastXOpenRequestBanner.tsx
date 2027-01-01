'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { quickOpenMyTherapistX } from '@/app/actions/xProfile';
import { declineMyXOpenRequest } from '@/app/actions/xOpenRequest';

// ★ 第2284便（2027-01-01・カッキーさん／アロマメイ様）: お店から「フクエックス開設のお願い」が届いている子にだけ出す帯。
//   ・「開設する」＝ヘッダーのフクエックスのロゴの「開設する」と同じワンタップ開設（名前と写真はセラピストページのまま・ID は自動）。
//   ・「今はしない」＝帯を消す。お店には「見送り」と見える。開設は本人の自由（あとからヘッダーのロゴでいつでも開設できる）。
//   ・説明の言葉は、ヘッダーの開設案内（CastHintPopover・第1595便）と同じ伝え方。
// ★ 第2285便: preview＝お店が「ページを見る」で見ているとき。同じ帯を見せるだけで、ボタンは押せない（開設・見送りはご本人だけ）。
export function CastXOpenRequestBanner({ salonName, preview = false }: { salonName: string | null; preview?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<'open' | 'decline' | null>(null);
  const [done, setDone] = useState<'opened' | 'declined' | null>(null);
  const [err, setErr] = useState('');

  if (done === 'declined') return null;

  const open = async () => {
    if (busy || done || preview) return;
    setBusy('open');
    setErr('');
    try {
      const res = await quickOpenMyTherapistX();
      if (!res.ok) { setErr(res.error); setBusy(null); return; }
    } catch {
      setErr('通信できませんでした。電波のよい場所で、もう一度押してください。');
      setBusy(null);
      return;
    }
    setBusy(null);
    setDone('opened');
    window.setTimeout(() => router.refresh(), 1400);
  };

  const decline = async () => {
    if (busy || done || preview) return;
    setBusy('decline');
    setErr('');
    try {
      const res = await declineMyXOpenRequest();
      if (!res.ok) { setErr(res.error); setBusy(null); return; }
    } catch {
      setErr('通信できませんでした。電波のよい場所で、もう一度押してください。');
      setBusy(null);
      return;
    }
    setBusy(null);
    setDone('declined');
  };

  return (
    <div className="rounded-3xl border border-violet-200 bg-gradient-to-r from-violet-50 to-fuchsia-50 px-4 py-3.5 shadow-sm">
      <div className="flex items-start gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/fukux-mark.png" alt="" className="w-9 h-9 flex-shrink-0" />
        <div className="min-w-0 flex-1">
          {done === 'opened' ? (
            <p className="text-[14px] font-bold text-violet-800 leading-snug">フクエックスを開設しました</p>
          ) : (
            <>
              <p className="text-[14px] font-bold text-violet-800 leading-snug">
                {salonName ? `${salonName} から、` : 'お店から、'}フクエックス開設のお願いが届いています
              </p>
              <p className="mt-1 text-[12px] text-violet-700/90 leading-relaxed">
                フクエックスはメンズエステ専用のSNSです。ボタン1つで開設できて、フクエスで書いた写メ日記が自動で載ります。メッセージとコメントは最初からオフ。増える作業はありません。
              </p>
            </>
          )}
        </div>
      </div>
      {done !== 'opened' && (
        <div className="mt-3 flex gap-2">
          <button type="button" onClick={() => void open()} disabled={busy !== null || preview}
            className="flex-1 h-11 rounded-xl bg-violet-600 text-white text-[14px] font-bold disabled:opacity-60">
            {busy === 'open' ? '開設中...' : '開設する'}
          </button>
          <button type="button" onClick={() => void decline()} disabled={busy !== null || preview}
            className="h-11 px-4 rounded-xl border border-violet-200 bg-white text-violet-700 text-[13px] font-bold whitespace-nowrap disabled:opacity-60">
            {busy === 'decline' ? '...' : '今はしない'}
          </button>
        </div>
      )}
      {preview && <p className="mt-2 text-[11px] text-violet-700/80">ご本人のページには、このように出ています。ボタンはご本人だけが押せます。</p>}
      {err && <p className="mt-2 text-[12px] font-bold text-rose-600">{err}</p>}
    </div>
  );
}
