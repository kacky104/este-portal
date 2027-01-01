import { copyrightYear } from '@/lib/copyrightYear';
import type { Metadata } from 'next';
import { CardLink } from '@/components/CardLink';
import { JobsLogo } from '@/components/JobsLogo';
import { JobsSavedMenu } from '@/components/JobsSavedMenu';
import { HamburgerMenu, type MenuItem } from '@/app/components/HamburgerMenu';
import { SiteNoticeBanner } from '@/app/components/SiteNoticeBanner';
import { getTheme } from '@/app/lib/themes';
import { fetchThemeWallpapers } from '@/app/lib/ranking';

// フクエスワーク（求人サイト）専用シェル。
// root layout にはサイト共通ヘッダーが無く（各ページが自前でヘッダーを描画する構造）、
// 肉球壁紙は <Wallpaper/> がパス毎に body.paw-bg を付け外しする方式。
// そのため「本体ヘッダーを消す」＝このセクションで自前ヘッダーのみ描画し、
// Wallpaper 側で /jobs を除外する（fukuX(/x) と同じ考え方）。root の Cookie/フォント等は継承。

const SITE_URL = 'https://fukues.com';

// ★ 第1072便（2026-10-01・カッキーさん）: ヘッダーの簡易ナビ（第1056便の JobsNav）をやめ、
//   右端のハンバーガー → 右からドロワー（フクエス本体と同じ部品・緑）に入れる。
const JOBS_MENU: MenuItem[] = [
  { href: '/jobs', label: '求人' },
  { href: '/jobs/column', label: 'コラム' },
  { href: '/jobs/glossary', label: '用語集' },
  { href: '/jobs/matching', label: 'マッチング' },
];
// /jobs トップ（page.tsx）でも absolute 指定に流用するため export。
// ※ title.template は「子セグメント」にのみ適用され、同一セグメントの page.js の title には
//   効かない（Next仕様）。そのため /jobs トップは page.tsx 側でこのブランドタイトルを明示する。
export const BRAND_TITLE = 'フクエスワーク｜福岡メンズエステのセラピスト求人サイト';
const BRAND_DESCRIPTION =
  '「フクエスワーク」は福岡のメンズエステで働くセラピスト求人サイト。博多・天神・北九州など福岡全域のメンズエステ求人を、給与・こだわり条件から探せます。未経験歓迎の求人も掲載中。';

// /jobs 配下だけ独自 metadata（ネストは最も近い定義が優先＝本体 root の設定は /jobs 外で維持）。
export const metadata: Metadata = {
  title: {
    default: BRAND_TITLE,
    template: '%s｜フクエスワーク',
  },
  description: BRAND_DESCRIPTION,
  // ★ 第2261便（2027-01-01・カッキーさん）: ファビコンはここで指定する（CRM・コネックエフ・fukuX と同じ形）。
  //   前は src/app/jobs/icon.png を置くだけだったが、root の layout に icons の指定があるとそちらが優先され、
  //   /jobs でもフクエス（オレンジ）のアイコンが出ていた。icon.png は使われていないが残してある。
  icons: {
    icon: [
      { url: '/favicon-fukuwork.ico', sizes: 'any' },
      { url: '/favicon-fukuwork-32.png', type: 'image/png', sizes: '32x32' },
      { url: '/favicon-fukuwork-16.png', type: 'image/png', sizes: '16x16' },
    ],
    apple: [{ url: '/apple-touch-icon-fukuwork.png', sizes: '180x180' }],
  },
  openGraph: {
    title: BRAND_TITLE,
    description: BRAND_DESCRIPTION,
    url: `${SITE_URL}/jobs`,
    siteName: 'フクエスワーク',
    // 専用OGP画像（1200×630）。/x の ogp-fukux.png と同方式。
    images: [{ url: '/ogp-fukuwork.png', width: 1200, height: 630, alt: 'フクエスワーク' }],
    locale: 'ja_JP',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: BRAND_TITLE,
    description: BRAND_DESCRIPTION,
    images: ['/ogp-fukuwork.png'],
  },
};

export default async function JobsLayout({ children }: { children: React.ReactNode }) {
  // ★ 第502便（カッキーさん）: 背景を テーマ壁紙の green（/admin「テーマ壁紙設定」）に。
  //   ★ 店舗ページと同じ敷き方（壁紙の上に theme.bg を85%重ねて文字を読みやすく・画面に固定）。
  //   ★ 壁紙が未設定・読めないときは今までの白〜薄いグリーンの無地。
  const theme = getTheme('green');
  const wallpapers = await fetchThemeWallpapers();
  const wallpaperUrl = wallpapers[theme.key] ?? null;
  const bgLayerStyle: React.CSSProperties = wallpaperUrl
    ? {
        backgroundColor: theme.bg,
        backgroundImage: `linear-gradient(${theme.bg}D9, ${theme.bg}D9), url(${wallpaperUrl})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }
    : { background: 'linear-gradient(#ffffff,#F1FAF4)' };
  return (
    <div className="relative min-h-screen flex flex-col">
      <div aria-hidden className="fixed inset-0 -z-10" style={bgLayerStyle} />
      {/* ─── フクエスワーク専用ヘッダー（左=ロゴ→/jobs、右=本体TOPへのテキストリンク） ─── */}
      <header className="sticky top-0 z-50 bg-white/85 backdrop-blur-md border-b" style={{ borderColor: '#D6EFE0' }}>
        {/* 左＝ロゴ／右＝保存メニュー（緑肉球＋件数バッジ→/jobs/saved）＋ハンバーガー。「フクエスTOPへ」はフッターに存置。 */}
        <div className="max-w-3xl mx-auto px-2 h-14 flex items-center justify-between">
          <JobsLogo />
          {/* 右＝保存メニュー（★）→ いちばん右にハンバーガー（第1072便） */}
          <div className="flex items-center gap-2">
            <JobsSavedMenu />
            <HamburgerMenu items={JOBS_MENU} tone="green" />
          </div>
        </div>
      </header>
      <SiteNoticeBanner variant="work" />

      <div className="flex-1">{children}</div>

      {/* ─── フクエスワーク専用フッター（本体フクエスへの内部リンクを残す） ─── */}
      <footer className="border-t bg-white/70 py-6 mt-12" style={{ borderColor: '#D6EFE0' }}>
        <div className="max-w-3xl mx-auto px-4 flex flex-col items-center gap-2 text-center">
          <p className="text-xs text-slate-400">© {copyrightYear()} フクエスワーク. All rights reserved.</p>
          {/* 規約・ポリシー（ワーク特則）・リンクバナーの小リンク行。 */}
          <p className="text-xs text-slate-400">
            {/* 運営者情報（本体 /about。E-E-A-T用・2026-07-23追加）。 */}
            <a href="/about" className="font-medium hover:opacity-80 transition-opacity" style={{ color: '#059669' }}>
              運営者情報
            </a>
            {' ／ '}
            <CardLink href="/jobs/terms" className="font-medium hover:opacity-80 transition-opacity" style={{ color: '#059669' }}>
              利用規約
            </CardLink>
            {' ／ '}
            <CardLink href="/jobs/privacy" className="font-medium hover:opacity-80 transition-opacity" style={{ color: '#059669' }}>
              プライバシーポリシー
            </CardLink>
            {' ／ '}
            <CardLink href="/jobs/banner" className="font-medium hover:opacity-80 transition-opacity" style={{ color: '#059669' }}>
              リンクバナー
            </CardLink>
            {' ／ '}
            {/* ★ 第970便: セラピスト用語集（/jobs/glossary）への常設の入口 */}
            <CardLink href="/jobs/glossary" className="font-medium hover:opacity-80 transition-opacity" style={{ color: '#059669' }}>
              セラピスト用語集
            </CardLink>
          </p>
          <p className="text-xs text-slate-400">
            運営:{' '}
            <a href={SITE_URL} className="font-medium hover:opacity-80 transition-opacity" style={{ color: '#059669' }}>
              フクエス（福岡メンズエステポータル）
            </a>
          </p>
        </div>
      </footer>
    </div>
  );
}
