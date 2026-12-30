import { CardLink } from '@/components/CardLink';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fetchActiveJobsByArea, getFeaturedJobs, JOB_BOOST_WEIGHT } from '@/app/lib/jobs';
import { shuffleJobs } from '@/app/lib/shuffleJobs';
import { fetchAreaHeroBanner } from '@/app/lib/areaBanners';
import { areaFromSlug, AREA_SLUGS_LIST, DISPATCH_AREA } from '@/app/lib/areas';
import { areaLabel } from '@/app/lib/areaLabel';
import { JobCard } from '../../JobCard';
import { PickupSlider } from '../../PickupSlider';
import { AreaBrowse } from '../../AreaBrowse';
import { FeatureBrowse } from '../../FeatureBrowse';
import { AreaHeroBanner } from '../AreaHeroBanner';
import { JobHeroBanners } from '../../JobHeroBanners';
import { JobListHeading } from '../../JobListHeading';
import { deriveHeroBanners } from '@/app/lib/heroBanners';
import { buildBreadcrumbJsonLd, toJsonLdString } from '@/app/lib/jsonLd';

// ISR：10分ごとに再生成（タグページと同じ流儀）。
export const revalidate = 600;

// 通常5エリアをビルド時生成（出張 dispatch は今回対象外・下の notFound で404）。
export async function generateStaticParams() {
  return AREA_SLUGS_LIST.filter((s) => s !== 'dispatch').map((slug) => ({ slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const area = areaFromSlug(slug);
  // 未知slug・出張は空メタ（本文側で notFound）。
  if (!area || area === DISPATCH_AREA) return {};
  const label = areaLabel(area);
  // 文書<title>は layout の template「%s｜フクエスワーク」が末尾を付与するため、ここでは
  // ブランド名を含めない。og:title / twitter:title には template が効かないため別途明示する。
  // ★ 第1572便（2026-10-20・カッキーさん）: 「中洲 メンズエステ 求人」「博多 メンズエステ 求人」で表示が出始めた（20〜57位・クリック0）。
  //   title は「エリア名＋メンズエステ求人＋セラピスト募集」の順に。description に掲載件数（jobs は下で取る）と条件語を入れる。
  const baseTitle = `${label}のメンズエステ求人・セラピスト募集【福岡】`;
  const brandedTitle = `${baseTitle}｜フクエスワーク`;

  // 0件のエリアページは薄いページのため noindex（1件以上は通常index）。
  const jobs = await fetchActiveJobsByArea(area);
  const countText = jobs.length > 0 ? `掲載${jobs.length}件。` : '';
  const description = `福岡・${label}エリアのメンズエステ セラピスト求人を掲載。${countText}未経験歓迎・日払い・高収入・寮あり・出稼ぎなどの条件から、${label}で働けるお店を探せます。フクエスワーク。`;
  const robots = jobs.length === 0 ? { index: false, follow: true } : undefined;

  // noindex（0件）ページには canonical を付けず、indexさせる正常系のみ自己参照 canonical を付与。
  return {
    title: baseTitle,
    description,
    ...(robots ? { robots } : { alternates: { canonical: `/jobs/area/${slug}` } }),
    // Next の metadata は浅いマージ＝openGraph を部分指定すると layout の og が丸ごと消える
    // （og:image も消える）。そのため url/siteName/type/images まで全て明示する。
    openGraph: {
      title: brandedTitle,
      description,
      url: `/jobs/area/${slug}`,
      siteName: 'フクエスワーク',
      type: 'website',
      images: [{ url: '/ogp-fukuwork.png', width: 1200, height: 630, alt: 'フクエスワーク' }],
    },
    twitter: { card: 'summary_large_image', title: brandedTitle, description, images: ['/ogp-fukuwork.png'] },
  };
}

export default async function JobAreaPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const area = areaFromSlug(slug);
  // 未知slug・出張（今回対象外）は404。
  if (!area || area === DISPATCH_AREA) notFound();

  const label = areaLabel(area);
  // このエリアの求人一覧／おすすめ（featured_jobs.area）／ヒーローバナー（area_hero_banners）を並列取得。
  // おすすめ・バナーとも該当行が無ければ空/null＝非表示（各コンポーネントの return null に任せる）。
  const [jobs, pickupJobs, heroBanner] = await Promise.all([
    fetchActiveJobsByArea(area),
    getFeaturedJobs(area),
    fetchAreaHeroBanner(area),
  ]);

  // メイン求人一覧のみ30分バケットでシード付きシャッフル（おすすめ pickupJobs は対象外）。
  const shuffledJobs = shuffleJobs(jobs, (j) => (j.jobBoost ? JOB_BOOST_WEIGHT : 1));
  // このエリアの求人からバナーカードを派生（画像あり・30分バケットでシャッフル→先頭最大 HERO_BANNER_LIMIT=30 件）。
  const heroBanners = deriveHeroBanners(jobs);

  return (
    <main className="max-w-3xl mx-auto px-4 py-8">
      {/* パンくず：フクエスワーク › 求人一覧 › {label} */}
      {/* BreadcrumbList 構造化データ（可視パンくずと同一内容。2026-08-05） */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJsonLdString(buildBreadcrumbJsonLd([
        { name: 'フクエスワーク', path: '/jobs' },
        { name: '求人一覧', path: '/jobs' },
        { name: label, path: `/jobs/area/${slug}` },
      ])) }} />
      <nav aria-label="パンくずリスト" className="flex items-center gap-1.5 mb-3" style={{ fontSize: '13px' }}>
        <CardLink href="/jobs" className="hover:opacity-80 transition-opacity flex-shrink-0 whitespace-nowrap" style={{ color: '#059669' }}>
          フクエスワーク
        </CardLink>
        <span aria-hidden className="flex-shrink-0" style={{ color: '#999' }}>›</span>
        <CardLink href="/jobs" className="hover:opacity-80 transition-opacity flex-shrink-0 whitespace-nowrap" style={{ color: '#059669' }}>
          求人一覧
        </CardLink>
        <span aria-hidden className="flex-shrink-0" style={{ color: '#999' }}>›</span>
        <span aria-current="page" className="font-semibold" style={{ color: '#4D7C0F' }}>
          {label}
        </span>
      </nav>

      {/* エリア専用ヒーローバナー（area_hero_banners から fetch・行があるエリアのみ表示）。パンくず直下・スライダー上。 */}
      <AreaHeroBanner banner={heroBanner} areaLabel={label} />

      {/* このエリア専用のおすすめ求人（featured_jobs.area = このエリア）。0件時はセクションごと非表示。
          見出しは表示名（areaLabel経由）で「{エリア名}のおすすめ求人」。トップの並びと同順で一覧の上に置く。 */}
      <PickupSlider jobs={pickupJobs} title={`${label}のおすすめ求人`} />

      {/* このエリア×特徴タグの掛け合わせページへの入口（内部リンク網の主経路）＋他エリアへの回遊 */}
      <div className="mt-8 space-y-4">
        <FeatureBrowse title={`${label}の特徴から探す`} areaSlug={slug} />
        <AreaBrowse title="他のエリアから探す" currentArea={area} />
      </div>

      {/* バナーカードブロック（キーワード見出し h1・一覧の直上）。見出し(h1)は常に描画し、
          バナー画像は0件なら省略（コンポーネント側で分岐）。h1 を上部で常設して一覧見出しは h2 に統一する。
          直前の「他のエリアから探す」ブロックとの間に他セクション同等の上余白を確保するため mt-8 でラップ。 */}
      <div className="mt-8">
        <JobHeroBanners banners={heroBanners} title={`${label}のセラピスト求人`} />
      </div>

      {/* セラピスト求人（テキスト一覧）：ページ最下部。見出しは常に h2（h1 は上部バナーブロックが担う）。 */}
      <JobListHeading subtitle={`福岡のメンズエステ・${label}の求人`} />

      {jobs.length === 0 ? (
        <div className="rounded-2xl border border-emerald-100 bg-white p-10 text-center shadow-sm">
          <p className="text-slate-500 text-sm">現在このエリアの求人はありません</p>
          <CardLink
            href="/jobs"
            className="inline-block mt-4 text-sm font-bold px-5 py-2.5 rounded-xl border transition-colors hover:bg-emerald-50"
            style={{ borderColor: '#6EE7B7', color: '#059669' }}
          >
            すべての求人を見る →
          </CardLink>
        </div>
      ) : (
        <ul className="space-y-3">
          {shuffledJobs.map((job) => (
            <li key={job.id}>
              <JobCard job={job} />
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
