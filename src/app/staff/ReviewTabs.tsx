'use client';

// /staff の口コミ（第2157便・カッキーさん）: 口コミ審査／承認済み／非公開 を、上のタブで切り替える。
// ★ 中身は3つともサーバーで作って受け取り、表示だけ切り替える（押したらすぐ変わる）。
// ★ 開いているタブは URL の ?s= に残す（更新しても同じタブ）。?page= はタブごとに別なので、切り替えたら消す。
import { useState, type ReactNode } from 'react';
import type { ReviewTab } from './staffNav';

export function ReviewTabs({ initial, tabs }: { initial: ReviewTab; tabs: { id: ReviewTab; label: string; count: number; body: ReactNode }[] }) {
  const [tab, setTab] = useState<ReviewTab>(initial);
  const open = (id: ReviewTab) => {
    if (id === tab) return;
    setTab(id);
    window.history.replaceState(null, '', `/staff?s=${id}`);
  };
  return (
    <div className="max-w-3xl">
      <div role="tablist" aria-label="口コミの表示" className="mb-5 flex border-b border-slate-200">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" id={`review-tab-${t.id}`} aria-controls={`review-panel-${t.id}`} aria-selected={t.id === tab} onClick={() => open(t.id)}
            className={`-mb-px flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap border-b-2 px-1 py-3 text-[13px] font-bold transition-colors sm:flex-none sm:px-5 sm:text-[15px] ${t.id === tab ? 'border-pink-500 text-pink-600' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
            {t.label}
            {/* 審査待ちがあるときだけ目立たせる */}
            <span className={`inline-flex h-[18px] min-w-[18px] items-center justify-center px-1 text-[11px] font-black leading-none ${t.id === 'reviews' && t.count > 0 ? 'bg-pink-500 text-white' : 'bg-slate-100 text-slate-500'}`}>{t.count}</span>
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div key={t.id} role="tabpanel" id={`review-panel-${t.id}`} aria-labelledby={`review-tab-${t.id}`} hidden={t.id !== tab}>{t.body}</div>
      ))}
    </div>
  );
}
