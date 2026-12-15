'use client';

import { useEffect, useState } from 'react';
import { adminCreateShopXProfile, adminListShopCandidates, type XShopCandidate } from '@/app/actions/xAdmin';

// ★★ 第2118便（2026-12-15・カッキーさん）: お店のアカウントは運営だけが作る。
//   掲載店（オーナーのログインあり・フクエックス未開設）を並べ、「作成」でオーナーのログインにお店のアカウントを作る。
export function XShopCreatePanel() {
  const [rows, setRows] = useState<XShopCandidate[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<number | null>(null);
  const [done, setDone] = useState<Record<number, string>>({});
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open || rows) return;
    void adminListShopCandidates().then((r) => (r.ok ? setRows(r.rows) : setError(r.error)));
  }, [open, rows]);

  const create = async (c: XShopCandidate) => {
    if (!window.confirm(`「${c.name}」のお店アカウントを作成します。よろしいですか？`)) return;
    setBusy(c.salonId);
    setError('');
    const r = await adminCreateShopXProfile(c.salonId);
    setBusy(null);
    if (r.ok) setDone((d) => ({ ...d, [c.salonId]: r.handle }));
    else setError(r.error);
  };

  return (
    <div className="mb-5 border border-[color:var(--x-border-strong)] rounded-2xl p-3">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full text-left text-sm font-bold text-[color:var(--x-text-primary)]">
        {open ? '▼' : '▶'} お店のアカウントを作る（運営だけ）
      </button>
      {open && (
        <div className="mt-3">
          <p className="text-[12px] text-[color:var(--x-text-muted)] mb-2 leading-relaxed">
            掲載中で、オーナーのログインがあり、まだフクエックスのアカウントが無いお店です。作ると、オーナーはマイページと同じログインでフクエックスに入れます（名前はお店の名前・ID は自動・認証バッジ付き）。
          </p>
          {error && <p className="text-sm text-rose-600 mb-2">{error}</p>}
          {!rows ? (
            <p className="text-sm text-[color:var(--x-text-muted)] py-4 text-center">読み込み中…</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-[color:var(--x-text-muted)] py-4 text-center">該当するお店はありません</p>
          ) : (
            <div className="space-y-1.5 max-h-[420px] overflow-y-auto">
              {rows.map((c) => (
                <div key={c.salonId} className="flex items-center gap-2 text-sm border border-[color:var(--x-border)] rounded-xl px-3 py-2">
                  <span className="flex-1 min-w-0 truncate text-[color:var(--x-text-primary)]">
                    {c.name}
                    <span className="ml-2 text-[11px] text-[color:var(--x-text-muted)]">#{c.salonId}{c.plan ? `・${c.plan}` : ''}</span>
                  </span>
                  {done[c.salonId] ? (
                    <span className="text-[12px] font-bold text-emerald-600">作成済み @{done[c.salonId]}</span>
                  ) : (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => create(c)}
                      className="px-3 py-1 rounded-lg text-white text-[12px] font-bold disabled:opacity-50"
                      style={{ background: 'linear-gradient(100deg,#6366F1,#8B5CF6)' }}
                    >
                      {busy === c.salonId ? '作成中…' : '作成'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
