'use client';

// /staff に入る前の「4つの数字」（第2163便・2026-12-20・カッキーさん）。mode='set' は初めて（2回入れて決める）、'enter' は2回目から。
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { enterMyStaffPin, forgetStaffPinHere, setMyStaffPin } from '@/app/actions/staffPin';
import { createClient } from '@/app/lib/supabase/client';
import { isPinFormat, isWeakPin } from '@/lib/staffPin';

function PinInput({ label, value, onChange, disabled, autoFocus }: { label: string; value: string; onChange: (v: string) => void; disabled: boolean; autoFocus?: boolean }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-bold text-slate-600">{label}</span>
      <input type="password" inputMode="numeric" pattern="[0-9]*" maxLength={4} autoComplete="one-time-code" autoFocus={autoFocus} disabled={disabled} value={value}
        onChange={(e) => onChange(e.target.value.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[^0-9]/g, '').slice(0, 4))}
        className="w-full border-2 border-slate-300 bg-white py-3 pl-[0.6em] text-center text-[28px] font-black tracking-[0.6em] text-slate-900 outline-none focus:border-pink-500 disabled:bg-slate-50" />
    </label>
  );
}

export function StaffPinGate({ mode }: { mode: 'set' | 'enter' }) {
  const router = useRouter();
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = mode === 'set';

  const submit = async (value: string) => {
    if (busy) return;
    if (!isPinFormat(value)) { setError('数字を4つ入れてください'); return; }
    if (set && isWeakPin(value)) { setError('0000 や 1234 のような数字は使えません。別の数字にしてください'); return; }
    if (set && value !== again) { setError('2つの数字がちがいます。もう一度入れてください'); setAgain(''); return; }
    setBusy(true); setError('');
    try {
      const r = set ? await setMyStaffPin(value) : await enterMyStaffPin(value);
      if (!r.ok) { setError(r.error); setPin(''); setAgain(''); setBusy(false); return; }
      router.refresh(); // ★ 中身が届くまで「確かめています…」のまま
    } catch {
      setError('通信できませんでした。もう一度お試しください'); setPin(''); setAgain(''); setBusy(false);
    }
  };
  const signOut = async () => {
    await forgetStaffPinHere().catch(() => {});
    await createClient().auth.signOut();
    router.push('/login?redirectTo=/staff');
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10">
      <form onSubmit={(e) => { e.preventDefault(); void submit(pin); }} className="w-full max-w-sm space-y-5 border border-slate-200 bg-white p-6 shadow-sm">
        <div className="text-center">
          <Image src="/logo.png" alt="フクエス" width={36} height={36} priority className="mx-auto h-9 w-9" />
          <h1 className="mt-3 text-[18px] font-black text-slate-800">{set ? '4つの数字を決めてください' : '4つの数字を入れてください'}</h1>
          {set && <p className="mt-2 text-[13px] leading-relaxed text-slate-500">次から、この画面に入るときに使います。<br />ほかの人には教えないでください。</p>}
        </div>
        <PinInput label={set ? '決める数字' : 'あなたが決めた数字'} value={pin} disabled={busy} autoFocus
          onChange={(v) => { setPin(v); setError(''); if (!set && v.length === 4) void submit(v); }} />
        {set && <PinInput label="もう一度" value={again} disabled={busy} onChange={(v) => { setAgain(v); setError(''); }} />}
        {error && <p role="alert" className="border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] font-bold leading-relaxed text-rose-700">{error}</p>}
        <button type="submit" disabled={busy || pin.length < 4 || (set && again.length < 4)} className="w-full bg-pink-500 py-3 text-[15px] font-bold text-white hover:opacity-90 disabled:opacity-40">{busy ? '確かめています…' : set ? 'この数字に決める' : '進む'}</button>
        <div className="flex items-center justify-between text-[12px] text-slate-400">
          <span>{set ? '' : '忘れたときは、運営の責任者へ'}</span>
          <button type="button" onClick={() => void signOut()} className="hover:text-rose-400">ログアウト</button>
        </div>
      </form>
    </div>
  );
}
