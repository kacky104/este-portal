import type { Metadata } from 'next';
import { XHeader } from '@/app/x/XHeader';
import { XMeProvider, type MeSeed } from '@/app/x/XMeProvider';
import { getXContext } from '@/app/x/xProfile';
import { createClient } from '@/app/lib/supabase/server';
import { fetchShopMini } from '@/app/x/xAffiliation';
import { X_THEME_INIT } from '@/app/x/xThemeInit';
import '@/app/x/x-theme.css';

// ★ 第2279便（2027-01-01・カッキーさん）: フクエックス全国版の見本（/zenkoku/x）の外枠。
//   ★ /zenkoku（フクエス全国版）・/zenkoku/work（フクエスワーク全国版）と同じ扱い＝検索に出さない（noindex）・
//     今のサイトからリンクしない・サイトマップにも入れない。今の /x は変えていない。
//   ★ 見た目は今の /x の外枠（src/app/x/layout.tsx）と同じ。ちがうのは「福岡」の言葉を外したことだけ。
//   ★ 今の /x の外枠が開いたときにしている自動の所属・自動の認証（書き込み）は、ここではしない（読むだけ）。
const TITLE = 'fukuX(フクエックス)｜メンズエステ専用SNS';
const DESCRIPTION =
  'メンズエステ専用SNS「fukuX(フクエックス)」。全国のセラピストの投稿や出勤情報、お店の最新お知らせをタイムラインでチェック。フォローやいいねで推しセラピストとつながれる無料SNSです。';

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  robots: { index: false, follow: false },
  icons: {
    icon: [
      { url: '/favicon-fukux-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon-fukux-16.png', sizes: '16x16', type: 'image/png' },
      { url: '/fukux-mark.png', sizes: '200x200', type: 'image/png' },
    ],
    apple: [{ url: '/fukux-mark.png' }],
  },
  openGraph: { title: TITLE, description: DESCRIPTION, siteName: 'fukuX', images: [{ url: '/ogp-fukux.png', width: 1200, height: 630, alt: 'fukuX' }], locale: 'ja_JP', type: 'website' },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: ['/ogp-fukux.png'] },
};

export default async function ZenkokuXLayout({ children }: { children: React.ReactNode }) {
  const { userId, email, profile } = await getXContext();
  let affiliatedShop: MeSeed['affiliatedShop'] = null;
  if (profile?.kind === 'therapist' && profile.affiliated_shop_id) {
    const supabase = await createClient();
    const shop = await fetchShopMini(supabase, profile.affiliated_shop_id);
    affiliatedShop = shop ? { handle: shop.handle, displayName: shop.displayName } : null;
  }
  const seed: MeSeed = { me: profile, userId, email, affiliatedShop };

  return (
    <div id="x-root" data-x-theme="gradient" suppressHydrationWarning className="relative min-h-screen text-[color:var(--x-text-primary)]">
      <script dangerouslySetInnerHTML={{ __html: X_THEME_INIT }} />
      <div aria-hidden className="x-bg fixed inset-0 z-0" />
      <div className="relative z-10">
        <XMeProvider seed={seed}>
          <XHeader homePath="/zenkoku/x" tagline="～メンズエステ専用ＳＮＳ・フクエックス～" />
          <main className="max-w-2xl mx-auto px-4 pb-20">{children}</main>
        </XMeProvider>
      </div>
    </div>
  );
}
