'use client';

import { useEffect } from 'react';

// スタッフ用ページ（第2184便）: 開いたとき、タイムラインを今の時刻のあたりまで横に送る（スマホは横に長いので）。
// ★ 最初の1回だけ。そのあとは、見ている人が動かした位置のままにする（1分ごとの読み直しで勝手に戻さない）。
export function ScrollToNow({ targetId, left }: { targetId: string; left: number }) {
  useEffect(() => {
    const el = document.getElementById(targetId);
    if (el) el.scrollLeft = left;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId]);
  return null;
}
