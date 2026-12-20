'use client';

import { useState } from 'react';
import { enterSalonAsStaff } from '@/app/actions/opsStaff';
import type { OpsStaffItem } from '@/lib/opsStaffItems';

export type StaffSalon = { id: number; name: string; area: string; hidden: boolean; free: boolean; tier: string | null; crm: boolean };

// 運営スタッフの店舗一覧（第2142便）。「マイページ」「CRM」「コネックエフ」→ 入る理由を選ぶ → その店の画面が新しいタブで開く。
// ★ 第2162便: 出さない設定の項目は、ボタンごと出さない（サーバーでも断る）。
export function StaffSalonList({ salons, hidden }: { salons: StaffSalon[]; hidden: OpsStaffItem[] }) {
  const on = (i: OpsStaffItem) => !hidden.includes(i);
  const [target, setTarget] = useState<(StaffSalon & { service: 'crm' | 'conecf' | 'mypage' }) | null>(null);
  const [reason, setReason] = useState<'' | 'request' | 'trouble'>('');
  const [memo, setMemo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const start = (s: StaffSalon, service: 'crm' | 'conecf' | 'mypage') => { setTarget({ ...s, service }); setReason(''); setMemo(''); setError(''); };
  const enter = async () => {
    if (!target || reason === '') return;
    setBusy(true); setError('');
    // ★ 返事を待ってから window.open するとブラウザに止められるので、先に空のタブを開いておく
    const tab = window.open('', '_blank');
    try {
      const r = await enterSalonAsStaff({ salonId: target.id, service: target.service, reason, memo });
      if (!r.ok) { tab?.close(); setError(r.error); return; }
      setTarget(null);
      if (tab) { tab.opener = null; tab.location.href = r.url; } else window.location.assign(r.url);
    } catch {
      tab?.close();
      setError('通信に失敗しました。もう一度お試しください');
    } finally {
      setBusy(false);
    }
  };

  const badge = 'border px-1.5 py-px text-[11px] font-bold';
  return (
    <>
      <ul className="divide-y divide-slate-100 overflow-hidden rounded-3xl border border-slate-100 bg-white shadow-sm">
        {salons.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-4 lg:px-5">
            <span className="w-7 flex-none text-right text-[12px] text-slate-400 tabular-nums">{s.id}</span>
            <div className="min-w-0 flex-1 basis-[200px]">
              <p className="break-words text-[15px] font-bold text-slate-900">{s.name || '（店名なし）'}</p>
              <p className="mt-1 flex flex-wrap items-center gap-1 text-[12px] text-slate-500">
                {s.area && <span>{s.area}</span>}
                {s.free ? <span className={`${badge} border-sky-200 bg-sky-50 text-sky-700`}>無料</span>
                  : s.tier && <span className={`${badge} border-amber-200 bg-amber-50 text-amber-800`}>{s.tier}プラン</span>}
                {s.crm && (on('crm') || on('conecf')) && <span className={`${badge} border-indigo-200 bg-indigo-50 text-indigo-700`}>CRM・コネックエフ契約</span>}
                {s.hidden && <span className={`${badge} border-slate-300 bg-slate-100 text-slate-600`}>非表示</span>}
              </p>
            </div>
            <div className="grid w-full auto-cols-fr grid-flow-col gap-1.5 text-center sm:flex sm:w-auto sm:gap-2">
              <a href={`/salon/${s.id}`} target="_blank" rel="noopener noreferrer"
                className={`rounded-lg border border-slate-300 bg-white py-2 text-[11.5px] sm:px-3 sm:text-[13px] font-bold text-slate-600 hover:bg-slate-50 ${s.hidden ? 'invisible' : ''}`}>掲載ページ</a>
              {on('mypage') && <button type="button" onClick={() => start(s, 'mypage')}
                className="rounded-lg bg-pink-500 py-2 text-[11.5px] sm:px-3 sm:text-[13px] font-bold text-white hover:opacity-90">マイページ</button>}
              {on('crm') && <button type="button" onClick={() => start(s, 'crm')} disabled={!s.crm}
                className="rounded-lg bg-[#1e2a5a] py-2 text-[11.5px] sm:px-4 sm:text-[13px] font-bold text-white hover:opacity-90 disabled:bg-slate-200 disabled:text-slate-400">CRM</button>}
              {on('conecf') && <button type="button" onClick={() => start(s, 'conecf')} disabled={!s.crm}
                className="rounded-lg bg-indigo-600 py-2 text-[11.5px] sm:px-3 sm:text-[13px] font-bold text-white hover:opacity-90 disabled:bg-slate-200 disabled:text-slate-400">コネックエフ</button>}
            </div>
          </li>
        ))}
      </ul>

      {target && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label="入る理由">
          <div className="w-full max-w-md space-y-4 bg-white p-5 shadow-xl">
            <p className="text-[16px] font-black text-slate-900">「{target.name}」の{target.service === 'crm' ? ' CRM ' : target.service === 'conecf' ? 'コネックエフ' : 'マイページ'}を開きます</p>
            <fieldset className="space-y-2">
              <legend className="mb-1 text-[13px] font-bold text-slate-600">入る理由</legend>
              {([['request', 'お店から頼まれた'], ['trouble', '不具合を調べる']] as const).map(([k, l]) => (
                <label key={k} className={`flex cursor-pointer items-center gap-2 border px-3 py-2.5 text-[15px] font-bold ${reason === k ? 'border-indigo-500 bg-indigo-50 text-indigo-800' : 'border-slate-300 text-slate-700'}`}>
                  <input type="radio" name="reason" value={k} checked={reason === k} onChange={() => setReason(k)} className="h-4 w-4 accent-indigo-600" />
                  {l}
                </label>
              ))}
            </fieldset>
            <label className="block">
              <span className="mb-1 block text-[13px] font-bold text-slate-600">メモ（任意）</span>
              <input value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={200} placeholder="例：料金表の直しを電話で頼まれた"
                className="w-full border border-slate-300 px-3 py-2 text-[15px]" />
            </label>
            <p className="text-[12px] leading-relaxed text-slate-500">お客様のお名前や電話番号は、メモに書かないでください。開いてから12時間たつと、もう一度理由を選びます。</p>
            {error && <p className="border border-rose-200 bg-rose-50 px-3 py-2 text-[13px] font-bold text-rose-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setTarget(null)} disabled={busy} className="border border-slate-300 bg-white px-4 py-2.5 text-[14px] font-bold text-slate-600">やめる</button>
              <button type="button" onClick={() => void enter()} disabled={busy || reason === ''} className="bg-[#1e2a5a] px-5 py-2.5 text-[14px] font-bold text-white disabled:opacity-40">{busy ? '開いています…' : '開く'}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
