import { getCalendarDateJST } from '@/lib/dutyStatus';
import Link from "next/link";
import { CardLink } from '@/components/CardLink';
import { PointShopBadgeCenter } from "@/app/components/PointShopBadgeCenter";
import type { Metadata } from "next";
import { areaLabel } from "@/app/lib/areaLabel";
import { truncatePlain } from "@/app/lib/truncatePlain";
import { toJsonLdString, buildBreadcrumbJsonLd } from "@/app/lib/jsonLd";
import { Logo } from '@/app/components/Logo';
import { SavedSalonsMenu } from '@/app/components/SavedSalonsMenu';
import { AccountMenu } from '@/app/components/AccountMenu';
import { HamburgerMenu } from '@/app/components/HamburgerMenu';
import { VipLetterIcon } from '@/app/components/VipLetterIcon';
import PageViewLogger from '@/app/components/PageViewLogger';
import { notFound } from "next/navigation";
import { createPublicClient } from "@/app/lib/supabase/public";
import { FreeSalonPage } from "./FreeSalonPage";
import { sanitizeInternalPath } from "@/app/lib/safeLink";
import { getTheme, breadcrumbCurrentColor, type ThemeKey } from "@/app/lib/themes";
import { getBusinessDateJST } from "@/lib/dutyStatus";
import { paymentMethodLabel } from "@/app/lib/paymentMethods";

// クイックナビ3カード専用の配色（テーマ連動）。テーマ色の薄い地＋同系の濃いアイコン/文字でコントラストを確保。
// 黒のみ暗い地＋ゴールド。未設定/不明テーマは getTheme が white に正規化するためフォールバックも white。
const QUICKNAV_COLORS: Record<ThemeKey, { bg: string; border: string; icon: string; text: string }> = {
  white:  { bg: '#F4F3EF', border: '#CFCDC6', icon: '#3A3A38', text: '#3A3A38' },
  black:  { bg: '#2B2A26', border: '#6B5A2E', icon: '#D4AF52', text: '#E6C878' },
  pink:   { bg: '#FBEAF0', border: '#ED93B1', icon: '#993556', text: '#72243E' },
  blue:   { bg: '#E6F1FB', border: '#85B7EB', icon: '#185FA5', text: '#0C447C' },
  red:    { bg: '#FCEBEB', border: '#F09595', icon: '#A32D2D', text: '#791F1F' },
  purple: { bg: '#EEEDFE', border: '#AFA9EC', icon: '#3C3489', text: '#26215C' },
  green:  { bg: '#E7F6EC', border: '#86C99B', icon: '#1E7A45', text: '#12522F' },
  yellow: { bg: '#FBF3DE', border: '#E6C56A', icon: '#9A6B12', text: '#6E4A0C' },
  gold:   { bg: '#F8F1DC', border: '#D9C077', icon: '#8A6410', text: '#5F460B' },
  silver: { bg: '#EFF1F4', border: '#B7BEC9', icon: '#4B5563', text: '#374151' },
};

// 本日出勤数のハートバッジ専用の配色（テーマ連動）。fill=ハートの塗り / num=数字色（黒のみ濃い文字）。
const HEART_COLORS: Record<ThemeKey, { fill: string; num: string }> = {
  white:  { fill: '#3A3A38', num: '#ffffff' },
  black:  { fill: '#D4AF52', num: '#2B2A26' },
  pink:   { fill: '#D4537E', num: '#ffffff' },
  blue:   { fill: '#2576CC', num: '#ffffff' },
  red:    { fill: '#D63A3A', num: '#ffffff' },
  purple: { fill: '#6258C7', num: '#ffffff' },
  green:  { fill: '#2E9E5B', num: '#ffffff' },
  yellow: { fill: '#E0A92E', num: '#ffffff' },
  gold:   { fill: '#C39A2A', num: '#ffffff' },
  silver: { fill: '#6B7280', num: '#ffffff' },
};
import { SalonTherapists, SalonAllTherapists, SalonNewFaceTherapists } from "@/components/SalonTherapists";
import { fetchSalonTherapists } from "@/app/lib/salonTherapists";
import { loadTherapistNews } from "@/app/lib/therapistNews";
import { AutoFitLine } from "@/app/components/AutoFitLine";
import { SalonDiaryCircles } from "@/components/DiarySection";
import SalonHeaderSlider from "@/components/SalonHeaderSlider";
import { AutoFitText } from "@/app/components/AutoFitText";
import { SalonMobileNav, SalonNavBurgerButton } from "./SalonMobileNav";
import { InfoTelLink } from "@/app/components/InfoTelLink";
import { buildSalonNavItems } from "./salonNavItems";
import { isSalonBookable } from "./salonBookable";
import { SalonActionButtons } from "./SalonActionButtons";
import { CollapsibleCourses } from "./CollapsibleCourses";
import { CollapsibleSection } from "./CollapsibleSection";
import { ViewHistoryLogger } from "@/app/components/ViewHistoryLogger";
import { ImasuguCountBadge } from "@/app/components/ImasuguCountBadge";
import { getSalonReviewStats, getLatestReviewsForSalons } from "@/app/lib/reviews";
import { LatestReviewsBlock } from "@/app/components/LatestReviewsBlock";
import { fetchActiveJobsBySalon } from "@/app/lib/jobs";
import { Stars } from "@/app/components/Stars";
import SalonScrollPopup from "@/app/components/SalonScrollPopup";
import { SiteNoticeBanner } from '@/app/components/SiteNoticeBanner';
import { SiteFooter } from '@/app/components/SiteFooter';

// ISR：600秒ごとに再生成（保存時は /api/revalidate で即時無効化。これは即時破棄が
// 届かなかった場合の保険）。
// ★ 第1895便: 60秒 → 600秒に戻す。巡回が来るたびに作り直しが起き、Vercel の ISR Writes が増えていたため。
//   ★ 店舗の下のページ（/therapists・/schedule など）と公式HPはもともと600秒。保存・取り込みは即時無効化で反映される。

// ビルド時に全サロンの詳細ページを事前生成（dynamicParams=true のままなので新規サロンは初回アクセスで生成）。
export async function generateStaticParams() {
  const supabase = createPublicClient();
  const { data } = await supabase.from('salons').select('id');
  return (data ?? []).map((s) => ({ id: String(s.id) }));
}

// サロン詳細のメタデータ。本体と同じ salons テーブルからメタ用に軽量再取得する
// （同一リクエスト内でも supabase-js 経由のためメモ化は効かないが、ISR 600s なので実害なし）。
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const supabase = createPublicClient();
  const [{ data: row }, { data: imageRows }] = await Promise.all([
    supabase
      .from('salons')
      .select('name, area, description, appeal, is_hidden')
      .eq('id', Number(id))
      .single(),
    supabase
      .from('salon_images')
      .select('image_url')
      .eq('salon_id', Number(id))
      .order('display_order', { ascending: true })
      .limit(1),
  ]);

  // 非表示サロン・データなしは本体側で notFound 済み。メタは空を返す。
  if (!row || row.is_hidden) return {};

  const name = (row.name as string) ?? '';
  const label = areaLabel(row.area as string | null);
  // ★ 第1374便（2026-10-10・カッキーさん）: 店名で探す人が知りたいこと（口コミ・料金・出勤）を、検索結果で切れない前半に入れる。
  //   下層ページ（subpageMetadata.ts の「店名の口コミ｜…」）と同じ並び。★ 店名は先頭のまま。
  const title = `${name}の口コミ・料金・出勤情報｜${label}のメンズエステ【フクエス】`;
  const description =
    truncatePlain(row.description as string | null, 90) ||
    truncatePlain(row.appeal as string | null, 90) ||
    `福岡・${label}のメンズエステ「${name}」の店舗情報・在籍セラピスト・口コミをフクエスでチェック。`;
  // SNSシェア画像：サロン画像1枚目（無ければ共通OGP）。canonical/og:url は相対パス（metadataBase で解決）。
  const image = (imageRows?.[0]?.image_url as string | undefined) || '/ogp.png';

  return {
    title,
    description,
    alternates: { canonical: `/salon/${id}` },
    openGraph: {
      title,
      description,
      url: `/salon/${id}`,
      siteName: 'フクエス',
      type: 'website',
      images: [{ url: image }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [image],
    },
  };
}

const SITE_URL = 'https://fukues.com';

// 日本の郵便番号「NNN-NNNN」形式かどうか。JSON-LD へ出す前の最終ゲート（求人側と同じ方針）。
function isValidPostalCode(v: string | null): boolean {
  return !!v && /^\d{3}-\d{4}$/.test(v);
}

// 住所文字列の先頭から市区町村（addressLocality 用）を取り出す。
// 「福岡市博多区」「北九州市小倉北区」「久留米市」「糟屋郡志免町」等にマッチ。
// 確実に取れたときだけ返し、取れなければ undefined（誤った自治体名を出すより省略が安全）。
function localityFromAddress(address: string): string | undefined {
  const rest = address.replace(/^福岡県/, '');
  const m = rest.match(/^((?:福岡市|北九州市)[぀-龯]{1,4}区|[぀-龯]{2,6}市|[぀-龯]{1,4}郡[぀-龯]{1,6}(?:町|村))/);
  return m ? m[1] : undefined;
}

// サロン詳細の HealthAndBeautyBusiness（LocalBusinessサブタイプ）構造化データ。
// ページ本体が取得済みの salon／画像／口コミ統計から組み立てる（追加クエリ不要）。
// ※openingHours は入れない：DBの hours は自由文字列で schema.org 書式に確実変換できないため。
// ※aggregateRating は画面表示（salonReviewStats）と一致させる。0件のときは出さない（構造化データエラー回避）。
function buildSalonJsonLd(
  salon: {
    id: number;
    name: string;
    area: string;
    area2: string;
    address: string;
    phone: string;
    price: string;
    officialUrl: string | null;
    fukuxUrl: string | null;
    lineUrl: string | null;
    postalCode: string | null;
  },
  images: string[],
  reviewStats: { avgOverall: number | null; count: number },
): Record<string, unknown> {
  const ld: Record<string, unknown> = {
    '@context': 'https://schema.org/',
    '@type': 'HealthAndBeautyBusiness',
    name: salon.name,
    url: `${SITE_URL}/salon/${salon.id}`,
    address: {
      '@type': 'PostalAddress',
      streetAddress: salon.address,
      // addressLocality（市区町村）は住所から確実に取れたときだけ出す。
      addressLocality: localityFromAddress(salon.address),
      // postalCode は「NNN-NNNN」形式のときだけ（求人 JobPosting と同じゲート）。
      postalCode: isValidPostalCode(salon.postalCode) ? salon.postalCode! : undefined,
      addressRegion: '福岡県',
      addressCountry: 'JP',
    },
    areaServed: salon.area2
      ? [areaLabel(salon.area), areaLabel(salon.area2)]
      : areaLabel(salon.area),
  };
  if (salon.phone) ld.telephone = salon.phone;
  if (images.length > 0) ld.image = images;
  if (salon.price) ld.priceRange = salon.price;
  // sameAs は同一店舗の別プロフィール（公式サイト・fukuX・LINE）。空は落とす。
  const sameAs = [salon.officialUrl, salon.fukuxUrl, salon.lineUrl].filter(Boolean);
  if (sameAs.length > 0) ld.sameAs = sameAs;
  // 口コミがある場合のみ。ratingValue は画面表示（toFixed(1)）と一致させる。
  if (reviewStats.count > 0 && reviewStats.avgOverall !== null && reviewStats.avgOverall > 0) {
    ld.aggregateRating = {
      '@type': 'AggregateRating',
      ratingValue: Number(reviewStats.avgOverall.toFixed(1)),
      reviewCount: reviewStats.count,
    };
  }
  return ld;
}

export default async function SalonPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const supabase = createPublicClient();

  // 第1段：id だけに依存する独立クエリを並列取得。
  const couponTodayJST = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date());
  const announcementCutoff = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  const [
    { data: row, error },
    { data: imageRows },
    { data: salonTherapistRows },
    { count: couponCountRaw },
    { count: announcementCountRaw },
  ] = await Promise.all([
    supabase
      .from('salons')
      .select('id, name, rating, review_count, tags, price, area, area2, hours, description, appeal, phone, address, access, closed_days, courses, course_note, theme, official_url, fukux_url, line_url, payment_methods, is_hidden, dispatch_type, postal_code, listing_plan, booking_enabled, booking_courses')
      .eq('id', Number(id))
      .single(),
    supabase
      .from('salon_images')
      .select('image_url, mobile_image_url')
      .eq('salon_id', Number(id))
      .order('display_order', { ascending: true })
      .limit(3),
    supabase
      .from('therapists')
      .select('id')
      .eq('salon_id', Number(id))
      // ★ 第1546便: 非公開は数えない・出勤や日記の有無の判定にも入れない（ほかの公開ページと同じ）
      .eq('is_active', true),
    supabase
      .from('coupons')
      .select('id', { count: 'exact', head: true })
      .eq('salon_id', Number(id))
      .eq('is_published', true)
      .or(`valid_until.is.null,valid_until.gte.${couponTodayJST}`),
    supabase
      .from('announcements')
      .select('id', { count: 'exact', head: true })
      .eq('salon_id', Number(id))
      .eq('is_published', true)
      .gte('published_at', announcementCutoff),
  ]);

  // 非表示サロンは公開側から隠す（RLSに加え明示チェックで多重防御。直URLアクセスは404）。
  if (error || !row || row.is_hidden) notFound();

  // ★ 無料掲載枠（第368便）：店舗基本情報と口コミだけの簡易ページ。第2段の取得（出勤・日記・壁紙・在籍）はしない。
  if (row.listing_plan === 'free') {
    return <FreeSalonPage id={Number(id)} row={row} />;
  }

  const salonImages = (imageRows ?? []).map(r => ({
    pc:     r.image_url        as string,
    mobile: (r.mobile_image_url as string | null) ?? null,
  }));

  const salon = {
    id:          row.id as number,
    name:        (row.name as string) ?? '',
    rating:      (row.rating as number) ?? 0,
    reviewCount: (row.review_count as number) ?? 0,
    tags:        (row.tags as string[]) ?? [],
    price:       (row.price as string) ?? '',
    area:        (row.area as string) ?? '',
    area2:       (row.area2 as string) ?? '',
    hours:       (row.hours as string) ?? '',
    description: (row.description as string) ?? '',
    appeal:      (row.appeal as string) ?? '',
    courses:     ((row.courses as { name: string; duration: string; price: string }[] | null) ?? []),
    // 料金表の備考（salons.course_note）。未入力なら CoursesContent 側で欄ごと出さない。
    courseNote:  (row.course_note as string | null) ?? null,
    phone:       (row.phone as string) ?? '',
    address:     (row.address as string) ?? '',
    access:      (row.access as string) ?? '',
    closedDays:  (row.closed_days as string) ?? '',
    paymentMethods: (row.payment_methods as string[] | null) ?? [],
    officialUrl: (row.official_url as string | null) ?? null,
    fukuxUrl:    (row.fukux_url as string | null) ?? null,
    lineUrl:     (row.line_url as string | null) ?? null,
    // ★ 第1612便: ネット予約を受け付けているか（受付ON＋有効な予約コースが1つ以上）。
    //   追従バナーのネット予約ボタンを出すかどうかだけに使う（上のボタン行は従来どおり常時表示）。
    //   コースの判定は /salon/[id]/book の parseBookingCourses と同じ条件。
    bookable: isSalonBookable(row.booking_enabled, row.booking_courses),
    // 掲載・出張区分（'none'=出張なし / 'available'=出張あり / 'only'=出張専門）
    dispatchType: (row.dispatch_type as 'none' | 'available' | 'only' | null) ?? 'none',
    // 構造化データ専用（求人 JobPosting と共用のカラム）。画面には表示しない。
    postalCode:   (row.postal_code as string | null) ?? null,
  };

  const theme = getTheme(row.theme as string | null);

  // 詳細ページバナー（最大3・有効時のみ）。/mypage 店舗装飾で設定。
  // 列が未追加の環境でも本体表示を壊さないよう単独取得（失敗＝バナー無し扱い）。
  const { data: bannerRow } = await supabase
    .from('salons')
    .select('detail_banner_enabled, detail_banner_image_url, detail_banner_link, detail_banner_image_url2, detail_banner_link2, detail_banner_image_url3, detail_banner_link3, detail_banner_image_url_sp, detail_banner_image_url2_sp, detail_banner_image_url3_sp')
    .eq('id', Number(id))
    .maybeSingle();
  // PC用（imgPc）とSP用（imgSp）の2枚構成。片方しか無いスロットは、あるほうを両画面で使う。
  const detailBanners = (bannerRow && bannerRow.detail_banner_enabled)
    ? [
        { pc: bannerRow.detail_banner_image_url  as string | null, sp: bannerRow.detail_banner_image_url_sp  as string | null, link: sanitizeInternalPath(bannerRow.detail_banner_link  as string | null) },
        { pc: bannerRow.detail_banner_image_url2 as string | null, sp: bannerRow.detail_banner_image_url2_sp as string | null, link: sanitizeInternalPath(bannerRow.detail_banner_link2 as string | null) },
        { pc: bannerRow.detail_banner_image_url3 as string | null, sp: bannerRow.detail_banner_image_url3_sp as string | null, link: sanitizeInternalPath(bannerRow.detail_banner_link3 as string | null) },
      ]
        .map((b) => ({ imgPc: b.pc || b.sp, imgSp: b.sp || b.pc, link: b.link }))
        .filter((b): b is { imgPc: string; imgSp: string; link: string } => Boolean(b.imgPc))
    : [];
  // ★ 第1444便: フクエスポイント加盟店の札。★ 列が未追加（SQL 前）・読めないときは出さない（本体の表示を壊さないよう単独取得）
  const { data: pointRow } = await supabase.from('salons').select('points_member, crm_until').eq('id', Number(id)).maybeSingle();
  const isPointShop = !!pointRow && pointRow.points_member === true && !!pointRow.crm_until && String(pointRow.crm_until).slice(0, 10) >= getCalendarDateJST();
  const qn = QUICKNAV_COLORS[theme.key];
  const heart = HEART_COLORS[theme.key];

  // 在籍セラピスト（本日出勤数の集計に使用）。第1段で取得済み。
  // ※「今すぐ数」は時刻ベース判定のためサーバー（ISRキャッシュ対象）では計算せず、
  //   クライアントの ImasuguCountBadge でマウント時の現在時刻で算出する。
  const therapistRowsForCount = salonTherapistRows ?? [];
  const therapistIds = therapistRowsForCount.map(t => t.id);

  // 発行中クーポン枚数（公開ページ /salon/[id]/coupon と同一ロジック）。第1段で取得済み。
  const couponCount = couponCountRaw ?? 0;
  // お知らせの48時間以内投稿数（公開ページ /salon/[id]/news の「NEW!!」と同一ロジック）。第1段で取得済み。
  const announcementRecentCount = announcementCountRaw ?? 0;

  // 第2段：第1段の結果（therapistIds / theme.key）に依存するクエリを並列取得。
  // therapistIds が空のときは .in('therapist_id', []) が0件を返すため、件数は従来どおり0になる。
  const today = getBusinessDateJST();
  const diaryCutoff = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  const [schedRes, diaryRes, wallpaperRes, allTherapists, therapistNews] = await Promise.all([
    supabase
      .from('therapist_schedules')
      .select('therapist_id, is_active, start_time, end_time')
      .in('therapist_id', therapistIds)
      .eq('schedule_date', today),
    supabase
      .from('diary_posts')
      .select('id', { count: 'exact', head: true })
      .in('therapist_id', therapistIds)
      .gte('created_at', diaryCutoff),
    supabase
      .from('theme_wallpapers')
      .select('image_url')
      .eq('theme_key', theme.key)
      .maybeSingle(),
    // 在籍セラピスト一覧セクション用。props で渡すことで初期HTMLに
    // <a href="/therapist/[id]"> が載る（SEO対応 2026-07-28）。
    fetchSalonTherapists(Number(id), supabase),
    // ★ 第1419便: セラピストNEWS（写メ日記の下のブロック）。題名だけ使う
    // ★ 第1427便（カッキーさん）: 店舗トップは最新の1本だけ（以前は3本）
    loadTherapistNews(supabase, Number(id), 1),
  ]);

  // 本日出勤セラピスト数（GridCardの「N名」と同一ロジック：当日の is_active スケジュールを持つ人数）。
  // 本日の出勤総数（出勤予定・出勤中・受付終了の合計＝お休み除く。is_active かつ start/end が存在する人数）。
  let onDutyCount = 0;
  let todayScheduledCount = 0;
  {
    const activeRows = (schedRes.data ?? []).filter(r => Boolean(r.is_active));
    onDutyCount = new Set(activeRows.map(r => String(r.therapist_id))).size;
    todayScheduledCount = new Set(
      activeRows
        .filter(r => Boolean(r.start_time) && Boolean(r.end_time))
        .map(r => String(r.therapist_id))
    ).size;
  }

  // 写メ日記の48時間以内投稿数（このサロン所属セラピストの diary_posts を created_at で集計）。
  const diaryRecentCount = diaryRes.count ?? 0;

  const wallpaperRow = wallpaperRes.data;
  const wallpaperUrl = (wallpaperRow?.image_url as string | undefined) ?? null;

  // 壁紙画像をテーマ背景色で薄く覆い、読みやすさを確保。
  // background-attachment: fixed はモバイルで無視されるため、固定配置のレイヤーで実装。
  const bgLayerStyle: React.CSSProperties = {
    backgroundColor: theme.bg,
    ...(wallpaperUrl
      ? {
          backgroundImage: `linear-gradient(${theme.bg}D9, ${theme.bg}D9), url(${wallpaperUrl})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        }
      : {}),
  };

  // 店舗の口コミ評価（在籍セラピストへの承認済み口コミを束ねて計算）。
  // getSalonReviewStats は内部で createPublicClient を使う（cookies() を呼ばない）ため ISR を壊さない。
  const salonReviewStats = await getSalonReviewStats(Number(id));
  // 評価カードの直下に出す新着3件。★ この店舗の在籍セラピストへの承認済みだけ（公開ルールは一覧と同じ）。
  //   0件なら LatestReviewsBlock が何も出さない。
  const salonLatestReviews = await getLatestReviewsForSalons([Number(id)], 3);

  // 掲載中のセラピスト求人（あれば「求人情報」セクションを出す。createPublicClient 内部使用で ISR を壊さない）。
  const salonJobs = await fetchActiveJobsBySalon(Number(id));

  // 「女性求人」アイコンのリンク先：アクティブな求人があればその求人詳細へ。
  // フクエスワーク未契約・準備中（アクティブ求人ゼロ）の店舗は null＝リンクを張らず、
  // fukuX 未設定時と同じ「薄いクリック不可」表示にする（準備中ページへは飛ばさない）。
  // 判定は上で取得済みの salonJobs を再利用（追加クエリ不要）。
  const activeJobHref = salonJobs.length > 0 ? `/jobs/${salonJobs[0].id}` : null;

  // 女性求人セルの中身（リンク時／無効時で共通。lucide HeartHandshake グリフをインライン化）。
  const jobsCellInner = (
    <>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0" style={{ color: qn.icon }}>
        <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
        <path d="M12 5 9.04 7.96a2.17 2.17 0 0 0 0 3.08c.82.82 2.13.85 3 .07l2.07-1.9a2.82 2.82 0 0 1 3.79 0l2.96 2.66" />
        <path d="m18 15-2-2" />
        <path d="m15 18-2-2" />
      </svg>
      <span className="text-[11px] sm:text-sm font-bold leading-none whitespace-nowrap" style={{ color: qn.text }}>女性求人</span>
    </>
  );

  // 店舗基本情報の中身（スマホ=サロンについての下／デスクトップ=右サイドバー の2箇所で共用）
  const shopInfoRows = (
    <dl className="space-y-3.5 text-sm">
      {/* ★ 電話番号はタップで「フクエスを見た」のポップアップ → 発信（2026-09-08・カッキーさんの指示） */}
      <InfoRow icon={<PhoneIcon />}    label="電話番号" value={salon.phone}      labelColor={theme.body} valueColor={theme.heading}
        valueNode={salon.phone ? <InfoTelLink salonId={Number(id)} phone={salon.phone} color={theme.heading} /> : undefined} />
      <InfoRow icon={<ClockIcon />}    label="営業時間" value={salon.hours}      labelColor={theme.body} valueColor={theme.heading} />
      <InfoRow icon={<CalendarIcon />} label="定休日"   value={salon.closedDays} labelColor={theme.body} valueColor={theme.heading} />
      <InfoRow icon={<MapIcon />}      label="住所"     value={salon.address}    labelColor={theme.body} valueColor={theme.heading} />
      <InfoRow icon={<TrainIcon />}    label="アクセス" value={salon.access}     labelColor={theme.body} valueColor={theme.heading} />
      <InfoRow icon={<WalletIcon />}   label="支払い方法" value={salon.paymentMethods.map(paymentMethodLabel).join('・')} labelColor={theme.body} valueColor={theme.heading} />
      {/* 公式サイト：未設定なら行ごと非表示。長いURLでも break-all で折り返して崩れない。 */}
      {salon.officialUrl && (
        <div className="flex gap-3">
          <dt className="flex items-start gap-1.5 flex-shrink-0 w-20 text-[11px] pt-0.5" style={{ color: theme.body }}>
            <span className="mt-px"><LinkIcon /></span>
            公式サイト
          </dt>
          <dd className="text-[13px] leading-relaxed min-w-0 break-all">
            <a
              href={salon.officialUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:opacity-80 break-all"
              style={{ color: '#ec4899' }}
            >
              {salon.officialUrl}
            </a>
          </dd>
        </div>
      )}
      {/* fukuX：未設定なら行ごと非表示。ブランド紫でリンク表示。 */}
      {salon.fukuxUrl && (
        <div className="flex gap-3">
          <dt className="flex items-start gap-1.5 flex-shrink-0 w-20 text-[11px] pt-0.5" style={{ color: theme.body }}>
            <span className="mt-px"><LinkIcon /></span>
            fukuX
          </dt>
          <dd className="text-[13px] leading-relaxed min-w-0 break-all">
            <a
              href={salon.fukuxUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:opacity-80 break-all"
              style={{ color: '#7E22CE' }}
            >
              {salon.fukuxUrl}
            </a>
          </dd>
        </div>
      )}
    </dl>
  );

  // 構造化データ（HealthAndBeautyBusiness＋BreadcrumbList「トップ › サロン名」）。
  const salonJsonLd = buildSalonJsonLd(salon, salonImages.map((s) => s.pc), salonReviewStats);
  const salonBreadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: 'トップ', path: '/' },
    { name: salon.name, path: `/salon/${salon.id}` },
  ]);

  // 店名の下に出す情報行（店舗情報から生成）。
  // 1行目：メンズエステ／エリア名／ルーム（個室） ※出張専門店（dispatch_type='only'）は「出張」。
  const roomOrDispatch = salon.dispatchType === 'only' ? '出張' : 'ルーム（個室）';
  const salonMetaLine1 = ['メンズエステ', areaLabel(salon.area), roomOrDispatch]
    .filter((s) => s && s.trim() !== '')
    .join('／');
  // 2行目：営業時間：〇〇／定休日：〇〇（空欄は「問い合わせ」と表示）。
  const salonMetaLine2 = `営業時間：${salon.hours || '問い合わせ'}／定休日：${salon.closedDays || '問い合わせ'}`;

  // ★ スマホの右ドロワーの中身（第219便）。★ 組み立てはサブページと同じ buildSalonNavItems（数字は既に持っているものを渡す）。
  const mobileNavItems = buildSalonNavItems(Number(id), {
    onDutyCount,
    diaryRecentCount,
    reviewCount: salonReviewStats.count,
    couponCount,
    announcementRecentCount,
    fukuxUrl: salon.fukuxUrl,
    activeJobHref,
  });

  return (
    <div className="relative min-h-screen overflow-x-clip" style={{ color: theme.text }}>

      {/* HealthAndBeautyBusiness 構造化データ（店舗情報） */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJsonLdString(salonJsonLd) }} />
      {/* BreadcrumbList 構造化データ（トップ › サロン名） */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJsonLdString(salonBreadcrumbJsonLd) }} />

      {/* 会員の閲覧履歴を記録（クライアント側・ログイン中のみ。ISRキャッシュには影響しない） */}
      <ViewHistoryLogger itemType="salon" itemId={Number(id)} />

      {/* 背景レイヤー（壁紙＋テーマ色オーバーレイ）— モバイル対応のため固定配置 */}
      <div aria-hidden className="fixed inset-0 -z-10" style={bgLayerStyle} />

      {/* ─── Header ─────────────────────────────────────────── */}
      <header className="sticky top-0 z-50 backdrop-blur-md border-b shadow-sm" style={{ backgroundColor: `${theme.card}E6`, borderColor: theme.cardBorder }}>
        <div className="max-w-4xl mx-auto px-2 h-14 flex items-center justify-between">
          <Logo />
          <div className="flex items-center gap-2 sm:gap-2.5"><SavedSalonsMenu /><VipLetterIcon /><AccountMenu /><HamburgerMenu /></div>
        </div>
      </header>
      <SiteNoticeBanner />

      <main className="max-w-4xl mx-auto px-4 py-8 overflow-x-hidden">

        {/* 週間アクセスランキング用の閲覧計測（表示のみ担う不可視部品） */}
        <PageViewLogger itemType="salon" itemId={salon.id} />

        {/* ─── パンくずリスト：トップ › サロン名（他ページと同形式） ─── */}
        {/* ★ 第930便: スマホだけ、パンくず行の右端に店舗メニューの三本線（右ドロワーは SalonMobileNav） */}
        <div className="flex items-center gap-2 mb-3">
        <nav aria-label="パンくずリスト" className="flex-1 min-w-0 flex items-center gap-1.5" style={{ fontSize: '13px' }}>
          <Link href="/" className="hover:opacity-80 transition-opacity flex-shrink-0 whitespace-nowrap" style={{ color: '#ec4899' }}>
            トップ
          </Link>
          <span aria-hidden className="flex-shrink-0" style={{ color: '#999' }}>›</span>
          <span aria-current="page" className="inline-block max-w-[60%] truncate align-middle" style={{ color: breadcrumbCurrentColor(theme.key), fontWeight: 600 }}>
            {salon.name || '店舗'}
          </span>
        </nav>
        <SalonNavBurgerButton color="#ec4899" />
        </div>

        {/* ─── Block 1: 画像スライダー（TOP画像） ─────────────────── */}
        <div className="border shadow-sm overflow-hidden mb-3" style={{ backgroundColor: theme.card, borderColor: theme.cardBorder }}>
          <SalonHeaderSlider images={salonImages} alt={salon.name} />
        </div>

        {/* ★ 第1458便: フクエスポイント加盟店のバッジ（トップスライダーと店名の間・まん中・押すと /points） */}
        {isPointShop && <PointShopBadgeCenter />}

        {/* ─── 店名＋情報行（TOP画像の下・枠なし・背景の上・中央寄せ） ─── */}
        {/* ★ スマホ（md未満）は SalonMobileNav（店名＋2行＋三本線／スクロールで貼り付く小バー／右ドロワー・第219便）。
            ★ PC（md以上）は今までどおり。★ 同じ内容を2回描いているので、店名や行を直すときは両方。 */}
        <SalonMobileNav
          salonName={salon.name}
          metaLine1={salonMetaLine1}
          metaLine2={salonMetaLine2}
          items={mobileNavItems}
          colors={{ heading: theme.heading, body: theme.body, card: theme.card, cardBorder: theme.cardBorder, accent: '#ec4899' }}
        />
        {/* 店名は長いと2行になるため、AutoFitText で1行に収まるようフォントを自動縮小（26→最小15px）。 */}
        <div className="hidden md:block">
          <h1 className="px-2">
            <AutoFitText text={salon.name} max={26} min={15} className="text-center font-bold leading-tight" style={{ color: theme.heading }} />
          </h1>
          <div className="text-center mt-1.5 mb-4 leading-relaxed px-2" style={{ color: theme.body }}>
            <p className="text-[12px]">{salonMetaLine1}</p>
            {salonMetaLine2 && <p className="text-[12px]">{salonMetaLine2}</p>}
          </div>
        </div>

        {/* ─── 主要アクション（ネット予約 / 電話をする）＋ 右端にサロン保存ボタン ───
            ネット予約ボタンは常時表示・/salon/[id]/book への内部リンク（受付可否は book ページで判定）。
            電話は phone を配線。保存ボタンは既存 SaveButton（localStorage 自己完結）。 */}
        <SalonActionButtons salonId={Number(id)} salonName={salon.name} phone={salon.phone || null} lineUrl={salon.lineUrl || null} bookable={salon.bookable} />

        {/* ─── Two-column layout ───────────────────────── */}
        {/* スマホはブロック間の隙間を半分（space-y-3 / gap-3）。md+ は従来どおり。 */}
        <div className="grid lg:grid-cols-3 gap-3 md:gap-6">

          {/* Left: main content */}
          <div className="lg:col-span-2 space-y-3 md:space-y-6 min-w-0">

            {/* クイックナビ（装飾のみ・2行×3カード）。将来クリックやバッジを足せるよう各カードは独立要素にしておく。
                テーマ連動カラーで全テーマ視認可能。モバイルでも3カラム維持。段間は space-y で1段目と同間隔。 */}
            <div className="space-y-2 sm:space-y-3">
            {/* 1段目：本日出勤 / 料金 / 写メ日記 */}
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              {/* 本日出勤（週間出勤予定ページへのリンク） */}
              <CardLink href={`/salon/${id}/schedule`} className="relative flex flex-col items-center justify-center gap-1.5 rounded-lg border px-1.5 py-3 sm:py-4 shadow-sm cursor-pointer hover:shadow-md hover:brightness-95 transition-all" style={{ backgroundColor: qn.bg, borderColor: qn.border }}>
                {/* 本日出勤人数のハートバッジ（1名以上のときのみ右上にはみ出して表示）。Link内のためタップでも遷移する。 */}
                {onDutyCount > 0 && (
                  <svg
                    width="50" height="50" viewBox="0 0 100 100"
                    className="absolute drop-shadow"
                    style={{ top: '-12px', right: '-12px' }}
                    aria-label={`本日出勤 ${onDutyCount}名`}
                  >
                    <path d="M50 86 C50 86 14 60 14 34 C14 21 25 13 35 13 C43 13 48 19 50 25 C52 19 57 13 65 13 C75 13 86 21 86 34 C86 60 50 86 50 86 Z" fill={heart.fill} />
                    <text x="50" y="43" textAnchor="middle" dominantBaseline="central" fill={heart.num} fontWeight="600" fontSize={onDutyCount >= 10 ? 26 : 34}>{onDutyCount}</text>
                  </svg>
                )}
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0" style={{ color: qn.icon }}>
                  <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M16 11l2 2 4-4" />
                </svg>
                <span className="text-[11px] sm:text-sm font-bold leading-none whitespace-nowrap" style={{ color: qn.text }}>本日出勤</span>
              </CardLink>
              {/* 今すぐ（顔＋ハート・今すぐ一覧ページへのリンク） */}
              <CardLink href={`/salon/${id}/imasugu`} className="relative flex flex-col items-center justify-center gap-1.5 rounded-lg border px-1.5 py-3 sm:py-4 shadow-sm cursor-pointer hover:shadow-md hover:brightness-95 transition-all" style={{ backgroundColor: qn.bg, borderColor: qn.border }}>
                {/* 今すぐ人数のハートバッジ（時刻ベース判定のためクライアントで算出。0名なら非表示）。本日出勤カードと同一デザイン。 */}
                <ImasuguCountBadge salonId={Number(id)} fill={heart.fill} num={heart.num} />
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0" style={{ color: qn.icon }}>
                  <circle cx="12" cy="12" r="9" />
                  <path d="M9 9.5h.01" />
                  <path d="M15 9.5h.01" />
                  <path d="M12 17c1.5 -1.2 2.6 -2.1 2.6 -3.2a1.3 1.3 0 0 0 -2.6 -0.6a1.3 1.3 0 0 0 -2.6 0.6c0 1.1 1.1 2 2.6 3.2z" />
                </svg>
                <span className="text-[11px] sm:text-sm font-bold leading-none whitespace-nowrap" style={{ color: qn.text }}>今すぐ</span>
              </CardLink>
              {/* 写メ日記（サロンの写メ日記一覧ページへのリンク） */}
              <CardLink href={`/salon/${id}/diary`} className="relative flex flex-col items-center justify-center gap-1.5 rounded-lg border px-1.5 py-3 sm:py-4 shadow-sm cursor-pointer hover:shadow-md hover:brightness-95 transition-all" style={{ backgroundColor: qn.bg, borderColor: qn.border }}>
                {/* 48時間以内の投稿数のハートバッジ（1件以上のときのみ右上にはみ出して表示） */}
                {diaryRecentCount > 0 && (
                  <svg
                    width="50" height="50" viewBox="0 0 100 100"
                    className="absolute drop-shadow"
                    style={{ top: '-12px', right: '-12px' }}
                    aria-label={`写メ日記 48時間以内 ${diaryRecentCount}件`}
                  >
                    <path d="M50 86 C50 86 14 60 14 34 C14 21 25 13 35 13 C43 13 48 19 50 25 C52 19 57 13 65 13 C75 13 86 21 86 34 C86 60 50 86 50 86 Z" fill={heart.fill} />
                    <text x="50" y="43" textAnchor="middle" dominantBaseline="central" fill={heart.num} fontWeight="600" fontSize={diaryRecentCount >= 10 ? 26 : 34}>{diaryRecentCount}</text>
                  </svg>
                )}
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0" style={{ color: qn.icon }}>
                  <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                  <circle cx="12" cy="13" r="3" />
                </svg>
                <span className="text-[11px] sm:text-sm font-bold leading-none whitespace-nowrap" style={{ color: qn.text }}>写メ日記</span>
              </CardLink>
            </div>

            {/* 2段目：今すぐ / クーポン / 口コミ（装飾のみ） */}
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              {/* 料金（¥・コースメニュー・料金表ページへのリンク） */}
              <CardLink href={`/salon/${id}/price`} className="flex flex-col items-center justify-center gap-1.5 rounded-lg border px-1.5 py-3 sm:py-4 shadow-sm cursor-pointer hover:shadow-md hover:brightness-95 transition-all" style={{ backgroundColor: qn.bg, borderColor: qn.border }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0" style={{ color: qn.icon }}>
                  <path d="M12 13L7 5" />
                  <path d="M12 13l5-8" />
                  <path d="M12 13v6" />
                  <path d="M8 14h8" />
                  <path d="M8 17h8" />
                </svg>
                <span className="text-[11px] sm:text-sm font-bold leading-none whitespace-nowrap" style={{ color: qn.text }}>料金</span>
              </CardLink>
              {/* 口コミ（記入＝鉛筆アイコン・店舗の口コミ一覧ページへのリンク。fukuXの二重吹き出しと紛らわしいため変更） */}
              <CardLink href={`/salon/${id}/reviews`} className="relative flex flex-col items-center justify-center gap-1.5 rounded-lg border px-1.5 py-3 sm:py-4 shadow-sm cursor-pointer hover:shadow-md hover:brightness-95 transition-all" style={{ backgroundColor: qn.bg, borderColor: qn.border }}>
                {/* 承認済み口コミ総数のハートバッジ（1件以上のときのみ右上にはみ出して表示）。本日出勤カードと同一デザイン。 */}
                {salonReviewStats.count > 0 && (
                  <svg
                    width="50" height="50" viewBox="0 0 100 100"
                    className="absolute drop-shadow"
                    style={{ top: '-12px', right: '-12px' }}
                    aria-label={`口コミ ${salonReviewStats.count}件`}
                  >
                    <path d="M50 86 C50 86 14 60 14 34 C14 21 25 13 35 13 C43 13 48 19 50 25 C52 19 57 13 65 13 C75 13 86 21 86 34 C86 60 50 86 50 86 Z" fill={heart.fill} />
                    <text x="50" y="43" textAnchor="middle" dominantBaseline="central" fill={heart.num} fontWeight="600" fontSize={salonReviewStats.count >= 10 ? 26 : 34}>{salonReviewStats.count}</text>
                  </svg>
                )}
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0" style={{ color: qn.icon }}>
                  {/* lucide square-pen（記入）。fukuXの二重吹き出しと差別化。 */}
                  <path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                  <path d="M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z" />
                </svg>
                <span className="text-[11px] sm:text-sm font-bold leading-none whitespace-nowrap" style={{ color: qn.text }}>口コミ</span>
              </CardLink>
              {/* クーポン（チケット・掲載型クーポン一覧ページへのリンク） */}
              <CardLink href={`/salon/${id}/coupon`} className="relative flex flex-col items-center justify-center gap-1.5 rounded-lg border px-1.5 py-3 sm:py-4 shadow-sm cursor-pointer hover:shadow-md hover:brightness-95 transition-all" style={{ backgroundColor: qn.bg, borderColor: qn.border }}>
                {/* 発行中クーポン枚数のハートバッジ（1枚以上のときのみ右上にはみ出して表示）。本日出勤カードと同一デザイン。Link内のためタップでも遷移する。 */}
                {couponCount > 0 && (
                  <svg
                    width="50" height="50" viewBox="0 0 100 100"
                    className="absolute drop-shadow"
                    style={{ top: '-12px', right: '-12px' }}
                    aria-label={`発行中クーポン ${couponCount}枚`}
                  >
                    <path d="M50 86 C50 86 14 60 14 34 C14 21 25 13 35 13 C43 13 48 19 50 25 C52 19 57 13 65 13 C75 13 86 21 86 34 C86 60 50 86 50 86 Z" fill={heart.fill} />
                    <text x="50" y="43" textAnchor="middle" dominantBaseline="central" fill={heart.num} fontWeight="600" fontSize={couponCount >= 10 ? 26 : 34}>{couponCount}</text>
                  </svg>
                )}
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0" style={{ color: qn.icon }}>
                  <path d="M15 5l0 2" />
                  <path d="M15 11l0 2" />
                  <path d="M15 17l0 2" />
                  <path d="M5 5h14a2 2 0 0 1 2 2v3a2 2 0 0 0 0 4v3a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-3a2 2 0 0 0 0 -4v-3a2 2 0 0 1 2 -2" />
                </svg>
                <span className="text-[11px] sm:text-sm font-bold leading-none whitespace-nowrap" style={{ color: qn.text }}>クーポン</span>
              </CardLink>
            </div>

            {/* 3段目：セラピスト一覧 / お知らせ / 店舗情報 */}
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              {/* セラピスト一覧（大人数グループ） */}
              <CardLink href={`/salon/${id}/therapists`} className="flex flex-col items-center justify-center gap-1.5 rounded-lg border px-1.5 py-3 sm:py-4 shadow-sm cursor-pointer hover:shadow-md hover:brightness-95 transition-all" style={{ backgroundColor: qn.bg, borderColor: qn.border }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0" style={{ color: qn.icon }}>
                  <path d="M10 13a2 2 0 1 0 4 0a2 2 0 0 0 -4 0" />
                  <path d="M8 21v-1a2 2 0 0 1 2 -2h4a2 2 0 0 1 2 2v1" />
                  <path d="M15 5a2 2 0 1 0 4 0a2 2 0 0 0 -4 0" />
                  <path d="M17 10h2a2 2 0 0 1 2 2v1" />
                  <path d="M5 5a2 2 0 1 0 4 0a2 2 0 0 0 -4 0" />
                  <path d="M3 13v-1a2 2 0 0 1 2 -2h2" />
                </svg>
                <span className="text-[11px] sm:text-sm font-bold leading-none whitespace-nowrap" style={{ color: qn.text }}>セラピスト一覧</span>
              </CardLink>
              {/* お知らせ（鳴るベル） */}
              <CardLink href={`/salon/${id}/news`} className="relative flex flex-col items-center justify-center gap-1.5 rounded-lg border px-1.5 py-3 sm:py-4 shadow-sm cursor-pointer hover:shadow-md hover:brightness-95 transition-all" style={{ backgroundColor: qn.bg, borderColor: qn.border }}>
                {/* 48時間以内のお知らせ投稿数のハートバッジ（1件以上のときのみ右上にはみ出して表示）。本日出勤カードと同一デザイン。 */}
                {announcementRecentCount > 0 && (
                  <svg
                    width="50" height="50" viewBox="0 0 100 100"
                    className="absolute drop-shadow"
                    style={{ top: '-12px', right: '-12px' }}
                    aria-label={`新着お知らせ ${announcementRecentCount}件`}
                  >
                    <path d="M50 86 C50 86 14 60 14 34 C14 21 25 13 35 13 C43 13 48 19 50 25 C52 19 57 13 65 13 C75 13 86 21 86 34 C86 60 50 86 50 86 Z" fill={heart.fill} />
                    <text x="50" y="43" textAnchor="middle" dominantBaseline="central" fill={heart.num} fontWeight="600" fontSize={announcementRecentCount >= 10 ? 26 : 34}>{announcementRecentCount}</text>
                  </svg>
                )}
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0" style={{ color: qn.icon }}>
                  <path d="M10 5a2 2 0 0 1 4 0a7 7 0 0 1 4 6v3a4 4 0 0 0 2 3h-16a4 4 0 0 0 2 -3v-3a7 7 0 0 1 4 -6" />
                  <path d="M9 17v1a3 3 0 0 0 6 0v-1" />
                  <path d="M21 6.727a11.05 11.05 0 0 0 -2.794 -3.727" />
                  <path d="M3 6.727a11.05 11.05 0 0 1 2.792 -3.727" />
                </svg>
                <span className="text-[11px] sm:text-sm font-bold leading-none whitespace-nowrap" style={{ color: qn.text }}>お知らせ</span>
              </CardLink>
              {/* 店舗情報（ストア） */}
              <CardLink href={`/salon/${id}/info`} className="flex flex-col items-center justify-center gap-1.5 rounded-lg border px-1.5 py-3 sm:py-4 shadow-sm cursor-pointer hover:shadow-md hover:brightness-95 transition-all" style={{ backgroundColor: qn.bg, borderColor: qn.border }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0" style={{ color: qn.icon }}>
                  <path d="M3 21l18 0" />
                  <path d="M3 7v1a3 3 0 0 0 6 0v-1m0 1a3 3 0 0 0 6 0v-1m0 1a3 3 0 0 0 6 0v-1h-18l2 -4h14l2 4" />
                  <path d="M5 21l0 -10.15" />
                  <path d="M19 21l0 -10.15" />
                  <path d="M9 21v-4a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v4" />
                </svg>
                <span className="text-[11px] sm:text-sm font-bold leading-none whitespace-nowrap" style={{ color: qn.text }}>店舗情報</span>
              </CardLink>
            </div>

            {/* 4段目：新人 ／ fukuX ／ 女性求人。
                ★ 第2210便（2026-12-30・カッキーさん）: 左は空の枠（将来用）だったのを「新人」（/salon/[id]/newface）にした。 */}
            <div className="grid grid-cols-3 gap-2 sm:gap-3">
              {/* 新人（きらめき） */}
              <CardLink href={`/salon/${id}/newface`} className="flex flex-col items-center justify-center gap-1.5 rounded-lg border px-1.5 py-3 sm:py-4 shadow-sm cursor-pointer hover:shadow-md hover:brightness-95 transition-all" style={{ backgroundColor: qn.bg, borderColor: qn.border }}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0" style={{ color: qn.icon }}>
                  <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
                  <path d="M20 3v4" />
                  <path d="M22 5h-4" />
                </svg>
                <span className="text-[11px] sm:text-sm font-bold leading-none whitespace-nowrap" style={{ color: qn.text }}>新人</span>
              </CardLink>
              {/* fukuX：salons.fukux_url があればそのURL（外部）へ。未設定ならクリック不可の無効状態で表示。
                  アイコンは lucide の MessagesSquare（二重吹き出し）グリフをインライン化（本リポジトリはアイコンライブラリ非使用でSVG統一）。 */}
              {salon.fukuxUrl ? (
                <a href={salon.fukuxUrl} target="_blank" rel="noopener noreferrer" className="flex flex-col items-center justify-center gap-1.5 rounded-lg border px-1.5 py-3 sm:py-4 shadow-sm cursor-pointer hover:shadow-md hover:brightness-95 transition-all" style={{ backgroundColor: qn.bg, borderColor: qn.border }}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0" style={{ color: qn.icon }}>
                    <path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4c0-1.1.9-2 2-2h8a2 2 0 0 1 2 2z" />
                    <path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1" />
                  </svg>
                  <span className="text-[11px] sm:text-sm font-bold leading-none whitespace-nowrap" style={{ color: qn.text }}>fukuX</span>
                </a>
              ) : (
                // 未設定：リンクなし・opacity-50 で無効であることを視覚化（aria-disabled）。
                <div aria-disabled="true" className="flex flex-col items-center justify-center gap-1.5 rounded-lg border px-1.5 py-3 sm:py-4 shadow-sm opacity-50 cursor-default" style={{ backgroundColor: qn.bg, borderColor: qn.border }}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0" style={{ color: qn.icon }}>
                    <path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4c0-1.1.9-2 2-2h8a2 2 0 0 1 2 2z" />
                    <path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1" />
                  </svg>
                  <span className="text-[11px] sm:text-sm font-bold leading-none whitespace-nowrap" style={{ color: qn.text }}>fukuX</span>
                </div>
              )}
              {/* 女性求人：アクティブ求人があればその詳細 /jobs/[id] へ。
                  未契約・準備中（アクティブ求人ゼロ）は fukuX 未設定時と同じ opacity-50 のクリック不可表示。
                  お客様向けページのため「別サイトへ移動」を強調せず、他セルと同一デザインで自然に馴染ませる。 */}
              {activeJobHref ? (
                <Link href={activeJobHref} className="flex flex-col items-center justify-center gap-1.5 rounded-lg border px-1.5 py-3 sm:py-4 shadow-sm cursor-pointer hover:shadow-md hover:brightness-95 transition-all" style={{ backgroundColor: qn.bg, borderColor: qn.border }}>
                  {jobsCellInner}
                </Link>
              ) : (
                // 未契約・準備中：リンクなし・opacity-50 で無効であることを視覚化（aria-disabled）。
                <div aria-disabled="true" className="flex flex-col items-center justify-center gap-1.5 rounded-lg border px-1.5 py-3 sm:py-4 shadow-sm opacity-50 cursor-default" style={{ backgroundColor: qn.bg, borderColor: qn.border }}>
                  {jobsCellInner}
                </div>
              )}
            </div>
            </div>

            {/* 写メ日記（円形サムネ横スクロール・本日の出勤セラピストの上）。空なら自動で非表示。 */}
            <SalonDiaryCircles salonId={id} heading={theme.heading} />

            {/* ★ 第1419便（カッキーさん）: セラピストNEWS（お知らせとは別のカテゴリー・その日の出勤速報）。
                題名を押すと一覧ページのその日の記事へ。1本も無い（出勤が無い）ときは出さない */}
            {therapistNews.length > 0 && (
              <section className="mt-[5px] rounded-3xl px-5 py-3 border shadow-sm" style={{ backgroundColor: theme.card, borderColor: theme.cardBorder }}>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <h2 className="text-base font-bold" style={{ color: theme.heading }}>おすすめセラピストNEWS</h2>
                  <CardLink href={`/salon/${id}/therapist-news`} className="flex-shrink-0 text-[13px] font-bold text-pink-600 hover:opacity-80">一覧を見る →</CardLink>
                </div>
                <ul className="divide-y" style={{ borderColor: theme.cardBorder }}>
                  {therapistNews.map((n) => (
                    <li key={n.date}>
                      <CardLink href={`/salon/${id}/therapist-news#d-${n.date}`} className="flex items-baseline gap-2 py-2 text-[13px] hover:opacity-80">
                        <span className="flex-none tabular-nums" style={{ color: theme.body }}>{Number(n.date.slice(5, 7))}/{Number(n.date.slice(8, 10))}</span>
                        {/* ★ 第1425便: 名前が長くても1行に収まるまで文字を小さくする（13px → 9px） */}
                        <AutoFitLine text={n.title.replace(/^\d+\/\d+\s*/, '')} max={13} min={9} color={theme.heading} className="flex-1" />
                      </CardLink>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Today's therapists（枠内の上下余白を半分に：p-5→px-5 py-2.5。写メ日記との間隔は mt-4→mt-[5px] で約1/3に） */}
            <div className="mt-[5px] rounded-3xl px-5 py-2.5 border shadow-sm" style={{ backgroundColor: theme.card, borderColor: theme.cardBorder }}>
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="text-base font-bold" style={{ color: theme.heading }}>本日の出勤セラピスト<span className="text-2xl font-extrabold mx-1" style={{ color: '#ec4899' }}>{todayScheduledCount}</span>人</h2>
                </div>
                <CardLink
                  href={`/salon/${id}/schedule`}
                  className="inline-block text-sm font-bold flex-shrink-0"
                  style={{
                    background: 'linear-gradient(to right, #ec4899, #f97316)',
                    WebkitBackgroundClip: 'text',
                    backgroundClip: 'text',
                    WebkitTextFillColor: 'transparent',
                    color: 'transparent',
                  }}
                >
                  全部見る →
                </CardLink>
              </div>
              <SalonTherapists salonId={Number(id)} />
            </div>

            {/* 詳細バナー枠（最大3・出勤セラピストの下）。SP: 高さ117px（PUバナーの約3/4）／PC: aspect 31:9。クリックでリンク先へ。
                画像は picture で出し分ける（640px以上=PC用／640px未満=スマホ用）。
                片方しか登録が無いスロットは上の map であるほうを両方に入れてあるので、ここでは常に2つとも値がある。
                ※ 2枚とも同じURLのときも picture の挙動は変わらない（ブラウザは1枚だけ取得する）。 */}
            {detailBanners.length > 0 && (
              <div className="mt-3 space-y-1.5">
                {detailBanners.map((b, i) => {
                  const img = (
                    <picture>
                      <source media="(min-width: 640px)" srcSet={b.imgPc} />
                      {/* picture 配下の img は @next/next/no-img-element の対象外（disable 不要） */}
                      <img src={b.imgSp} alt={`${salon.name}のバナー`} className="block w-full h-[117px] sm:h-auto sm:aspect-[31/9] object-cover shadow-sm" />
                    </picture>
                  );
                  return b.link ? (
                    <Link key={i} href={b.link} className="block">{img}</Link>
                  ) : (
                    <div key={i}>{img}</div>
                  );
                })}
              </div>
            )}

            {/* ★ 第1474便（カッキーさん）: 第1444便の加盟店の札は消した（スライダーと店名の間の青いバッジ・第1458便だけにする） */}

            {/* Courses — shown only when DB data is available（折り畳み式） */}
            {salon.courses.length > 0 && (
              <CollapsibleCourses courses={salon.courses} theme={theme} note={salon.courseNote} />
            )}

            {/* All therapists（折り畳み式） */}
            <CollapsibleSection theme={theme} className="!mt-1.5 md:!mt-3 rounded-2xl p-6 border shadow-sm" title="在籍セラピスト一覧">
              {/* ★ スマホはカードの左右の余白を 24px → 8px（1/3）に（2026-09-08・カッキーさんの指示）。
                  ★ さらに【左だけ】8px → 2px、そのあと 2px → 1px に（2026-09-08 夜・カッキーさんの指示）。
                     画像が左へ寄り、その差ぶん右の白地（名前・特徴バッジ）が横に伸びる。右の余白 8px は据え置き。
                  ★ 枠の p-6（24px）はそのまま（見出しの位置を変えない）で、中身だけ負マージンで外へ広げる。PC は今までどおり。 */}
              <div className="-ml-[23px] -mr-4 md:mx-0">
                {/* ★ 第1579便: 見せるのは4人だけなので、クライアントへ渡すのも先頭4人だけ（今までは在籍全員＝最大157人・約106KB を送っていた）。
                    並びはサーバー側（fetchSalonTherapists）で確定済み。全員へのリンクは /salon/[id]/therapists に載っている。 */}
                <SalonAllTherapists salonId={Number(id)} limit={4} showSaveButton singleColumn hideSaveOnMobile initialList={allTherapists.slice(0, 4)} />
              </div>

              <div className="mt-4 text-center">
                {/* 「すべて見る」はテーマ連動の配色にする（2026-08-06）。
                    従来はピンク→オレンジのグラデ固定で、ブルー/シルバー等のテーマで浮いていた。
                    配色は本日出勤数のハートバッジと同じ HEART_COLORS（fill=背景 / num=文字）を流用。 */}
                <CardLink
                  href={`/salon/${id}/therapists`}
                  className="inline-flex items-center justify-center shadow-sm hover:opacity-90 transition-opacity"
                  style={{
                    backgroundColor: heart.fill,
                    color: heart.num,
                    borderRadius: '9999px',
                    padding: '10px 24px',
                    fontWeight: 600,
                  }}
                >
                  すべて見る
                </CardLink>
              </div>
            </CollapsibleSection>

            {/* About（折り畳み式・在籍セラピスト一覧の下） */}
            <CollapsibleSection theme={theme} className="rounded-2xl border shadow-sm p-6" title="店舗について">
              <p className="text-sm leading-relaxed mb-4 break-words max-w-full whitespace-pre-wrap" style={{ color: theme.body }}>{salon.description}</p>
              <p className="text-sm leading-relaxed break-words max-w-full whitespace-pre-wrap" style={{ color: theme.body }}>{salon.appeal}</p>
            </CollapsibleSection>

            {/* Shop info（スマホのみ：サロンについての下に表示・折り畳み。デスクトップは右サイドバーに表示） */}
            <CollapsibleSection theme={theme} className="lg:hidden rounded-2xl border shadow-sm p-6" title="店舗基本情報">
              {shopInfoRows}
            </CollapsibleSection>

            {/* New face therapists（該当0人のときはセクションごと非表示） */}
            <SalonNewFaceTherapists salonId={Number(id)} theme={theme} />
          </div>

          {/* Right: shop info */}
          <div className="space-y-3 md:space-y-6 min-w-0">

            {/* Price summary（スマホ非表示・PC右サイドバーのみ） */}
            <div className="hidden lg:block bg-pink-600 rounded-2xl p-5 text-white max-w-full">
              <p className="text-xs font-semibold opacity-80 mb-1">料金目安</p>
              <p className="text-2xl font-bold break-words max-w-full">{salon.price}</p>
              <p className="text-xs opacity-70 mt-1">※ コースにより異なります</p>
            </div>

            {/* Rating（口コミ評価＝承認済み口コミの計算値。店舗基本情報の上）
                1件以上あればカード全体が店舗の口コミ一覧（/salon/[id]/reviews）へのリンク。0件時はリンクなし。 */}
            {salonReviewStats.count === 0 || salonReviewStats.avgOverall === null ? (
              <div className="rounded-2xl border shadow-sm p-5" style={{ backgroundColor: theme.card, borderColor: theme.cardBorder }}>
                <p className="text-sm" style={{ color: theme.body }}>口コミはまだありません</p>
              </div>
            ) : (
              <CardLink
                href={`/salon/${id}/reviews`}
                className="block rounded-2xl border shadow-sm p-5 cursor-pointer hover:shadow-md hover:brightness-[0.97] transition-all"
                style={{ backgroundColor: theme.card, borderColor: theme.cardBorder }}
                aria-label={`${salon.name}の口コミ一覧を見る`}
              >
                <div className="space-y-3">
                  {/* 総合 */}
                  <div className="flex flex-wrap items-center gap-3">
                    <Stars value={salonReviewStats.avgOverall} size={18} />
                    <span className="text-pink-600 font-bold text-lg">{salonReviewStats.avgOverall.toFixed(1)}</span>
                    <span className="text-sm" style={{ color: theme.body }}>（{salonReviewStats.count}件の口コミ）</span>
                  </div>
                  {/* 3軸内訳（小さく） */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs" style={{ color: theme.body }}>
                    {salonReviewStats.avgService !== null && (
                      <span className="inline-flex items-center gap-1">接客 <Stars value={salonReviewStats.avgService} size={11} /> {salonReviewStats.avgService.toFixed(1)}</span>
                    )}
                    {salonReviewStats.avgTechnique !== null && (
                      <span className="inline-flex items-center gap-1">施術 <Stars value={salonReviewStats.avgTechnique} size={11} /> {salonReviewStats.avgTechnique.toFixed(1)}</span>
                    )}
                    {salonReviewStats.avgReception !== null && (
                      <span className="inline-flex items-center gap-1">受付 <Stars value={salonReviewStats.avgReception} size={11} /> {salonReviewStats.avgReception.toFixed(1)}</span>
                    )}
                  </div>
                  {/* 一覧への導線（タップできることを明示） */}
                  <p className="text-xs font-semibold text-pink-600 text-right">口コミ一覧を見る →</p>
                </div>
              </CardLink>
            )}

            {/* 新着の口コミ（評価カードの直下）。★ 0件なら出ない。
                ここは店舗ごとの色テーマを持つ列なので、カードの地色だけテーマに合わせる。
                続きは既存の口コミ一覧（/salon/[id]/reviews）へ。 */}
            <LatestReviewsBlock
              reviews={salonLatestReviews}
              variant="section"
              className="mt-0"
              moreHref={`/salon/${id}/reviews`}
              moreLabel="口コミをもっと見る"
              writeHref={`/salon/${id}/review/new`}
              cardStyle={{ backgroundColor: theme.card, borderColor: theme.cardBorder }}
            />

            {/* Shop info（デスクトップのみ：右サイドバーに常時展開で表示。スマホは左カラムのサロンについての下） */}
            <CollapsibleSection theme={theme} className="hidden lg:block rounded-2xl border shadow-sm p-5" title="店舗基本情報" mobileOnly>
              {shopInfoRows}
            </CollapsibleSection>

          </div>
        </div>
      </main>

      {/* ─── Footer ──────────────────────────────────────── */}
      <SiteFooter
        inner="max-w-4xl"
        className="border-t py-8 mt-12"
        style={{ backgroundColor: theme.card, borderColor: theme.cardBorder }}
        textColor={theme.body}
      />

      {/* スクロールで左下から跳ねて出るポップアップ画像（スマホのみ）。
          設定はクライアント側でその場でDB取得＝ISRキャッシュに焼き込まないので、
          「今すぐ」バッジと同様、オーナーの保存がキャッシュ待ちなしで即反映される。
          オーナーは /mypage「ポップアップ」タブで画像・リンク・表示ON/OFFを設定。 */}
      <SalonScrollPopup salonId={Number(id)} />
    </div>
  );
}

/* ── Helper components ─────────────────────────────────── */

function InfoRow({
  icon,
  label,
  value,
  labelColor,
  valueColor,
  valueNode,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  labelColor?: string;
  valueColor?: string;
  /** 値を文字ではなく部品で出したいとき（電話番号のポップアップなど）。★ value は空判定のために残す */
  valueNode?: React.ReactNode;
}) {
  return (
    <div className="flex gap-3">
      <dt className="flex items-start gap-1.5 flex-shrink-0 w-20 text-[11px] pt-0.5" style={{ color: labelColor ?? '#94a3b8' }}>
        <span className="mt-px">{icon}</span>
        {label}
      </dt>
      <dd className="text-[13px] leading-relaxed min-w-0 break-words" style={{ color: valueColor ?? '#334155' }}>{valueNode ?? value}</dd>
    </div>
  );
}

function PhoneIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07A19.5 19.5 0 013.07 8.81a19.79 19.79 0 01-3.07-8.63A2 2 0 012 0h3a2 2 0 012 1.72c.127.96.361 1.903.7 2.81a2 2 0 01-.45 2.11L6.09 7.91a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0122 16.92z" />
    </svg>
  );
}

function WalletIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20" />
    </svg>
  );
}

function ClockIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  );
}

function MapIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0118 0z" /><circle cx="12" cy="10" r="3" />
    </svg>
  );
}

function TrainIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="4" y="2" width="16" height="16" rx="2" /><path d="M9 18v3M15 18v3M9 21h6M4 10h16" />
    </svg>
  );
}

function LinkIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}
