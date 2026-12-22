'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

// スタッフ用ページ（第2183便）: 開いたままでも新しい状態になるよう、決まった間隔で読み直す。
// ★ 画面を見ていない間（別のアプリ・画面オフ）は読まない。戻ってきたらすぐ読む。
export function AutoRefresh({ everyMs }: { everyMs: number }) {
  const router = useRouter();
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') router.refresh(); };
    const id = window.setInterval(tick, everyMs);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, [router, everyMs]);
  return null;
}
