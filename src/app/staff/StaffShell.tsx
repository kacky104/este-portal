'use client';

// /staff の外枠（第2149便・2026-12-20・カッキーさん「/admin のレイアウトに近づけて」）。
// ★ 見た目は /admin（page.tsx のヘッダー・AdminSidebar）にそろえる: PC（lg 以上）は左に固定、スマホは三本線で開くドロワー。
// ★ 開いている項目は URL の ?s=（中身は page.tsx がサーバーで、その項目の分だけ作る）。
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition, type ReactNode } from 'react';
import { forgetStaffPinHere } from '@/app/actions/staffPin';
import { createClient } from '@/app/lib/supabase/client';
import { clearStaffSalon } from '@/app/mypage/MypageStaffBar';
import { StaffPinGate } from './StaffPinGate';
import { STAFF_NAV, staffHref, type StaffSection } from './staffNav';

function Badge({ n }: { n: number }) {
  return <span className="ml-auto inline-flex h-[18px] min-w-[18px] items-center justify-center bg-pink-500 px-1 text-[10px] font-black leading-none text-white">{n}</span>;
}

export function StaffShell({ section, sections, pinUntil, pendingReviews, children }: { section: StaffSection | null; sections: StaffSection[]; /** ★ 第2163便: 4つの数字がいつまで効くか（運営本人は null） */ pinUntil: string | null; pendingReviews: number; children: ReactNode }) {
  const router = useRouter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [moving, startMove] = useTransition();
  const [next, setNext] = useState<StaffSection | null>(null);
  // ★ 第2163便・第2164便: 時間がたったら、数字を入れる画面を上にかぶせる（開いたままのとき・画面に戻ったとき）。
  //   下の画面は消さないので、入力の途中でも、数字を入れれば続きから使える。入れ直すと pinUntil が変わって外れる
  const [expiredPin, setExpiredPin] = useState<string | null>(null);
  useEffect(() => {
    if (!pinUntil) return;
    const check = () => { if (document.visibilityState === 'visible' && Date.now() >= Date.parse(pinUntil)) setExpiredPin(pinUntil); };
    const t = setInterval(check, 60 * 1000);
    document.addEventListener('visibilitychange', check);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', check); };
  }, [pinUntil]);
  // ★ 押した項目をすぐ選んだ色にする（中身が届くまで待たせない）
  const selected = moving && next ? next : section;

  const go = (id: StaffSection) => {
    setDrawerOpen(false);
    if (id === section) return;
    setNext(id);
    startMove(() => router.push(staffHref(id)));
    window.scrollTo({ top: 0 });
  };
  const signOut = async () => {
    clearStaffSalon();
    await forgetStaffPinHere().catch(() => {});
    await createClient().auth.signOut();
    router.push('/login?redirectTo=/staff');
  };

  const nav = (
    <nav aria-label="運営スタッフのメニュー" className="pb-6">
      {STAFF_NAV.map((g) => (
        <div key={g.label}>
          <p className="mt-2 bg-pink-500 px-4 py-2 text-[16px] font-bold tracking-wider text-white first:mt-0">{g.label}</p>
          {g.items.filter((it) => sections.includes(it.id)).map((it) => {
            const on = it.id === selected;
            return (
              <button key={it.id} type="button" onClick={() => go(it.id)} aria-current={on ? 'page' : undefined}
                className={`flex w-full items-center gap-2 border-l-4 px-4 py-3 text-left text-[16px] leading-snug transition-colors ${on ? 'border-l-pink-500 bg-pink-50/60 text-pink-600' : 'border-l-transparent text-[#212121] hover:bg-pink-50/40'}`}>
                {on ? <span className="bg-gradient-to-r from-pink-600 to-pink-400 bg-clip-text text-transparent">{it.label}</span> : <span>{it.label}</span>}
                {it.id === 'reviews' && pendingReviews > 0 && <Badge n={pendingReviews} />}
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );

  return (
    <div className="min-h-screen bg-slate-50">
      {pinUntil !== null && expiredPin === pinUntil && <div className="fixed inset-0 z-[100] overflow-y-auto bg-slate-50"><StaffPinGate mode="enter" /></div>}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white shadow-sm">
        <div className="flex h-[56px] items-center justify-between px-4 lg:px-6">
          <div className="flex items-center gap-2 lg:gap-3">
            <button type="button" onClick={() => setDrawerOpen(true)} aria-label="メニューを開く" className="relative -ml-1 p-1.5 text-pink-500 lg:hidden">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M4 7h16M4 12h16M4 17h16" /></svg>
              {pendingReviews > 0 && <span className="absolute -right-0.5 -top-0.5 inline-flex h-[16px] min-w-[16px] items-center justify-center bg-pink-500 px-1 text-[9px] font-black leading-none text-white">{pendingReviews}</span>}
            </button>
            <Image src="/logo.png" alt="フクエス" width={28} height={28} priority className="h-7 w-7 flex-shrink-0" />
            <h1 className="whitespace-nowrap text-[15px] font-black lg:text-base lg:tracking-wide text-slate-800">運営スタッフ<span className="hidden sm:inline">ページ</span></h1>
          </div>
          <div className="flex items-center gap-3 whitespace-nowrap lg:gap-4">
            <Link href="/" target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-slate-400 transition-colors hover:text-pink-600">サイトを見る</Link>
            <button type="button" onClick={() => void signOut()} className="text-xs font-medium text-slate-400 transition-colors hover:text-rose-400">ログアウト</button>
          </div>
        </div>
      </header>

      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button type="button" aria-label="メニューを閉じる" className="absolute inset-0 bg-black/40" onClick={() => setDrawerOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-[85%] max-w-[320px] overflow-y-auto overscroll-contain bg-white shadow-xl scrollbar-none">
            <div className="flex h-[56px] items-center justify-between border-b border-slate-100 px-4">
              <span className="text-[15px] font-black text-slate-700">メニュー</span>
              <button type="button" onClick={() => setDrawerOpen(false)} className="p-1.5 text-slate-500" aria-label="閉じる">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </div>
            {nav}
          </div>
        </div>
      )}

      <div className="lg:flex">
        <aside className="sticky top-[56px] hidden h-[calc(100vh-56px)] w-[320px] flex-shrink-0 overflow-y-auto overscroll-contain border-r border-slate-200 bg-white scrollbar-none lg:block">{nav}</aside>
        <main className={`mx-auto min-w-0 max-w-7xl flex-1 px-4 py-6 transition-opacity lg:px-6 ${moving ? 'opacity-40' : ''}`}>{children}</main>
      </div>
    </div>
  );
}
