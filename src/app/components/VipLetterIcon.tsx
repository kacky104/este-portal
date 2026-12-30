'use client';

import { useEffect, useState } from 'react';
import { CardLink } from '@/components/CardLink';
import { createClient } from '@/app/lib/supabase/client';
import { getBrowserUser } from '@/lib/browserUser';
import { getVipUnreadCount } from '@/app/lib/vipLetters';
import { getNotificationFeed } from '@/app/lib/notifications';
import { useHydrated } from '@/lib/useHydrated';

// ヘッダーのVIPレター専用アイコン（封筒）。ログイン会員のときのみ表示し、未読数をバッジで出す。
// 未読の計算は必ずクライアント側（マウント後）で行う。これにより ISR キャッシュ済みページ
// （トップ・サロン詳細）のサーバーレンダリングに会員個別計算を持ち込まず、キャッシュを壊さない。
// ★ 第1581便（2026-10-20・カッキーさん）: お知らせのベル（NotificationBell）をヘッダーから外し、このアイコン1つにまとめた。
//   バッジ＝VIPレターの未読＋お知らせ・新着の未読（保存店のクーポン・お知らせ）の合計。リンク先も1ページ（/member/vip-letters）。
//   ★ お知らせ側が読めなかったときは、今までのベルと同じく黙って0扱い（VIPレター側が読めなかったときだけ「?」）。
export function VipLetterIcon() {
  const mounted = useHydrated();
  const [loggedIn, setLoggedIn] = useState(false);
  const [unread, setUnread] = useState(0);
  // ★ 未読数を読み取れなかった。★ 0件と混ぜず「?」を出す（第179便）
  const [unknown, setUnknown] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const supabase = createClient();
        // ★ 第1085便: getUser は共有（getBrowserUser）。count 側にも user を渡して二重に引かない
        const user = await getBrowserUser();
        if (!active) return;
        if (!user) { setLoggedIn(false); return; }
        setLoggedIn(true);
        const [res, feedUnread] = await Promise.all([
          getVipUnreadCount(supabase, user),
          getNotificationFeed(supabase, user).then((f) => f.unreadCount).catch(() => 0),
        ]);
        if (!active) return;
        if ('count' in res) { setUnread(res.count + feedUnread); setUnknown(false); }
        else { setUnread(feedUnread); setUnknown(true); }
      } catch {
        // ★ 黙って「0件」にしない。★ 「?」を出して、開けば確かめられることを示す
        if (active) setUnknown(true);
      }
    })();
    return () => { active = false; };
  }, []);

  // 未ログイン（初期表示を含む）はアイコンを出さない。
  if (!mounted || !loggedIn) return null;

  const badge = unread > 9 ? '9+' : String(unread);
  const hasUnread = unread > 0;

  return (
    <CardLink
      href="/member/vip-letters"
      aria-label={unknown ? 'VIPレター・お知らせ（未読数を読み取れませんでした）' : hasUnread ? `VIPレター・お知らせ ${unread}件の未読` : 'VIPレター・お知らせ'}
      title={unknown ? '未読数を読み取れませんでした。開いて確かめてください' : undefined}
      className={`relative flex-shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-full border bg-white transition-colors ${
        hasUnread ? 'border-fuchsia-300 ring-2 ring-fuchsia-200/60 animate-pulse' : 'border-slate-200 hover:border-fuchsia-300'
      }`}
    >
      {/* 封筒（レター）＋「VIP」文字。VIP がはっきり読めることを最優先（封筒に被ってもよい）。 */}
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
        <defs>
          <linearGradient id="vipLetterGrad" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#DB2777" />
            <stop offset="1" stopColor="#9333EA" />
          </linearGradient>
        </defs>
        {/* 封筒（線・グラデ） */}
        <g stroke="url(#vipLetterGrad)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M3.5 6.5l8.5 5.5l8.5 -5.5" />
        </g>
        {/* VIP 下地プレート（グラデ塗り・文字を読みやすく） */}
        <rect x="2" y="12" width="20" height="9" rx="2.5" fill="url(#vipLetterGrad)" />
        {/* VIP 文字（白・極太・中央） */}
        <text
          x="12"
          y="19.1"
          textAnchor="middle"
          fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
          fontSize="8.6"
          fontWeight="800"
          letterSpacing="0.3"
          fill="#ffffff"
        >
          VIP
        </text>
      </svg>
      {/* ★ 読めなかったときは「?」（0件のふりをしない・第179便） */}
      {unknown ? (
        <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-slate-400 text-white text-[10px] font-bold leading-none flex items-center justify-center shadow-sm">
          ?
        </span>
      ) : hasUnread ? (
        <span className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-pink-600 text-white text-[10px] font-bold leading-none flex items-center justify-center shadow-sm">
          {badge}
        </span>
      ) : null}
    </CardLink>
  );
}
