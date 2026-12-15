'use client';

import { useState } from 'react';
import { ensureMyXMemberProfile } from '@/app/actions/xProfile';

// ★★ 第2118便: 会員の「フクエス会員としてはじめる」。作れたらトップへ。
export function MemberStartButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const start = async () => {
    setBusy(true);
    setError('');
    const r = await ensureMyXMemberProfile();
    if (r.ok) {
      window.location.href = '/x';
      return;
    }
    setError(r.error);
    setBusy(false);
  };
  return (
    <>
      <button
        type="button"
        onClick={start}
        disabled={busy}
        className="block w-full py-3 rounded-xl text-center text-white font-bold text-sm shadow-md hover:opacity-95 transition-opacity disabled:opacity-60"
        style={{ background: 'linear-gradient(100deg,#6366F1,#8B5CF6)' }}
      >
        {busy ? '準備しています…' : 'フクエス会員としてはじめる'}
      </button>
      {error && <p className="mt-3 text-center text-sm text-rose-600">{error}</p>}
    </>
  );
}
