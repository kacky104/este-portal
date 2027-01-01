'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter, usePathname } from 'next/navigation';
import { signOut } from '@/lib/auth';
import { getMyXUnreadCounts } from './xReadActions'; // ★ 第986便: 未読バッジもサーバー経由
import { ADMIN_UUID } from '@/app/lib/admin';
import { VerifiedBadge } from './VerifiedBadge';
import { XThemeToggle } from './XThemeToggle';
import { XLogo } from './XLogo';
import { useMe } from './XMeProvider';
import { NOTIF_READ_EVENT } from './xNotificationsShared';
import { DM_READ_EVENT } from './xDmShared';
import type { XProfile } from './xProfile';
import { X_SHOW_NEW_TAB_EVENT, X_TAB_NEW_PARAM } from './xTimelineShared';


// アバター表示に必要な最小フィールド（XProfile はこれを満たす）。
type AvatarProfile = Pick<XProfile, 'avatar_url' | 'display_name'>;

const KIND_LABEL: Record<string, string> = { user: 'ユーザー', therapist: 'セラピスト', shop: 'お店', official: '運営' };
// 種別バッジの基調色（オンボーディングと統一：ユーザー=青/セラピスト=赤/お店=黄）。
// 黄は薄色だと読みにくいので濃いめアンバー地＋濃色文字で可読性を確保。
// 運営(official)はゴールド系。お店(アンバー)と被らないよう濃いイエロー地＋濃色文字で差別化。
const KIND_BADGE: Record<string, string> = {
  user: 'bg-blue-50 text-blue-700',
  therapist: 'bg-rose-50 text-rose-700',
  shop: 'bg-amber-100 text-amber-800',
  official: 'bg-yellow-400 text-yellow-950',
};

// 既存タイムライン/プロフィールのアバター作法に合わせたフォールバック：
// avatar_url があれば画像、無ければ display_name 先頭文字＋インディゴ系グラデ背景。
// ゲスト（未ログイン/未開設）は人物アイコン。
function Avatar({ profile, size = 36 }: { profile: AvatarProfile | null; size?: number }) {
  const dim = { width: size, height: size };
  return (
    <span
      className="relative rounded-full overflow-hidden border border-[color:var(--x-border-strong)] shadow-sm bg-gradient-to-br from-indigo-300 to-sky-300 flex items-center justify-center"
      style={dim}
    >
      {profile?.avatar_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={profile.avatar_url} alt={profile.display_name} className="w-full h-full object-cover" />
      ) : profile ? (
        <span className="text-white font-bold" style={{ fontSize: size * 0.42 }}>
          {profile.display_name.charAt(0) || '?'}
        </span>
      ) : (
        // ゲスト用の汎用人物アイコン
        <svg width={size * 0.6} height={size * 0.6} viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
          <circle cx="12" cy="7" r="4" />
        </svg>
      )}
    </span>
  );
}

// fukuX ヘッダー（3カラム）＋左スライドインのドロワーメニュー。
// 左=自分のアバター（ドロワートリガー）／中央=肉球ロゴ（タイムライン /x の最上部へ。/x 上ではスムーズスクロール・他ページからは遷移）
// ／右=家アイコン（マイプロフィールへ）・検索・DM・通知。
// ★ 第2279便: 全国版の見本（/zenkoku/x）用に、ロゴの行き先（homePath）とメニューの一言（tagline）を差し替えられるように。渡さなければ今までどおり。
export function XHeader({ homePath = '/x', tagline = '～福岡メンズエステ専用ＳＮＳ・フクエックス～' }: { homePath?: string; tagline?: string } = {}) {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // 自分(me)は共通 Context から取得（遷移ごとの重複取得を排除）。profile=me で従来の参照名を維持。
  const { me: profile, userId, email, affiliatedShop } = useMe();
  const [unread, setUnread] = useState(0); // 通知の未読件数（ベルの赤バッジ用）
  const [dmUnread, setDmUnread] = useState(0); // DMの未読総数（封筒の赤バッジ用）

  // ドロワー表示中は body スクロールロック＋Escで閉じる。
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // 未読件数の取得（recipient=自分・is_read=false の count）。時間/ログイン依存のためクライアントでマウント時に取得し、
  // 画面遷移（pathname 変化）のたびに再取得する。Realtime購読はしない（将来拡張）。
  const profileId = profile?.id;
  // ★ 第1002便: 通知とDMの未読を【1回のサーバー呼び出し】でまとめて取る（前は2回別々に取っていた）。
  //   マウント時＋画面遷移（pathname）のたびに取り直す。DM_READ_EVENT（1会話の既読）でも取り直す（全体が0とは限らない）。
  const fetchCounts = useCallback(async () => {
    if (!profileId) {
      setUnread(0);
      setDmUnread(0);
      return;
    }
    try {
      const c = await getMyXUnreadCounts();
      setUnread(c.notif);
      setDmUnread(c.dm);
    } catch { /* バッジが出ないだけ */ }
  }, [profileId]);
  useEffect(() => {
    void fetchCounts();
  }, [fetchCounts, pathname]);

  // 通知一覧ページで一括既読化したら、即座にバッジを消す（遷移を待たずに 0 化）。
  useEffect(() => {
    const clear = () => setUnread(0);
    window.addEventListener(NOTIF_READ_EVENT, clear);
    return () => window.removeEventListener(NOTIF_READ_EVENT, clear);
  }, []);
  useEffect(() => {
    const refetch = () => { void fetchCounts(); };
    window.addEventListener(DM_READ_EVENT, refetch);
    return () => window.removeEventListener(DM_READ_EVENT, refetch);
  }, [fetchCounts]);

  const isAdmin = !!userId && userId === ADMIN_UUID;
  const isVerifiedShop = profile?.kind === 'shop' && profile.is_verified;
  const loggedIn = !!userId;

  // 中央ロゴ：タイムライン（/x）の一番上へ。/x 表示中はスムーズスクロール、他ページからは /x へ遷移
  // （遷移後は新規表示のため最上部から始まる）。
  // ★ 第1196便（カッキーさん）: 押すと【新着タブ】を開く。
  //   ・/x の上では、ページは開き直さずにタイムラインへ「新着へ」と伝える（イベント）＋一番上へ。
  //   ・ほかのページからは /x?tab=new へ（開いたときに新着タブ）。
  const goTimelineTop = () => {
    if (pathname === homePath) {
      window.dispatchEvent(new Event(X_SHOW_NEW_TAB_EVENT));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      router.push(homePath === '/x' ? `/x?tab=${X_TAB_NEW_PARAM}` : homePath);
    }
  };

  const handleLogout = async () => {
    setOpen(false);
    await signOut();
    router.push('/x');
    router.refresh();
  };

  return (
    <>
      <header className="sticky top-0 z-50 bg-[color:var(--x-surface-translucent)] backdrop-blur-md border-b border-[color:var(--x-border-strong)]">
        <div className="max-w-2xl mx-auto px-2 h-14 grid grid-cols-[1fr_auto_1fr] items-center">
          {/* 左：アバター（ドロワーを開く） */}
          <div className="justify-self-start">
            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-label="メニューを開く"
              className="rounded-full hover:opacity-90 active:scale-95 transition"
            >
              <Avatar profile={profile} />
            </button>
          </div>

          {/* 中央：肉球ロゴ（クリックでタイムライン /x の一番上へ） */}
          <button
            type="button"
            onClick={goTimelineTop}
            aria-label="新着のタイムラインへ"
            className="justify-self-center flex items-center active:scale-95 transition"
          >
            <Image src="/fukux-mark.png" alt="fukuX" width={36} height={36} priority className="object-contain" />
          </button>

          {/* 右：家アイコン（マイプロフィールへ）＋検索（誰でも）＋メール/通知ベル（ログイン＋開設済みのみ）。
              grid 1fr/auto/1fr のため中央ロゴは保たれる。タイムラインへは中央ロゴ（2026-07-16 仕様変更）。 */}
          <div className="justify-self-end flex items-center gap-0.5">
            {/* 家アイコン：マイプロフィールへ。未開設はアカウント開設・未ログインはログインへ誘導。
                自分のプロフィール表示中は色を強調。 */}
            <Link
              href={profile ? `/x/u/${profile.handle}` : loggedIn ? '/x/onboarding' : '/x/login'}
              aria-label="マイプロフィール"
              className={`flex items-center justify-center w-9 h-9 rounded-full hover:bg-[color:var(--x-inset)] active:scale-95 transition ${
                profile && pathname === `/x/u/${profile.handle}` ? 'text-[color:var(--x-accent)]' : 'text-[color:var(--x-text-secondary)]'
              }`}
            >
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                <polyline points="9 22 9 12 15 12 15 22" />
              </svg>
            </Link>

            {/* ユーザー検索（公開・要ログインなし） */}
            <Link
              href="/x/search"
              aria-label="ユーザーを検索"
              className="flex items-center justify-center w-9 h-9 rounded-full text-[color:var(--x-text-secondary)] hover:bg-[color:var(--x-inset)] active:scale-95 transition"
            >
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8" />
                <path d="m21 21-4.3-4.3" />
              </svg>
            </Link>

            {/* DM（ログイン＋開設済みのみ）。未読総数>0で赤バッジ。 */}
            {profile && (
              <Link
                href="/x/messages"
                aria-label={dmUnread > 0 ? `メッセージ（未読${dmUnread}件）` : 'メッセージ'}
                className="relative flex items-center justify-center w-9 h-9 rounded-full text-[color:var(--x-text-secondary)] hover:bg-[color:var(--x-inset)] active:scale-95 transition"
              >
                <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2" y="4" width="20" height="16" rx="2" />
                  <path d="m22 7-10 5L2 7" />
                </svg>
                {dmUnread > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-sm">
                    {dmUnread > 99 ? '99+' : dmUnread}
                  </span>
                )}
              </Link>
            )}

            {profile && (
              <Link
                href="/x/notifications"
                aria-label={unread > 0 ? `通知（未読${unread}件）` : '通知'}
                className="relative flex items-center justify-center w-9 h-9 rounded-full text-[color:var(--x-text-secondary)] hover:bg-[color:var(--x-inset)] active:scale-95 transition"
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                  <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                </svg>
                {unread > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-sm">
                    {unread > 99 ? '99+' : unread}
                  </span>
                )}
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* ─── ドロワー（左スライドイン） ─── */}
      <div className={`fixed inset-0 z-[60] ${open ? '' : 'pointer-events-none'}`} aria-hidden={!open}>
        {/* オーバーレイ（タップで閉じる） */}
        <div
          onClick={() => setOpen(false)}
          className={`absolute inset-0 bg-slate-950/50 backdrop-blur-sm transition-opacity duration-300 ${
            open ? 'opacity-100' : 'opacity-0'
          }`}
        />
        {/* パネル */}
        <aside
          className={`absolute left-0 top-0 h-full w-[80%] max-w-xs bg-[color:var(--x-surface)] shadow-2xl flex flex-col transition-transform duration-300 ease-out ${
            open ? 'translate-x-0' : '-translate-x-full'
          }`}
          role="dialog"
          aria-modal="true"
        >
          {/* 上部ヘッダー（ドロワーは常時白地）：①ロゴ＋キャッチ（常時）②@handle＋バッジ ③メール（ログイン時） */}
          <div className="p-4 border-b border-[color:var(--x-border)]">
            {/* ①ロゴ＋キャッチ。ロゴタップで /x へ＝ドロワーを閉じる。 */}
            <div className="flex items-center gap-2 flex-wrap">
              <span onClick={() => setOpen(false)} className="inline-flex">
                <XLogo size="md" href={homePath} />
              </span>
              <span className="text-[11px] text-[color:var(--x-text-muted)] font-medium">{tagline}</span>
            </div>

            {/* ②@handle＋種別/認証/所属バッジ（開設済みのみ） */}
            {loggedIn && profile && (
              <div className="flex items-center gap-1.5 flex-wrap mt-2">
                <span className="text-xs font-bold text-[color:var(--x-text-secondary)] truncate max-w-[45%]">@{profile.handle}</span>
                <span className={`text-[10px] font-bold rounded-full px-1.5 py-0.5 ${KIND_BADGE[profile.kind] ?? 'bg-slate-100 text-slate-600'}`}>
                  {KIND_LABEL[profile.kind] ?? profile.kind}
                </span>
                {(profile.kind === 'official' || ((profile.kind === 'shop' || profile.kind === 'therapist') && profile.is_verified)) && (
                  <VerifiedBadge kind={profile.kind} />
                )}
                {affiliatedShop && (
                  <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 rounded-full px-1.5 py-0.5 truncate max-w-[45%]">
                    {affiliatedShop.displayName}所属
                  </span>
                )}
              </div>
            )}

            {/* ③ログイン中メール（本人確認用・はみ出さないよう truncate） */}
            {loggedIn && email && <p className="text-[11px] text-[color:var(--x-text-muted)] mt-1 truncate">{email}</p>}
          </div>

          {/* メニュー */}
          <nav className="flex-1 overflow-y-auto p-2">
            {loggedIn && profile ? (
              <>
                {/* ★ 第991便: 「ホーム」＝自分のアカウントのページ・「プロフィール編集」＝設定画面 */}
                <DrawerLink href={`/x/u/${profile.handle}`} onClick={() => setOpen(false)} label="ホーム" />
                <DrawerLink href="/x/settings" onClick={() => setOpen(false)} label="プロフィール編集" />
                <DrawerLink href="/x/saved" onClick={() => setOpen(false)} label="保存した投稿" />
                {/* ★ 第1635便: セラピストは自分のフォロワー一覧へ（本人にしか見えない）
                    ★ 第1651便: セラピスト以外は「フォロー」「フォロワー」の2つ（プロフィールの数字の代わり） */}
                {profile.kind !== 'therapist' && (
                  <DrawerLink href={`/x/u/${profile.handle}/following`} onClick={() => setOpen(false)} label="フォロー" />
                )}
                <DrawerLink href={`/x/u/${profile.handle}/followers`} onClick={() => setOpen(false)} label="フォロワー" />
                {isVerifiedShop && <DrawerLink href="/x/shop" onClick={() => setOpen(false)} label="店舗管理" accent="emerald" />}
                {/* ★ 第1649便: fukuX の求人オファー機能をなくした（「求人オファーリスト」は出さない） */}
                {isAdmin && <DrawerLink href="/x/admin" onClick={() => setOpen(false)} label="運営パネル" accent="indigo" />}
                <div className="my-2 border-t border-[color:var(--x-border)]" />
                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-full text-left px-3 py-3 rounded-xl text-sm font-bold text-rose-500 hover:bg-rose-50 transition-colors"
                >
                  ログアウト
                </button>
              </>
            ) : loggedIn && !profile ? (
              // ログイン済みだが未開設
              <>
                <DrawerLink href="/x/onboarding" onClick={() => setOpen(false)} label="フクエックスをはじめる" accent="indigo" />
                <div className="my-2 border-t border-[color:var(--x-border)]" />
                <button
                  type="button"
                  onClick={handleLogout}
                  className="w-full text-left px-3 py-3 rounded-xl text-sm font-bold text-rose-500 hover:bg-rose-50 transition-colors"
                >
                  ログアウト
                </button>
              </>
            ) : (
              // 未ログイン
              <>
                <DrawerLink href="/x/login" onClick={() => setOpen(false)} label="ログイン" />
                <DrawerLink href="/x/signup" onClick={() => setOpen(false)} label="新規登録" accent="indigo" />
              </>
            )}

            {/* 背景テーマ切替（グラデ⇄白）。未ログインでも操作可。localStorage 保存。 */}
            <div className="my-2 border-t border-[color:var(--x-border)]" />
            <XThemeToggle />

            {/* ポリシー類・ガイド（fukuX特則）。ログイン状態を問わず常時表示・控えめな小リンク。 */}
            <div className="my-2 border-t border-[color:var(--x-border)]" />
            {/* ★ 第1644便: セラピストアカウントは「セラピストガイド」を目立つバナー画像リンクに（画像はガイドのヒーロー写真を流用・文字は HTML で重ねる）
                ★ 第1648便: ユーザーアカウントも「ユーザーガイド」を同じ形のバナーに */}
            {profile?.kind === 'therapist' && (
              <GuideBanner href="/x/guide/therapist" image="/x/guide/therapist/therapist-guide-hero.webp" label="セラピストガイド" onNavigate={() => setOpen(false)} />
            )}
            {profile?.kind === 'user' && (
              <GuideBanner href="/x/guide/user" image="/x/guide/user/user-guide-hero.webp" label="ユーザーガイド" onNavigate={() => setOpen(false)} />
            )}
            {/* ★ 第1652便: お店アカウントは「お店ガイド」をバナーに */}
            {profile?.kind === 'shop' && (
              <GuideBanner href="/x/guide/shop" image="/x/guide/shop/shop-guide-hero.webp" label="お店ガイド" onNavigate={() => setOpen(false)} />
            )}
            {/* ★ 第1640便: セラピストアカウントは「セラピストガイド・利用規約・プライバシーポリシー」だけ（★ 第1644便: ガイドは上のバナーにしたので文字リンクからは外す） */}
            <div className="px-3 py-2 flex items-center gap-2 flex-wrap text-[11px]">
              {(profile?.kind === 'therapist'
                ? [['/x/terms', '利用規約'], ['/x/privacy', 'プライバシーポリシー']]
                : profile?.kind === 'shop'
                ? /* ★ 第1652便: お店アカウントはユーザーガイド・セラピストガイドを出さない（お店ガイドは上のバナー） */ [['/x/terms', '利用規約'], ['/x/privacy', 'プライバシーポリシー'], ['/x/banner', 'リンクバナー']]
                : profile?.kind === 'user'
                ? /* ★ 第1645便: ユーザーアカウントはセラピストガイド・お店ガイド・リンクバナーを出さない（★ 第1648便: ユーザーガイドは上のバナーに） */ [['/x/terms', '利用規約'], ['/x/privacy', 'プライバシーポリシー']]
                : [['/x/guide/user', 'ユーザーガイド'], ['/x/guide/therapist', 'セラピストガイド'], ['/x/guide/shop', 'お店ガイド'], ['/x/terms', '利用規約'], ['/x/privacy', 'プライバシーポリシー'], ['/x/banner', 'リンクバナー']]
              ).map(([href, label], i) => (
                <span key={href} className="inline-flex items-center gap-2">
                  {i > 0 && <span className="text-[color:var(--x-text-muted)]">･</span>}
                  <Link href={href} onClick={() => setOpen(false)} className="text-[color:var(--x-text-muted)] hover:underline">
                    {label}
                  </Link>
                </span>
              ))}
            </div>
          </nav>
        </aside>
      </div>
    </>
  );
}

function DrawerLink({
  href,
  label,
  onClick,
  accent,
  muted,
}: {
  href: string;
  label: string;
  onClick?: () => void;
  accent?: 'indigo' | 'emerald';
  muted?: boolean;
}) {
  const color =
    accent === 'emerald'
      ? 'text-emerald-600'
      : accent === 'indigo'
        ? 'text-[color:var(--x-accent)]'
        : muted
          ? 'text-[color:var(--x-text-muted)]'
          : 'text-[color:var(--x-text-primary)]';
  return (
    <Link
      href={href}
      onClick={onClick}
      className={`block px-3 py-3 rounded-xl text-sm font-bold hover:bg-[color:var(--x-surface-hover)] transition-colors ${color}`}
    >
      {label}
    </Link>
  );
}

// ★ 第1644・1648便: サイドバーのガイドのバナー画像リンク（ガイドのヒーロー写真＋左に文字を重ねる）。
function GuideBanner({ href, image, label, onNavigate }: { href: string; image: string; label: string; onNavigate: () => void }) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      className="relative mx-3 mt-2 mb-1 block overflow-hidden rounded-2xl border border-indigo-400/45 shadow-sm hover:brightness-110 transition"
      aria-label={`${label}（使い方はこちら）`}
    >
      <Image src={image} alt="" width={1983} height={793} sizes="320px" className="block w-full h-auto" />
      <span
        aria-hidden
        className="absolute inset-0"
        style={{ background: 'linear-gradient(90deg, rgba(23,10,54,0.92) 0%, rgba(23,10,54,0.8) 40%, rgba(23,10,54,0.2) 70%, rgba(23,10,54,0) 85%)' }}
      />
      <span className="absolute inset-y-0 left-0 flex w-[62%] flex-col justify-center pl-3.5 pr-2">
        <span className="text-[15px] font-black leading-tight text-white drop-shadow">{label}</span>
        <span className="mt-1 inline-flex w-fit items-center gap-0.5 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-bold text-indigo-700">
          使い方はこちら
          <svg viewBox="0 0 20 20" fill="currentColor" className="w-3 h-3" aria-hidden="true">
            <path fillRule="evenodd" d="M7.21 14.77a.75.75 0 0 1 .02-1.06L11.06 10 7.23 6.29a.75.75 0 1 1 1.04-1.08l4.39 4.25a.75.75 0 0 1 0 1.08l-4.39 4.25a.75.75 0 0 1-1.06-.02Z" clipRule="evenodd" />
          </svg>
        </span>
      </span>
    </Link>
  );
}
