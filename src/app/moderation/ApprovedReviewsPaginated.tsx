'use client';

import { useSearchParams, useRouter, usePathname } from 'next/navigation';
import { ApprovedReviewModeration, type ApprovedReviewView } from './ReviewModeration';

// 承認済み（公開中）口コミのページャ（クライアント）。承認済みは溜まり続けるので 50件ずつ表示。
// ページ番号は useSearchParams で ?page= を読み、router.replace で URL 同期（公開ページの
// PaginatedReviewList と同じ作り）。各カードは既存の ApprovedReviewModeration をそのまま子に出す
// ＝押す→confirm→保存→router.refresh()。非公開・削除でサーバー再取得して件数が
// 減り、現在ページが範囲外になってもクランプで最終ページに収まる。
export function ApprovedReviewsPaginated({
  reviews,
  pageSize = 50,
  hiddenList = false,
  canDelete = false,
}: {
  reviews: ApprovedReviewView[];
  pageSize?: number;
  hiddenList?: boolean; // ★ 第2154便: 非公開の一覧（公開に戻す）
  canDelete?: boolean; // ★ 第2154便: 完全に削除（運営本人だけ）
}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const total = reviews.length;
  if (total === 0) return null;

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  // ?page= を読み、数値でなければ/範囲外なら 1〜totalPages にクランプ。
  const raw = Number(searchParams.get('page'));
  const page = Number.isFinite(raw) && raw >= 1 ? Math.min(Math.floor(raw), totalPages) : 1;

  const start = (page - 1) * pageSize;
  const pageReviews = reviews.slice(start, start + pageSize);

  // ページ移動：1ページ目は素のパス、それ以外は ?page=n。先頭へは飛ばさない（scroll:false）。
  const goTo = (n: number) => {
    const target = Math.min(Math.max(1, n), totalPages);
    if (target === page) return;
    // ★ 第2149便: ほかの項目（/staff の ?s=approved）は残す
    const q = new URLSearchParams(searchParams.toString());
    if (target === 1) q.delete('page'); else q.set('page', String(target));
    const qs = q.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  const btnClass =
    'px-4 py-2 rounded-xl border border-pink-300 text-pink-600 text-sm font-bold hover:bg-pink-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors';

  return (
    <div className="space-y-4">
      {pageReviews.map((v) => (
        <ApprovedReviewModeration key={v.reviewId} {...v} hiddenList={hiddenList} canDelete={canDelete} />
      ))}

      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-4 pt-2">
          <button type="button" onClick={() => goTo(page - 1)} disabled={page <= 1} className={btnClass}>
            ← 前へ
          </button>
          <span className="text-sm font-bold text-slate-500 tabular-nums">
            {page} / {totalPages}
          </span>
          <button type="button" onClick={() => goTo(page + 1)} disabled={page >= totalPages} className={btnClass}>
            次へ →
          </button>
        </div>
      )}
    </div>
  );
}
