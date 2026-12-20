'use client';

import { useEffect, useState } from 'react';
import { checkMypageStaffEntry } from '@/app/actions/opsStaff';

// マイページ: 運営スタッフが /staff から入ったときの、店の番号の受け渡しと帯（第2145便・2026-12-20・カッキーさん）。
// ★ 番号は「どの店を開きたいか」だけ。開いてよいかは毎回サーバー（checkMypageStaffEntry）と DB の決まりが確かめる。
// ★ 店舗様の画面には何も出ない（番号が無ければサーバーに聞きにも行かない）。
// ★ 覚えるのはこのタブだけ（sessionStorage）。セラピスト編集などへ移っても続くように。
const KEY = 'mypage_staff_salon';
const valid = (v: string | null): number | null => (v && /^[1-9][0-9]{0,11}$/.test(v) ? Number(v) : null);

export function readStaffSalon(): number | null {
  if (typeof window === 'undefined') return null;
  const fromUrl = valid(new URLSearchParams(window.location.search).get('salon'));
  if (fromUrl != null) return fromUrl;
  try { return valid(window.sessionStorage.getItem(KEY)); } catch { return null; }
}
export function keepStaffSalon(id: number): void {
  try { window.sessionStorage.setItem(KEY, String(id)); } catch { /* 覚えられなくても、URL の番号で動く */ }
}
export function clearStaffSalon(): void {
  try { window.sessionStorage.removeItem(KEY); } catch { /* 何もしない */ }
}

export const STAFF_ENTRY_OVER = '入ってから12時間たったか、使えなくなりました。\n店舗一覧（fukues.com/staff）から、もう一度理由を選んで開いてください。';

/** 帯。★ 5分ごとと、画面に戻ったときに、まだ入っていてよいかを聞く（切れたあとに「保存しました」と出て、実は保存されない、を防ぐ） */
export function MypageStaffBar({ salonId, salonName, onOver }: { salonId: number; salonName: string; onOver: () => void }) {
  const [until, setUntil] = useState('');
  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const r = await checkMypageStaffEntry(salonId);
        if (!alive) return;
        if (r.ok) setUntil(r.expiresAt); else onOver();
      } catch { /* 通信できないだけ。次の回でもう一度 */ }
    };
    void check();
    const t = setInterval(() => void check(), 5 * 60 * 1000);
    const onShow = () => { if (document.visibilityState === 'visible') void check(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', onShow); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [salonId]);
  useEffect(() => {
    if (!until) return;
    const ms = Date.parse(until) - Date.now();
    if (ms <= 0) { onOver(); return; }
    const t = setTimeout(onOver, ms);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [until]);

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 bg-amber-300 px-4 py-2 text-slate-900 md:px-6">
      <b className="text-[14px] leading-snug">運営スタッフとして「{salonName || `店舗 ${salonId}`}」を操作中</b>
      <span className="text-[12px] leading-snug">保存すると、このお店の内容として反映されます。</span>
      <a href="/staff" onClick={() => clearStaffSalon()} className="ml-auto inline-flex h-8 items-center border border-slate-800 bg-white px-3 text-[13px] font-bold">店舗一覧へ</a>
    </div>
  );
}
