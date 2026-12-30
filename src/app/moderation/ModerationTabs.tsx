'use client';

import { CardLink } from '@/components/CardLink';
import { useState, type ReactNode } from 'react';

// /moderation のタブ切替。上段タブ＝口コミ審査／求人／書類。口コミ審査の中はさらに
// サブタブ（口コミ審査＝審査待ち／承認済み）で分ける（2026-07-17 仕様変更）。
// 求人タブは /admin の求人管理と同内容（2026-08-06 追加）。
// 中身はサーバー側で描画済みの ReactNode を受け取り、hidden 切替で全部マウントしたまま
// 表示だけ切り替える（/admin のタブと同方針・stateを保持）。
export function ModerationTabs({
  reviewsPending,
  reviewsApproved,
  reviewsHidden,
  jobs,
  documents,
}: {
  reviewsPending: ReactNode;
  reviewsApproved: ReactNode;
  reviewsHidden: ReactNode; // ★ 第2154便
  jobs: ReactNode;
  documents: ReactNode;
}) {
  const [tab, setTab] = useState<'reviews' | 'jobs' | 'docs'>('reviews');
  const [reviewTab, setReviewTab] = useState<'pending' | 'approved' | 'hidden'>('pending');

  // large=上段タブ（大きめ）。サブタブ（口コミ審査/承認済み）は従来サイズのまま。
  const pill = (selected: boolean, large = false) =>
    `${large ? 'px-6 py-2.5 text-sm' : 'px-4 py-1.5 text-xs'} rounded-full border font-bold transition-colors ${
      selected
        ? 'bg-pink-50 text-pink-600 border-pink-300'
        : 'bg-white text-slate-400 border-slate-200 hover:text-slate-600 hover:border-slate-300'
    }`;

  return (
    <>
      <div className="flex gap-1.5 mb-6">
        {([
          ['reviews', '口コミ審査'],
          ['jobs', '求人'],
          ['docs', '書類'],
        ] as const).filter(([key]) => key !== 'docs' || documents != null).map(([key, label]) => (
          <button key={key} type="button" onClick={() => setTab(key)} aria-pressed={tab === key} className={pill(tab === key, true)}>
            {label}
          </button>
        ))}
        {/* ★ 第867便: 請求書（別ページ /moderation/billing・中身は管理画面の請求書と同じ・⚙ 設定は管理者だけ） */}
        <CardLink href="/moderation/billing" className={pill(false, true)}>請求書</CardLink>
      </div>

      <div className={tab === 'reviews' ? '' : 'hidden'}>
        {/* サブタブ：口コミ審査（審査待ち）／承認済み */}
        <div className="flex gap-1.5 mb-6">
          {([
            ['pending', '口コミ審査'],
            ['approved', '承認済み'],
            ['hidden', '非公開'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setReviewTab(key)}
              aria-pressed={reviewTab === key}
              className={pill(reviewTab === key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className={reviewTab === 'pending' ? '' : 'hidden'}>{reviewsPending}</div>
        <div className={reviewTab === 'approved' ? '' : 'hidden'}>{reviewsApproved}</div>
        <div className={reviewTab === 'hidden' ? '' : 'hidden'}>{reviewsHidden}</div>
      </div>

      <div className={tab === 'jobs' ? '' : 'hidden'}>{jobs}</div>

      <div className={tab === 'docs' ? '' : 'hidden'}>{documents}</div>
    </>
  );
}
