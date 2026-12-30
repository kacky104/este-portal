import type { Metadata } from 'next';
import { CardLink } from '@/components/CardLink';
import { buildBreadcrumbJsonLd, toJsonLdString } from '@/app/lib/jsonLd';
import { Logo } from '@/app/components/Logo';
import { SavedSalonsMenu } from '@/app/components/SavedSalonsMenu';
import { AccountMenu } from '@/app/components/AccountMenu';
import { HamburgerMenu } from '@/app/components/HamburgerMenu';
import { VipLetterIcon } from '@/app/components/VipLetterIcon';
import { ListingInquiryForm } from './ListingInquiryForm';
import { ListingPricePlans } from './ListingPricePlans';
import { ListingHpPromo } from './ListingHpPromo';
import { ListingContactHeading } from './ListingContactHeading';
import { ListingGuidePdfLink } from './ListingGuidePdfLink';
import { SiteNoticeBanner } from '@/app/components/SiteNoticeBanner';
import { SiteFooter } from '@/app/components/SiteFooter';
import { getTheme } from '@/app/lib/themes';
import { fetchThemeWallpapers } from '@/app/lib/ranking';
import { fetchPageHero } from '@/app/lib/pageHero';
import { PageHero } from '@/app/components/PageHero';
import { Jp } from '@/app/lib/jpPhrase';

export const metadata: Metadata = {
  title: '掲載について｜フクエス',
  description: '福岡メンズエステポータル「フクエス」への店舗掲載をご希望の店舗様へのご案内です。',
  alternates: { canonical: '/listing' },
};

// テーマ壁紙を取得するため ISR にする（他の公開ページと同じ10分）。
export const revalidate = 600;

export default async function ListingPage() {
  // 背景はホワイトテーマ＋テーマ壁紙（white）。/salons のシルバーと同方式・可読性用に D9 を重ねる（2026-08-07）。
  const theme = getTheme('white');
  const [wallpapers, hero] = await Promise.all([
    fetchThemeWallpapers(),
    fetchPageHero('listing'),
  ]);
  const wallpaperUrl = wallpapers[theme.key] ?? null;
  const bgStyle = {
    backgroundColor: theme.bg,
    ...(wallpaperUrl
      ? {
          backgroundImage: `linear-gradient(${theme.bg}D9, ${theme.bg}D9), url(${wallpaperUrl})`,
          backgroundSize: 'cover' as const,
          backgroundPosition: 'center' as const,
        }
      : {}),
  };

  return (
    <Jp>
    <div className="min-h-screen text-slate-900" style={bgStyle}>

      {/* ─── Header ─────────────────────────────────────────── */}
      <header className="sticky top-0 z-50 bg-white/90 backdrop-blur-md border-b border-slate-200 shadow-sm">
        <div className="max-w-5xl mx-auto px-2 h-14 flex items-center justify-between">
          <Logo />
          <div className="flex items-center gap-2 sm:gap-2.5">
            <SavedSalonsMenu />
            <VipLetterIcon /><AccountMenu /><HamburgerMenu />
          </div>
        </div>
      </header>
      <SiteNoticeBanner />

      {/* ★ <main> 自体は幅を持たせず、内側のラッパーで幅を決める（2026-08-17 / 第19便）。
          「掲載について」〜「掲載店舗様でできること」の装飾セクション（ListingAbout）だけ
          1280px にしたいため。従来の max-w-3xl / px-4 / py-10 はそのまま内側のラッパーへ移してあり、
          セクション以外の見た目は変わらない。
          ★ 100vw で親からはみ出させる手法は使わないこと。Windows のスクロールバー幅ぶん
            （約15px）横スクロールが出る。帯そのものを全幅に置く今の形なら起きない。 */}
      <main>
        {/* ── パンくず＋可視の h1（2026-08-18 第23便）─────────────────────
            それまで h1 は ListingAbout の中の sr-only だけで、このページには
            【見える見出しが1本も無かった】（見出し10本のうち8本が sr-only）。
            店舗様向けの入口ページなので、他の公開ページ（/salon/… /news）と同じ作法で
            パンくず＋見出しをヒーロー画像の上に置く。パンくずの構造化データ
            （BreadcrumbList）もこのページには無かったので一緒に足した。
            ★ h1 はページに1本。ListingAbout 側の sr-only h1 は削除済み（二重にしない）。
            ★ デザイン画像には一切触っていない。 */}
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJsonLdString(buildBreadcrumbJsonLd([
          { name: 'トップ', path: '/' },
          { name: '掲載について', path: '/listing' },
        ])) }} />
        <div className="max-w-3xl mx-auto px-4 pt-4 pb-4">
          <nav aria-label="パンくずリスト" className="flex items-center gap-1.5 mb-3" style={{ fontSize: '13px' }}>
            <CardLink href="/" className="text-pink-600 hover:opacity-80 transition-opacity flex-shrink-0 whitespace-nowrap">
              トップ
            </CardLink>
            <span aria-hidden className="flex-shrink-0 text-slate-400">›</span>
            <span aria-current="page" className="flex-shrink-0 whitespace-nowrap font-semibold text-slate-600">
              掲載について
            </span>
          </nav>
          {/* ── 見出し・説明文は中央寄せ（2026-08-19 第25便・オーナー要望）──────────
              英字のアイブロウ → グラデーションの大見出し → 細い罫線 → 説明文。
              ＝ /column（ColumnHeading）・/news・/reviews と【同じ作法】。
              ★ この形はサイト共通。数値（tracking-[0.35em] / w-24 の罫線 / max-w-xl の説明文）を
                動かすと /listing だけ揃わなくなる。変えるなら ColumnHeading 側と一緒に。
              ★ 文字色は実測でコントラスト比を取っている（白 #ffffff 上・ブラウザで実測）。
                アイブロウ pink-700 = 5.91:1（小文字なので 4.5:1 以上が必要・OK）／
                説明文 slate-600 = 7.58:1（旧 slate-500 は 4.76:1 だった＝濃くした）／
                見出しのグラデーション最明部 rose-500 = 3.75:1。
                ★ 見出しは 24px 以上の太字＝大きい文字の基準（3:1）で判定している。
                  ここを小さい文字に落とすと 3.75:1 では足りなくなるので、
                  文字サイズを下げるときは色も濃くすること。
                明るい側（pink-500 / rose-400 など）へ動かすと基準を割るので必ず測り直すこと。
                罫線の pink-400 は 2.76:1 だが aria-hidden の装飾なので対象外。
              ★ パンくずは左寄せのまま（/column・/news と同じ）。ここだけ中央にしない。
              ★ text-balance は説明文の行末が「す。」だけになるのを防ぐため。
                外すと PC で最終行が1〜2文字だけの見た目になる。 */}
          {/* ★ 第1584便（カッキーさん）: 上部の「LISTING／掲載について／ご案内文」は見た目から消した。
               ★ h1 は検索エンジン・読み上げ用に sr-only で残す（ページに h1 が無くならないように）。 */}
          <h1 className="sr-only">掲載について</h1>
        </div>

        {/* ページ別ヒーロー画像（/admin「ページ別ヒーロー画像設定」の listing 枠・2026-08-08 追加）。
            未設定なら何も描画しない。
            ★ 2026-08-17（第19便）に【画面幅いっぱい】へ変更した（オーナー要望）。
              そのため本文ラッパー（max-w-3xl px-4）の【外】に置いてある。
              中に戻すと左右16pxの余白が付いて全幅にならないので、動かすときは注意。 */}
        <PageHero url={hero} alt="掲載について" fullBleed />

        {/* ★★★ 第1301便（2026-10-08・カッキーさんの決定）: ここから下の5つのブロックを、画像から【文字（HTML）】に組み直した。
            料金と機能が変わったため（掲載料 月額120,000円（税別）の1本・創業掲載協力キャンペーン・予約ボードは出さない）。
            値は lib/listingPlan.ts。このあと、ブロックごとに画像を用意して差し替えていく予定。
            ★ どのブロックも帯は全幅＝本文ラッパー（max-w-3xl px-4）の【外】。中身は各部品が max-w-5xl で持つ。
            ★ これまでの画像（public/listing/*.webp）は消していない（いまはどこからも使っていない）。 */}

        {/* ★ 第1585・1586便（カッキーさん）: 「フクエスとは」「掲載店舗様でできること」の帯（ListingAbout）は消した。 */}

        {/* ★ 第1587便（カッキーさん）: 「お店の成長を支える、10の機能」（ListingFeatures）も消した。 */}

        {/* 料金プラン。
            ★ 順番が重要。10機能 → 料金 → 公式ホームページ → 問い合わせ。
              料金を先に見せることで、下の「初期費用0円・月額0円」が「掲載店の特典」として読める。 */}
        <ListingPricePlans />

        {/* 公式ホームページ（掲載店は初期費用0円・月額0円・年間のドメイン・サーバー維持費のみ）。行き先は /hp/templates。 */}
        <ListingHpPromo />

        {/* ★★ 掲載案内PDF（public/docs/fukues-listing-guide.pdf）。第1301便で古い料金のため外していたが、
            第1746便（2026-11-05）で 2026年11月版（営業資料・12ページ・月額120,000円＋CRM 30,000円・創業掲載特典）に差し替えて戻した。
            ★ 置き場所は「公式ホームページ」の後ろ・「掲載をご希望の店舗様へ」の前（CONTACT の矢印の真下をフォームにするため）。
            ★ 料金が変わったら PDF も作り直すこと（営業スタッフが LINE・SMS で同じ URL を送っている）。 */}
        <ListingGuidePdfLink />


        {/* 「掲載をご希望の店舗様へ」。★ 直下がフォームの帯。この2つの間に別の要素を挟まないこと。 */}
        <ListingContactHeading />

        {/* ── お問い合わせフォームの帯（2026-08-17 / 第20便で追加）──────────────
            ★ なぜ帯にしたか。PCではCONTACT画像が全幅（1521px）なのに対しフォームは768pxで、
              淡いページ背景の上に左右約390pxの空白を作って浮いて見えていた。
              フォームの幅を広げても直らない（入力欄が間延びするだけ）。
              直し方は「フォームを載せる土台を全幅で敷く」。中身は768pxのまま動かさない。

            ★ 背景色 #1f1f1e は、もともと CONTACT画像の【下端の実測色】に合わせた色。
              ★ 第1301便で見出しを文字にしたので、いまは「明るい見出し → 暗いフォームの帯」の切り替わりになっている。
              ★ 見出しを画像に戻すときは、画像の下端の色を測ってここを合わせること（ずれると帯の始まりに横線が1本入る）。
            ★ 暗い面なので、この中のテキスト色は通常のページと変える必要がある。
              slate-500 のままだと読めない。下の注記は #cbb89a、リンクは #f0b27a。
              ★ この帯の中に要素を足すときは色を必ず確認すること。

            ★ 帯はフォームと注記まで。「無料掲載について」以降は明るい背景に戻す。 */}
        <section className="w-full bg-[#1f1f1e]">
          <div className="max-w-3xl mx-auto px-4 pt-10 pb-12">
            <p className="text-sm font-black text-[#f5ead6] text-center mb-3.5">下記フォームよりお問い合わせください</p>

            {/* 掲載お問い合わせフォーム（未ログインで送信可・運営宛メール通知＋listing_inquiriesに保存） */}
            <ListingInquiryForm />

            <p className="text-xs text-[#cbb89a] leading-relaxed mt-3">
              メールでのお問い合わせも受け付けています：<a href="mailto:info@fukues.com" className="text-[#f0b27a] hover:underline">info@fukues.com</a>
            </p>
          </div>
        </section>

        <div className="max-w-3xl mx-auto px-4 pt-10 pb-10">

        {/* ── 無料掲載（テキスト掲載）の案内（2026-08-07 追加）──
            条件＝公式HPに3サイトのリンクバナー設置。確認後 /admin の「無料掲載枠」に手入力で
            /salons のテキスト一覧へ掲載する運用（free_salon_listings）。 */}
        <h2 className="text-lg font-bold text-slate-800 text-center mt-8 mb-3">無料掲載について</h2>
        <p className="text-sm text-slate-600 leading-relaxed mb-3">
          店舗様の公式ホームページに、3つの
          <a href="/banner" className="text-pink-600 hover:underline">リンクバナー</a>
          を設置いただいた店舗様は、<strong className="text-slate-800">無料で店舗一覧に掲載</strong>できます。
        </p>
        <div className="rounded-2xl border border-pink-100 bg-pink-50/50 px-4 py-3 mb-3">
          <p className="text-xs font-bold text-slate-700 mb-1.5">無料掲載の流れ</p>
          <ol className="list-decimal pl-5 space-y-1 text-sm text-slate-600 leading-relaxed">
            <li>
              <a href="/banner" className="text-pink-600 hover:underline">リンクバナーのページ</a>
              から3つのバナータグを取得し、公式ホームページに設置
            </li>
            <li>
              <a href="/banner/report" className="text-pink-600 hover:underline">設置報告フォーム</a>
              または上記フォーム・メールで、設置したページのURLをご連絡
            </li>
            <li>当事務局で設置を確認できましたら、店舗一覧に掲載いたします</li>
          </ol>
        </div>
        {/* ★ 第1589便（カッキーさん）: 掲載する項目を1行ずつに。括弧の注記（店舗ページの開設や…は含まれません）は外した
            ★ 第1710便（2026-11-01）: テキスト掲載に加えて 店舗カード（無料枠）＋店舗詳細ページ（無料）も掲載する旨を追記 */}
        <div className="text-sm text-slate-600 leading-relaxed mb-2">
          <p>
            無料掲載では<a href="/salons" className="text-pink-600 hover:underline">店舗一覧</a>に
          </p>
          <ul className="my-1 pl-1">
            <li>・店名</li>
            <li>・地域</li>
            <li>・電話番号</li>
            <li>・公式ホームページへのリンク</li>
          </ul>
          <p>をテキストで掲載させて頂きます。</p>
          <p className="mt-2">
            あわせて、店舗一覧の<strong className="text-slate-800">店舗カード（無料枠）</strong>と
            <strong className="text-slate-800">店舗詳細ページ（無料）</strong>も掲載いたします。
          </p>
        </div>
        <p className="text-xs text-slate-500 leading-relaxed mb-2">
          ※ 掲載期間中はバナーの設置継続をお願いします。バナーが確認できなくなった場合、掲載を終了することがあります。
        </p>

        <h2 className="text-lg font-bold text-slate-800 text-center mt-8 mb-3">掲載できる店舗について</h2>
        <p className="text-sm text-slate-600 leading-relaxed mb-2">
          以下に該当する店舗様の掲載はお断りしています。
        </p>
        <ul className="list-disc pl-5 space-y-1 text-sm text-slate-600 leading-relaxed">
          <li>法令に違反する営業を行っている、またはその疑いがある場合</li>
          <li>提供情報に虚偽がある場合</li>
          <li>その他、当事務局が掲載にふさわしくないと判断した場合</li>
        </ul>

        <div className="mt-10 text-sm text-slate-500 leading-relaxed text-right">
          <p>フクエス運営事務局</p>
        </div>
        </div>
      </main>

      {/* ─── Footer ──────────────────────────────────────── */}
      <SiteFooter inner="max-w-3xl" />
    </div>
    </Jp>
  );
}
