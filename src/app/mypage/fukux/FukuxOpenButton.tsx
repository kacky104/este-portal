'use client';

// fukuX 開設のご案内の「開設する」ボタン（第2290便・2027-01-02・カッキーさん）。
// ★ 押す →「◯◯のフクエックスを開設します。よろしいですか？」→ 開設する、でその場でお店のアカウントができる（openShopX）。
//   運営に依頼する形（第1751便の FukuxRequestButton）はやめた。
// ★ staffSalonId … 運営・運営スタッフがお店のマイページから開いているとき（代理開設）。お店のオーナー様のときは付けない。
// ★ できたあと：オーナー様は自分のフクエックスへ。運営・運営スタッフは /x を開くと自分のアカウントになるので、マイページへ戻る。

import Link from 'next/link';
import { useState } from 'react';
import { openShopX } from '@/app/actions/xShopOpen';

export function FukuxOpenButton({ salonName, staffSalonId, backHref }: { salonName: string; staffSalonId: number | null; backHref: string }) {
  const [step, setStep] = useState<'idle' | 'ask' | 'sending' | 'done'>('idle');
  const [handle, setHandle] = useState('');
  const [error, setError] = useState('');

  const open = async () => {
    if (step === 'sending' || step === 'done') return;
    setStep('sending');
    setError('');
    let res: Awaited<ReturnType<typeof openShopX>>;
    try {
      res = await openShopX(staffSalonId);
    } catch {
      setStep('ask');
      setError('通信できませんでした。もう一度押してください。');
      return;
    }
    if (!res.ok) { setStep('ask'); setError(res.error); return; }
    setHandle(res.handle);
    setStep('done');
  };

  if (step === 'done') {
    return (
      <div className="border-2 border-[#6d45c4] bg-violet-50 px-4 py-5 text-center">
        <p className="text-[18px] font-black text-[#5b34ad]">フクエックスを開設しました</p>
        <p className="mt-1.5 text-[13px] leading-relaxed text-slate-600">
          ID は <b className="font-mono text-slate-900">@{handle}</b> です（あとで1回だけ変えられます）。<br />
          店舗情報の「fukuX URL」にも自動で入りました。
        </p>
        <div className="mt-4 flex flex-col justify-center gap-2.5 sm:flex-row">
          {staffSalonId == null ? (
            <a href={`/x/u/${encodeURIComponent(handle)}`} className="flex items-center justify-center bg-gradient-to-r from-[#5b34ad] to-[#7c4ddb] px-6 py-3.5 text-[15px] font-black text-white shadow hover:opacity-95">
              お店のフクエックスを開く →
            </a>
          ) : (
            <a href={`/x/u/${encodeURIComponent(handle)}`} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center border-2 border-[#6d45c4] bg-white px-6 py-3.5 text-[15px] font-bold text-[#5b34ad] hover:bg-violet-50">
              お店のフクエックスを見る
            </a>
          )}
          {/* ★ a タグ＝マイページを読み直して、バナーの行き先（自分のフクエックス）に切り替える */}
          <a href={backHref} className="flex items-center justify-center border-2 border-[#6d45c4] bg-white px-6 py-3.5 text-[15px] font-bold text-[#5b34ad] hover:bg-violet-50">
            マイページへ戻る
          </a>
        </div>
      </div>
    );
  }

  return (
    <div>
      {step === 'idle' ? (
        <div className="flex flex-col gap-3 sm:flex-row">
          <button type="button" onClick={() => setStep('ask')}
            className="flex-1 bg-gradient-to-r from-[#5b34ad] to-[#7c4ddb] py-5 text-center text-[19px] font-black tracking-wide text-white shadow-lg hover:opacity-95">
            フクエックスを開設する →
          </button>
          <Link href={backHref} className="flex items-center justify-center border-2 border-[#6d45c4] bg-white py-4 text-[15px] font-bold text-[#5b34ad] hover:bg-violet-50 sm:w-56">
            マイページへ戻る
          </Link>
        </div>
      ) : (
        <div className="border-2 border-[#6d45c4] bg-white px-4 py-5 text-center">
          <p className="text-[16px] font-black text-slate-900">「{salonName}」のフクエックスを開設します。よろしいですか？</p>
          <p className="mt-1 text-[12.5px] text-slate-500">利用は無料です。お店の名前でアカウントができます（名前・写真は、あとで設定から変えられます）。</p>
          <div className="mt-4 flex flex-col justify-center gap-2.5 sm:flex-row">
            <button type="button" disabled={step === 'sending'} onClick={() => void open()}
              className="bg-gradient-to-r from-[#5b34ad] to-[#7c4ddb] px-10 py-3.5 text-[16px] font-black text-white shadow hover:opacity-95 disabled:opacity-60">
              {step === 'sending' ? '開設しています…' : '開設する'}
            </button>
            <button type="button" disabled={step === 'sending'} onClick={() => { setStep('idle'); setError(''); }}
              className="border-2 border-slate-300 bg-white px-8 py-3.5 text-[15px] font-bold text-slate-600 disabled:opacity-60">
              やめる
            </button>
          </div>
        </div>
      )}
      {error && <p className="mt-3 text-center text-[13px] font-bold text-rose-600">{error}</p>}
    </div>
  );
}
