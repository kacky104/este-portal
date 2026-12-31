import type { Metadata } from "next";
import { CardLink } from '@/components/CardLink';
import { Logo } from '@/app/components/Logo';
import { ShuffledSalons, AreaLinkTabsBlock } from "./components/ShuffledSalons";
import { TherapistScroller } from "./components/TherapistScroller";
import { createPublicClient } from "./lib/supabase/public";
import HeaderImageSlider from "@/components/HeaderImageSlider";
import { fetchHeaderSlides } from "@/app/lib/headerSlider";
import { FeaturedSalonSlider } from "./components/FeaturedSalonSlider";
import { SavedSalonsMenu } from "./components/SavedSalonsMenu";
import { AccountMenu } from "./components/AccountMenu";
import { HamburgerMenu } from '@/app/components/HamburgerMenu';
import { VipLetterIcon } from "./components/VipLetterIcon";
import { fetchSalons, CARD_BOOST_WEIGHT, withBumpedFirst, fetchFreeListings } from "./lib/salons";
import { fetchSalonCardTabCounts } from "./lib/salonCardTabCounts";
import { FreeListingCards } from "./components/FreeListingCards";
import { weightedShuffleDaily } from "@/lib/shuffle";
import { getBusinessDateJST } from "@/lib/dutyStatus";
import { ALL_AREA, AREA_ORDER } from "./lib/areas";
import { readAllRows } from "@/lib/readAllRows";
import { getFeaturedSalons } from "./lib/featured";
import { fetchActiveRecommendedSalonBanners } from "./lib/recommendedSalonBanners";
import { RecommendedSalonBannerSlider } from "./components/RecommendedSalonBannerSlider";
import { fetchNewFaceTherapists } from "./lib/newFaceTherapists";
import { fetchSiteImage, LIST_MORE_CARD_KEY } from "./lib/siteImages";
import { NewFaceScroller } from "./components/NewFaceScroller";
import { fetchActiveTherapistPickupBanners } from "./lib/therapistPickupBanners";
import { TherapistPickupBanner } from "./components/TherapistPickupBanner";
import { fetchLatestSalonNews } from "./lib/salonNews";
import { SalonNewsList } from "./components/SalonNewsList";
import { toJsonLdString, buildFaqPageJsonLd } from "./lib/jsonLd";
import { TOP_SALON_LIST_INTRO, TOP_PAGE_FAQS } from "./lib/areaSeoContent";
import { fetchPublishedMainArticles } from "./lib/mainArticles";
import { ArticleCard } from "./column/ArticleCard";
import { HomeSearchBar } from "./components/HomeSearchBar";
import { SiteNoticeBanner } from '@/app/components/SiteNoticeBanner';
import { SiteFooter } from '@/app/components/SiteFooter';
import { MemberJoinPopup } from '@/app/components/MemberJoinPopup';
import { getAllApprovedReviews } from "./lib/reviews";
import { LatestReviewsBlock } from "./components/LatestReviewsBlock";

// TOPの WebSite 構造化データ（サイト名のリッチリザルト狙い）。
// サイト内検索ページが無いため potentialAction (SearchAction) は入れない。
const WEBSITE_JSON_LD: Record<string, unknown> = {
  '@context': 'https://schema.org/',
  '@type': 'WebSite',
  name: 'フクエス',
  alternateName: '福岡メンズエステポータル フクエス',
  url: 'https://fukues.com/',
};

// トップのクイックメニュー導線。モバイル＝エリアタブ直下／PC(lg)＝店舗新着情報の右列 で共用（定義はここに一元化）。
// 並び順は先頭2つがモバイル1段目（特徴・ランキング）、残り4つが2段目（日記・口コミ・新人・SNS）。
const QUICK_LINKS = [
  { href: '/therapists', label: '特徴で探す' },
  { href: '/ranking', label: '人気ランキング' },
  { href: '/diary', label: '写メ日記' },
  { href: '/reviews', label: '口コミ' },
  { href: '/therapist/new', label: '新人' },
  { href: '/x-shops', label: 'SNS' },
] as const;

// フィルタ判定／DB連動キー（変更不可）は areas.ts の AREA_ORDER に一元化。画面表示はすべて areaLabel() を通す。

// ISR：トップは10分キャッシュ（並び順のランダム化はクライアント側で行うため固定HTMLでよい）。
// オーナー編集時は /api/revalidate から revalidatePath('/') で即時更新する。
export const revalidate = 600;

// ★ 2026-10-19: TOP の canonical はこのページだけで宣言する（以前は layout.tsx にあり全ページへ受け継がれていた）。
export const metadata: Metadata = {
  alternates: { canonical: '/' },
};

export default async function Home() {
  // cookie を読まない匿名クライアント（ISR を効かせるため。公開データ専用）。
  const supabase = createPublicClient();
  const todayJST = getBusinessDateJST();

  // ── 互いに依存しない3処理を並列実行（往復の積み上がりを解消） ──
  // ピックアップは area=null の共通セット（＝トップ用）。地域ページは各エリアの設定を使う。
  const [salons, featuredSalons, todaySchedRes, recommendedBanners, newFaceTherapists, pickupBanners, salonNews, latestColumns, allReviews, moreCardImage, freeListings, therapistCountRes, reviewCountRes, diaryCountRes, salonCountRes, memberCountRes, headerSlides, cardTabCounts, freeTextCountRes] = await Promise.all([
    fetchSalons(supabase, { showOnTopOnly: true }), // トップは show_on_top=true のみ表示
    getFeaturedSalons(supabase, null),
    // ★ 第2252便（2026-12-31・カッキーさん OK）: 1,000件を超えても最後まで読む（readAllRows）。
    //   本日出勤総数は読んだ行を数えるので、1回 1,000件までの上限のままだと、全国で出勤が増えたときに 1,000 で止まる。
    readAllRows((lo, hi) => supabase
      .from('therapist_schedules')
      // therapists!inner→salons!inner の連鎖で、非表示サロン（anon RLSで不可視）所属の
      // 出勤を本日出勤総数のカウントから除外する。
      .select('start_time, end_time, therapists!inner(salons!therapists_salon_id_fkey!inner(id))')
      .eq('schedule_date', todayJST)
      .eq('is_active', true)
      .eq('therapists.salons.is_hidden', false)
      .order('therapist_id')
      .range(lo, hi)),
    // ピックアップ直下の「おすすめサロンバナー」（サロン紐づけ・ピックアップ同一オーバーレイ）。0件なら非表示。
    fetchActiveRecommendedSalonBanners(),
    // 新人セラピスト（is_new_face=true かつ60日以内）を新しい順に最大35件。サロンカード30枚目直下に挿入。0件なら非表示。
    fetchNewFaceTherapists(supabase, 35),
    // セラピストピックアップ枠（横長画像1枚・20枚目直下・クライアント抽選）。0件なら非表示。
    fetchActiveTherapistPickupBanners(),
    // サロン新着情報（ピックアップ直下・最新5件・1行×5段）。0件なら非表示。続きは /news。
    // ★ 第3引数 true ＝1店舗1件（守り1・設計メモ 追記37 §191）。同じ店で5枠が埋まらない。
    fetchLatestSalonNews(supabase, 5, true),
    // 本体コラム新着3件（FAQ直上のセクション）。0件なら非表示。/jobs トップの新着コラムと同方式。
    fetchPublishedMainArticles(3),
    // 新着の口コミ（スマホ=FAQ直下 / PC=右カラム）。0件なら非表示。
    // ★ /reviews と同じ関数を使う＝公開ルール（非表示店・非在籍セラピストを除く）が自動で揃う。
    // ★ 40件取るのは、この関数が「新着40件を取ってから公開フィルタ」する形だから。
    //   3件だけ取ると、非公開の口コミが混ざっていたときに3件に満たなくなる。
    getAllApprovedReviews(40),
    // 「一覧を見る」カードの画像（第218便・/admin で運営が置く。無ければ null＝グラデーション）。
    fetchSiteImage(supabase, LIST_MORE_CARD_KEY),
    // 無料掲載枠（listing_plan='free'）。TOP 最下部の簡易カード用。0件なら出さない（第368便）。
    fetchFreeListings(supabase),
    // ★ 第959便: h1 の下の「数字の帯」。件数だけ数える（head:true＝行は取らない）。★ 下駄は乗せない（実数のみ）。
    //   セラピスト＝/therapists と同じ条件（在籍中・非表示でない店）。
    supabase
      .from('therapists')
      .select('id, salons!therapists_salon_id_fkey!inner(id)', { count: 'exact', head: true })
      .eq('is_active', true)
      .eq('salons.is_hidden', false),
    //   口コミ＝承認済み（お店あても含む）。
    supabase
      .from('therapist_reviews')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'approved'),
    //   写メ日記＝/diary と同じ条件（非表示でない店）。
    supabase
      .from('diary_posts')
      .select('id, salons!inner(id)', { count: 'exact', head: true })
      .eq('salons.is_hidden', false)
      .eq('salons.listing_plan', 'standard'), // ★ 第2219便: /diary と同じ（無料掲載の店は数えない）
    // ★ 第963便: 掲載店舗＝非表示でない店（通常掲載＋無料掲載枠の合計）。
    supabase
      .from('salons')
      .select('id', { count: 'exact', head: true })
      .eq('is_hidden', false),
    // ★ 第963便: 会員数＝ログインできるアカウントの合計（一般会員・オーナー・セラピスト・fukuX）。
    //   SQL: supabase/migrations/20260929_public_member_count.sql（件数だけ返す関数）。★ 関数がまだ無い・失敗なら出さない。
    supabase.rpc('public_member_count'),
    // ★ 第1076便: hero スライダー（サーバーで読む・LCP）。読めなければ空＝hero 無し。
    fetchHeaderSlides(supabase).catch(() => []),
    // ★ 第1126便: 店舗カードのタブの数（写メ日記60時間以内＝第1239便で 48→60・公開中のクーポン）。全店ぶんを2本で読む。読めなければ空＝0件扱い。
    fetchSalonCardTabCounts(supabase),
    // ★ 第1710便: テキストのみの無料掲載（free_salon_listings・/admin 手入力・/salons に出る行）も掲載店舗に数える。
    //   salons の数と足す。表が無い・失敗なら 0（salons の数だけ出す）。
    supabase
      .from('free_salon_listings')
      .select('id', { count: 'exact', head: true })
      .eq('is_active', true),
  ]);

  // TOPに出すのは先頭3件だけ。続きは /reviews。
  const topReviews = allReviews.slice(0, 3);

  const todaySchedules = todaySchedRes.data;

  // 本日出勤セラピスト総数（off以外 = is_active かつ start/end が存在するすべて）。
  // クエリは上の Promise.all で並列取得済み（todaySchedRes）。
  const todayTherapistCount = (todaySchedules ?? []).filter(
    s => Boolean(s.start_time) && Boolean(s.end_time)
  ).length;

  const pickupTitle = "福岡のピックアップ店舗";

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">

      {/* WebSite 構造化データ（サイト名） */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJsonLdString(WEBSITE_JSON_LD) }} />
      {/* FAQPage 構造化データ（ページ下部に表示している Q&A と同一内容） */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJsonLdString(buildFaqPageJsonLd(TOP_PAGE_FAQS)) }} />

      {/* ─── Header ─────────────────────────────────────────── */}
      <header className="sticky top-0 z-50 bg-white/90 backdrop-blur-md border-b border-slate-200 shadow-sm">
        <div className="max-w-5xl mx-auto px-2 h-14 flex items-center justify-between">
          <Logo />
          <div className="flex items-center gap-5">
            <div className="flex items-center gap-2 sm:gap-2.5">
              <SavedSalonsMenu />
              <VipLetterIcon /><AccountMenu /><HamburgerMenu />
            </div>
          </div>
        </div>
      </header>

      <main>
        {/* ─── テスト運用中のお知らせ（共通コンポーネント化） ─── */}
        <SiteNoticeBanner />

        {/* ─── Header Image Slider ─────────────────────────────── */}
        {/* PCは全幅（フルブリード）表示。スマホは従来どおり左右余白つき（px-4）。 */}
        <section className="px-4 pt-6 pb-2 sm:px-0">
          <HeaderImageSlider slides={headerSlides} />
        </section>

        {/* ─── Hero ────────────────────────────────────────────── */}
        <section className="relative overflow-hidden bg-white pt-2.5 pb-2.5">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_50%_at_50%_-10%,rgba(236,72,153,0.06),transparent)]" />
          <div className="absolute bottom-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-pink-300/50 to-transparent" />

          <div className="relative max-w-5xl mx-auto px-4 text-center">
            {/* 見出し（ページ唯一の h1。ピンク→オレンジのグラデ帯＋白文字。角丸なし＝直角方針） */}
            <h1 className="bg-gradient-to-r from-[#FB923C] to-[#DB2777] text-white font-bold text-[clamp(14px,4.4vw,18px)] sm:text-[22px] leading-snug py-2.5 px-4 whitespace-nowrap">{/* ★ 第2210便: 狭いスマホで最後の「ト」だけ次の行に落ちていたので、幅に合わせて字を少し小さくして1行に収める */}
              福岡メンズエステ密着型ポータルサイト
            </h1>

            {/* ★ 第959便: 数字の帯（実数・10分ごとの ISR で自動的に増える）。数え取りに失敗した項目は出さない。 */}
            {(() => {
              const memberCount = memberCountRes.error ? null : Number(memberCountRes.data);
              const stats: { label: string; count: number | null; unit: string; href: string | null }[] = [
                // ★ 第1710便: 掲載店舗＝salons（非表示でない）＋テキストのみの無料掲載（表示中）。/salons の行数と同じ。
                {
                  label: '掲載店舗',
                  count: salonCountRes.count == null ? null : salonCountRes.count + (freeTextCountRes.error ? 0 : (freeTextCountRes.count ?? 0)),
                  unit: '店',
                  href: null,
                },
                { label: '福岡セラピスト', count: therapistCountRes.count, unit: '人', href: '/therapists' },
                { label: '口コミ', count: reviewCountRes.count, unit: '件', href: '/reviews' },
                { label: '写メ日記', count: diaryCountRes.count, unit: '件', href: '/diary' },
                { label: '会員', count: Number.isFinite(memberCount) ? memberCount : null, unit: '人', href: '/join' }, // ★ 第964便: 会員登録へ
              ].filter((x) => typeof x.count === 'number' && x.count > 0);
              if (stats.length === 0) return null;
              return (
                <div className="mt-1.5 -mx-4 sm:mx-0 grid" style={{ gridTemplateColumns: `repeat(${stats.length}, minmax(0, 1fr))` }}>
                  {stats.map((x) => {
                    const body = (
                      <>
                      <span className="block text-[18px] sm:text-[22px] font-bold leading-tight text-[#DB2777]">
                        {(x.count as number).toLocaleString('ja-JP')}
                        <span className="text-[11px] sm:text-xs font-bold ml-0.5">{x.unit}</span>
                      </span>
                      <span className="block text-[10px] sm:text-xs text-slate-500 leading-tight mt-0.5 whitespace-nowrap tracking-[-0.03em] sm:tracking-normal">{x.label}</span>
                      </>
                    );
                    return x.href ? (
                      <CardLink key={x.label} href={x.href} className="py-[5px] px-0 sm:px-1 hover:opacity-75 transition-opacity">{body}</CardLink>
                    ) : (
                      <div key={x.label} className="py-[5px] px-0 sm:px-1">{body}</div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        </section>


        {/* ─── Pickup Salons ───────────────────────────────────── */}
        {featuredSalons.length > 0 && (
          <section className="pt-5 pb-1.5 sm:py-10 bg-white border-t border-pink-50">{/* ★ 第2250便: スマホは、点と「エリアから探す」の間を半分に（44→22px。下の section の pt と合わせて） */}
            <div className="max-w-5xl mx-auto px-4">
              <div className="flex items-center gap-3 mb-4">
                {/* 短いタイトルは基準サイズ(1.25rem)のまま、長いタイトルだけ画面幅に応じて必要分だけ縮める */}
                <h2 className="font-bold whitespace-nowrap leading-tight" style={{ background: 'linear-gradient(to right, #ec4899, #f97316)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', backgroundClip: 'text', fontSize: `min(1.25rem, calc((100vw - 56px) / ${pickupTitle.length}))` }}>{pickupTitle}</h2>
              </div>
              <FeaturedSalonSlider salons={featuredSalons} />
            </div>
          </section>
        )}

        {/* ─── エリアから探す（★ 第1071便・カッキーさん: 店舗新着情報の【上】へ移動） ─────────────
            見出し＋エリアのタブ（リンク）＋検索＋クイックメニュー。並び・見た目は移動前（店舗一覧の頭）と同じ。
            ★ PC(lg)で新着があるときは、検索・メニューは新着情報の右列に出すので、ここでは lg:hidden（従来どおり）。 */}
        <section className="pt-2 sm:pt-4 bg-white">
          <div className="max-w-5xl mx-auto px-1 lg:px-4">
            <AreaLinkTabsBlock areas={[...AREA_ORDER]} currentArea={ALL_AREA} />
            {/* 店名・セラピスト名のリアルタイム検索＋クイック導線。エリアタブの直下に配置。 */}
            {/* PC(lg)では検索・クイックメニューを店舗新着情報の右列へ移設済みのため非表示。
                新着0件（＝右列ごと出ない）ときは従来どおりPCでもここに表示する。 */}
            <div className={`bg-white pt-1 pb-4 mb-2${salonNews.length > 0 ? ' lg:hidden' : ''}`}>
              {/* PC(lg)は「アイコン行＝左／検索バー＝右」の1行。モバイルは縦積み（検索→アイコン）。 */}
              <div className="flex flex-col lg:flex-row-reverse lg:items-center lg:gap-4">
                <div className="lg:flex-1 lg:min-w-0">
                  <HomeSearchBar />
                </div>
                <nav aria-label="クイックメニュー" className="w-full px-4 mt-3 lg:mt-0 lg:px-0 lg:w-[420px] lg:flex-shrink-0">
                <div className="space-y-1.5">
                  {/* 1段目：特徴で探す＋ランキング（2分割）／2段目：写メ日記・口コミ・新人・SNS（4分割）。
                      リンク定義は QUICK_LINKS（店舗新着情報の右列と共通）に一元化。 */}
                  <div className="grid grid-cols-2 gap-1.5">
                    {QUICK_LINKS.slice(0, 2).map((l) => (
                      <CardLink key={l.href} href={l.href} className="flex flex-col items-center justify-center gap-0.5 bg-white border border-slate-200 text-slate-600 px-2 py-2 hover:bg-slate-50 transition-colors">
                        <span className="text-[11px] font-bold whitespace-nowrap leading-none">{l.label}</span>
                      </CardLink>
                    ))}
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {QUICK_LINKS.slice(2).map((l) => (
                      <CardLink key={l.href} href={l.href} className="flex flex-col items-center justify-center gap-0.5 bg-white border border-slate-200 text-slate-600 px-2 py-2 hover:bg-slate-50 transition-colors">
                        <span className="text-[11px] font-bold whitespace-nowrap leading-none">{l.label}</span>
                      </CardLink>
                    ))}
                  </div>
                </div>
              </nav>
              </div>
            </div>
          </div>
        </section>

        {/* ─── Salon News（ピックアップ直下・最新5件） ─────────────
            見出しは「掲載サロン一覧」と同じグラデ帯（角丸なし＝直角方針）。右端に「もっと見る→」。 */}
        {salonNews.length > 0 && (
          // 上下の隙間はバナー圧縮に合わせて従来の半分（py-5/10→py-2.5/5）。
          // PC(lg)は「店舗新着情報＝左半分／検索＋クイックメニュー＝右半分」の2列。
          // 右列はエリアタブ直下の検索ブロックからの移設（あちらは新着があるとき lg:hidden）。
          // モバイルは従来どおり新着情報のみ（検索・メニューはエリアタブ直下のまま）。
          <section className="py-2.5 sm:py-5 bg-white border-t border-pink-50">
            <div className="max-w-5xl mx-auto px-4 lg:flex lg:items-stretch lg:gap-6">
              {/* 左：店舗新着情報（PCは半幅） */}
              <div className="lg:w-1/2 lg:min-w-0">
                {/* バナー縦幅は py-2→py-1 に圧縮（掲載サロン一覧と統一） */}
                <div
                  className="px-4 py-1.5 mb-1 flex items-center justify-between"
                  style={{ background: '#f1f5f9', borderBottom: '1px solid #e2e8f0' }}
                >
                  <h2 className="text-xl font-bold text-slate-600 leading-none flex items-center gap-2.5">
                    店舗新着情報
                  </h2>
                  <CardLink href="/news" className="text-xs font-bold text-pink-700 flex-shrink-0 hover:opacity-80 transition-opacity">
                    もっと見る →
                  </CardLink>
                </div>
                <SalonNewsList items={salonNews} />
              </div>

              {/* 右：お店・セラピスト検索＋クイックメニュー（PCのみ）。
                  items-stretch＋flex-1＋grid-rows-3 h-full で左列（新着5件）と高さを揃え、
                  ボタンが縦に伸びて右半分の空白を埋める。 */}
              <div className="hidden lg:flex lg:w-1/2 lg:min-w-0 lg:flex-col">
                <div
                  className="px-4 py-1.5 mb-1"
                  style={{ background: '#f1f5f9', borderBottom: '1px solid #e2e8f0' }}
                >
                  <h2 className="text-xl font-bold text-slate-600 leading-none">お店・セラピストを探す</h2>
                </div>
                <div className="mt-1.5">
                  <HomeSearchBar />
                </div>
                <nav aria-label="クイックメニュー" className="flex-1 min-h-0 px-4 mt-3">
                  <div className="grid grid-cols-2 grid-rows-3 gap-2 h-full">
                    {QUICK_LINKS.map((l) => (
                      <CardLink
                        key={l.href}
                        href={l.href}
                        className="flex items-center justify-center bg-white border border-slate-200 text-slate-600 hover:bg-pink-50/60 hover:border-pink-200 hover:text-pink-600 transition-colors"
                      >
                        <span className="text-sm font-bold whitespace-nowrap leading-none">{l.label}</span>
                      </CardLink>
                    ))}
                  </div>
                </nav>
              </div>
            </div>
          </section>
        )}

        {/* ─── Today's therapists ──────────────────────────────── */}
        <section className="pt-5 pb-[5px] sm:pt-10 sm:pb-5 bg-white border-t border-pink-50">
          <div className="max-w-5xl mx-auto px-4">
            <div className="flex items-center justify-between mb-1.5">
              {/* 見出しは /working（一覧ページ）と同じ「現在出勤中のセラピスト」で統一（2026-08-06）。
                  隣の「本日出勤総数」は意味が別（今日の出勤予定の総数）なのでそのまま。
                  2語増えた分、スマホ（〜639px）だけ見出しを text-lg・カウントを一段小さくして1行に収める
                  （従来の「出勤中のセラピスト」でも360px幅では2行に折り返していた）。sm以上は従来サイズ。 */}
              <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                <h2 className="text-lg sm:text-xl font-bold text-slate-900 whitespace-nowrap">現在出勤中のセラピスト</h2>
                <div className="flex items-baseline gap-0.5 flex-shrink-0">
                  <span className="text-[11px] sm:text-[13px]" style={{ color: '#db2777', fontWeight: 600 }}>本日出勤総数</span>
                  <span className="text-base sm:text-lg" style={{ background: 'linear-gradient(to right, #ec4899, #f97316)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent', fontWeight: 700 }}>{todayTherapistCount}</span>
                  <span className="text-[11px] sm:text-[13px]" style={{ color: '#db2777', fontWeight: 600 }}>人</span>
                </div>
              </div>
              {/* デスクトップのみ：タイトル行の右端に「一覧を見る →」 */}
              <CardLink
                href="/working"
                className="hidden sm:inline-flex items-center gap-1 text-sm font-bold flex-shrink-0"
                style={{
                  background: 'linear-gradient(to right, #ec4899, #f97316)',
                  WebkitBackgroundClip: 'text',
                  backgroundClip: 'text',
                  WebkitTextFillColor: 'transparent',
                  color: 'transparent',
                }}
              >
                一覧を見る →
              </CardLink>
            </div>
            <TherapistScroller showAge bleedMobile largeMobile moreImageUrl={moreCardImage} />
          </div>
        </section>

        {/* ─── Salon list ──────────────────────────────────────── */}
        {/* 上余白はタイトルバナー圧縮に合わせて半分（pt-4→pt-2）。 */}
        <section id="salons" className="pt-2 pb-12">
          {/* スマホは左右余白を px-4(16px)→px-1(4px) に詰めてカードを幅広に。PC(lg)は従来の16pxのまま。 */}
          {/* ★ 第1715便: xl 以上は3カラム（左：口コミ／中：カード／右：バナー）のため幅を広げる */}
          <div className="max-w-5xl xl:max-w-[1360px] mx-auto px-1 lg:px-4">
            {/* 地域バッジ列を最上部に出し、その下に見出し＋説明文→カード（heading で順序制御） */}
            {/* ★ sideNode: PCの右カラム（旧「PRこの枠は準備中です」）を新着口コミに差し替える。
                ★ 0件のときは undefined を渡す＝ShuffledSalons 側が元の「準備中」に戻る。
                  ここで <LatestReviewsBlock/> を常に渡してはいけない。中で null を返しても
                  【要素そのものは truthy】なので、?? のフォールバックが効かず枠が消える。 */}
            <ShuffledSalons
              sharedTherapistFeed
              moreImageUrl={moreCardImage}
              cardTabCounts={cardTabCounts}
              salons={withBumpedFirst(weightedShuffleDaily(salons, 'home', (s) => (s.cardBoost ? CARD_BOOST_WEIGHT : 1)))}
              areas={[...AREA_ORDER]}
              currentArea={ALL_AREA}
              tabsAsLinks
              hideAreaTabs
              showAge
              areaNextToDuty
              ratingAtBottom
              compactTherapists
              showSaveButton
              nameBanner
              wideDesktop
              mobileSingleColumn
              sideNode={topReviews.length > 0 ? <LatestReviewsBlock reviews={topReviews} variant="sidebar" /> : undefined}
              // ★ 第1715便（カッキーさん）: xl 以上では新着口コミを左の縦長カラムへ（右はバナー2枚だけ）。lg は従来どおり右。
              leftNode={topReviews.length > 0 ? <LatestReviewsBlock reviews={topReviews} variant="sidebar" /> : undefined}
              bleedTherapists
              largeThumbs
              insertBlocks={[
                // 10枚目直下：おすすめサロンバナー（カード幅・端に整列＝zoom:true）。
                ...(recommendedBanners.length > 0
                  ? [{ afterIndex: 10, node: <RecommendedSalonBannerSlider banners={recommendedBanners} />, zoom: true }]
                  : []),
                // 20枚目直下：セラピストピックアップ枠（横長画像1枚・クライアント抽選）。
                // zoom:false（等倍）＝新人一覧と同じ扱い。PC高さが h-64=256px ちょうどになる。
                ...(pickupBanners.length > 0
                  ? [{ afterIndex: 20, node: <TherapistPickupBanner banners={pickupBanners} />, zoom: false }]
                  : []),
                // 30枚目直下：新人セラピスト一覧（等倍＝zoom:false でカード肥大化を回避）。
                ...(newFaceTherapists.length > 0
                  ? [{ afterIndex: 30, node: <NewFaceScroller therapists={newFaceTherapists} moreImageUrl={moreCardImage} />, zoom: false }]
                  : []),
                // 一番下：無料掲載枠の簡易カード（第368便）。0件なら出さない。
                // ★ afterIndex は MAX_SAFE_INTEGER＝「必ず最後」。カード総数を入れてはいけない：
                //   カードが30枚未満のとき（今はそう）、10/20/30 のブロックはどれも末尾に押し出されて afterIndex 順に並ぶので、
                //   総数（例: 12）を入れるとおすすめバナー(10)の次・ピックアップ(20)と新人(30)の【前】に出てしまう。
                ...(freeListings.length > 0
                  ? [{ afterIndex: Number.MAX_SAFE_INTEGER, node: <FreeListingCards items={freeListings} />, zoom: false }]
                  : []),
              ]}
              heading={
                <>
                  {/* バナー縦幅 py-1・下余白 mb-1 はサロン新着情報と統一の圧縮のまま。
                      エリアページと同方式：タイトルバー自体を summary にしたアコーディオンで、
                      クリックで福岡市の紹介文（SSR済み＝閉じていてもSEO評価される）を開閉。初期は閉。
                      トップは show_on_top=true のサロンのみ表示＝福岡市内中心の運用（タイトルもそれに合わせた）。 */}
                  <details className="group mb-4">
                    <summary
                      className="px-4 py-1.5 flex items-center gap-3 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden"
                      style={{ background: '#f1f5f9', borderBottom: '1px solid #e2e8f0' }}
                    >
                      <h2 className="text-xl font-bold text-slate-600 leading-none min-w-0 flex-1">
                        福岡市掲載店舗一覧
                      </h2>
                      <svg
                        width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                        strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                        className="flex-shrink-0 text-slate-400 transition-transform duration-200 group-open:rotate-180"
                      >
                        <path d="M6 9l6 6 6-6" />
                      </svg>
                    </summary>
                    <div className="pt-2.5 pb-1 space-y-2">
                      {TOP_SALON_LIST_INTRO.map((para, i) => (
                        <p key={i} className="text-[13px] leading-relaxed text-slate-500">{para}</p>
                      ))}
                    </div>
                  </details>
                </>
              }
            />

            {/* ─── 新着コラム（最新3件・0件なら非表示）。フッターより強い内部リンクとして
                トップ本文から /column へ導線を張る（/jobs トップの新着コラムと同方式）。 ─── */}
            {latestColumns.length > 0 && (
              <section className="mt-12">
                {/* FAQと同じアコーディオン（見出しが summary・初期閉・SSR済みでSEO評価は不変）。
                    外側は named group（group/columns）＝ArticleCard 内の無印 group（hover演出）と干渉しない。 */}
                <details className="group/columns">
                  <summary className="flex items-center gap-2.5 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden">
                    <h2 className="text-base font-bold text-slate-900 min-w-0 flex-1">新着コラム</h2>
                    <svg
                      width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                      strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                      className="flex-shrink-0 text-pink-400 transition-transform duration-200 group-open/columns:rotate-180"
                    >
                      <path d="M6 9l6 6 6-6" />
                    </svg>
                  </summary>
                  <div className="pt-3">
                    <ul className="space-y-3">
                      {latestColumns.map((a) => (
                        <li key={a.id}>
                          <ArticleCard article={a} />
                        </li>
                      ))}
                    </ul>
                    <div className="flex justify-center mt-4">
                      <CardLink
                        href="/column"
                        className="text-xs font-bold px-5 py-2 rounded-full border border-pink-200 text-pink-700 transition-colors hover:bg-pink-50"
                      >
                        コラムをもっと見る →
                      </CardLink>
                    </div>
                  </div>
                </details>
              </section>
            )}

            {/* ─── よくある質問（福岡市全体・一般向け。エリアページのFAQと重複させない） ───
                エリアページと同じ二段折り畳み：見出し（縦バー＋h2）が summary・中のQ&Aも details。
                内容はSSRでHTMLに含まれるため、閉じていてもSEO評価は変わらない。
                外側は named group（group/faq）＝内側Q&A（無印 group）の▽回転と干渉しない。 */}
            <section className="mt-12">
              <details className="group/faq">
                <summary className="flex items-center gap-2.5 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden">
                  <h2 className="text-base font-bold text-slate-900 min-w-0 flex-1">
                    福岡メンズエステのよくある質問
                  </h2>
                  <svg
                    width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                    strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                    className="flex-shrink-0 text-pink-400 transition-transform duration-200 group-open/faq:rotate-180"
                  >
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </summary>
                <div className="space-y-2.5 pt-3">
                  {TOP_PAGE_FAQS.map((f) => (
                    <details
                      key={f.q}
                      className="group rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden"
                    >
                      <summary className="flex items-start justify-between gap-3 p-4 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden hover:bg-slate-50/60 transition-colors">
                        <span className="flex items-start gap-2 min-w-0">
                          <span className="flex-shrink-0 text-pink-500 font-black text-sm leading-6">Q.</span>
                          <span className="text-sm font-bold text-slate-800 leading-6 break-words">{f.q}</span>
                        </span>
                        <svg
                          width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                          strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
                          className="flex-shrink-0 mt-1.5 text-pink-400 transition-transform duration-200 group-open:rotate-180"
                        >
                          <path d="M6 9l6 6 6-6" />
                        </svg>
                      </summary>
                      <div className="px-4 pb-4 flex items-start gap-2 border-t border-slate-100 pt-3">
                        <span className="flex-shrink-0 text-slate-400 font-black text-sm leading-6">A.</span>
                        <p className="text-sm text-slate-600 leading-relaxed break-words">{f.a}</p>
                      </div>
                    </details>
                  ))}
                </div>
              </details>
            </section>

            {/* ─── 新着の口コミ（スマホのみ・よくある質問の直下）───
                PCは右カラム（ShuffledSalons の sideNode）に出しているので lg では隠す＝二重に出さない。 */}
            <LatestReviewsBlock reviews={topReviews} variant="section" mobileOnly />

            {/* ─── 福岡のメンズエステ店一覧（/salons）への導線 ───
                見出しは無し。中央の丸ボタンのみで /salons へ内部リンク。 */}
            <section className="mt-12">
              <div className="flex justify-center">
                <CardLink
                  href="/salons"
                  className="text-xs font-bold px-5 py-2 rounded-full border border-pink-200 text-pink-700 transition-colors hover:bg-pink-50"
                >
                  福岡のメンズエステ店一覧を見る→
                </CardLink>
              </div>
            </section>
          </div>
        </section>
      </main>

      {/* ─── Footer ─────────────────────────────────────────── */}
      <SiteFooter inner="max-w-5xl" className="border-t border-slate-200 bg-white py-8 mt-2" showBrand />

      {/* ★ 第1618便: スクロールで左下から「フクエス会員募集中!!」がポンっと出る（スマホのみ・未ログインの人だけ）→ /join/easy */}
      <MemberJoinPopup />
    </div>
  );
}

