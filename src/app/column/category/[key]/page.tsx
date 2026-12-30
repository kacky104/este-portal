import { CardLink } from '@/components/CardLink';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  MAIN_ARTICLE_CATEGORY_ORDER,
  mainArticleCategoryLabel,
  mainArticleCategoryDescription,
  isValidMainArticleCategory,
} from '@/app/lib/mainArticleCategories';
import { fetchPublishedMainArticlesByCategory } from '@/app/lib/mainArticles';
import { ArticleCard } from '../../ArticleCard';
import { CategoryChips } from '../../CategoryChips';
import { ColumnHeading } from '../../ColumnHeading';
import { buildBreadcrumbJsonLd, toJsonLdString } from '@/app/lib/jsonLd';
import { PageHero } from '@/app/components/PageHero';
import { fetchPageHero } from '@/app/lib/pageHero';
import { AdBanner } from '@/app/components/AdBanner';
import { fetchActiveAdBanners } from '@/app/lib/adBanners';

// 本体コラムのカテゴリ別一覧（ワーク側 jobs/column/category/[key] のピンクテーマ版）。

export const revalidate = 600;

const SITE_URL = 'https://fukues.com';

// 4カテゴリを事前生成（完全SSG）。不正 key は下の notFound で弾く。
export async function generateStaticParams() {
  return MAIN_ARTICLE_CATEGORY_ORDER.map((key) => ({ key }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ key: string }>;
}): Promise<Metadata> {
  const { key } = await params;
  if (!isValidMainArticleCategory(key)) return {};
  const label = mainArticleCategoryLabel(key);
  const title = `${label}のコラム`;
  // ★ 画面に出している説明文とまったく同じものを使う（2026-08-18 第23便）。
  //   以前はここだけ「福岡のメンズエステをもっと楽しむための『◯◯』に関するコラム記事一覧。」という
  //   カテゴリ名を差し替えただけの定型文で、4カテゴリがほぼ同じ文面になっていた。
  const description = mainArticleCategoryDescription(key);
  return {
    title,
    description,
    alternates: { canonical: `/column/category/${key}` },
    openGraph: {
      title: `${title}｜フクエス`,
      description,
      url: `${SITE_URL}/column/category/${key}`,
      siteName: 'フクエス',
      type: 'website',
      images: [{ url: `${SITE_URL}/ogp.png` }],
    },
  };
}

export default async function MainColumnCategoryPage({
  params,
}: {
  params: Promise<{ key: string }>;
}) {
  const { key } = await params;
  if (!isValidMainArticleCategory(key)) notFound();

  const label = mainArticleCategoryLabel(key);
  // 記事一覧・ヘッダー画像・ルックバナーは互いに独立なので並列取得。
  // ★ ヒーローは一覧ページ（/column）と【同じ 'column' キー】。カテゴリごとに別画像は持たない
  //   （カテゴリのチップを押した瞬間にヒーローが入れ替わると、別サイトに来たように見えるため）。
  const [articles, hero, adBanners] = await Promise.all([
    fetchPublishedMainArticlesByCategory(key),
    fetchPageHero('column'),
    fetchActiveAdBanners(),
  ]);

  return (
    <main className="max-w-3xl mx-auto px-4 py-8">
      {/* パンくず：フクエス › コラム › カテゴリ */}
      {/* BreadcrumbList 構造化データ（可視パンくずと同一内容。2026-08-05） */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJsonLdString(buildBreadcrumbJsonLd([
        { name: 'フクエス', path: '/' },
        { name: 'コラム', path: '/column' },
        { name: label, path: `/column/category/${key}` },
      ])) }} />
      <nav aria-label="パンくずリスト" className="flex items-center gap-1.5 mb-3" style={{ fontSize: '13px' }}>
        <CardLink href="/" className="text-pink-600 hover:opacity-80 transition-opacity flex-shrink-0 whitespace-nowrap">
          フクエス
        </CardLink>
        <span aria-hidden className="flex-shrink-0 text-slate-400">›</span>
        <CardLink href="/column" className="text-pink-600 hover:opacity-80 transition-opacity flex-shrink-0 whitespace-nowrap">
          コラム
        </CardLink>
        <span aria-hidden className="flex-shrink-0 text-slate-400">›</span>
        <span aria-current="page" className="font-semibold text-pink-700">
          {label}
        </span>
      </nav>

      {/* ページ別ヒーロー画像（/column と同じ画像・同じ置き場所）。設定は /admin の「コラム」1か所。 */}
      <PageHero url={hero} alt="メンズエステコラム" fullBleedMobile contentMax={768} />

      {/* 見出し・説明文・カテゴリチップは中央寄せ（2026-08-18 第23便）。
          説明文は lib/mainArticleCategories.ts の1か所から。<meta description> と同じ出どころ。 */}
      <ColumnHeading title={`${label}のコラム`} description={mainArticleCategoryDescription(key)} />

      <CategoryChips activeKey={key} />

      {/* ルックバナー（タブの下）。一覧（/column）と同じ2枠（2026-08-19 第24便）。
          ここに置かないと、タブを押した瞬間にバナーが消える（ヒーロー画像と同じ判断基準）。 */}
      <AdBanner banners={adBanners} />

      {articles.length === 0 ? (
        <div className="rounded-2xl border border-pink-100 bg-white p-10 text-center text-slate-500 text-sm shadow-sm">
          このカテゴリのコラムは準備中です。
        </div>
      ) : (
        <ul className="space-y-3">
          {articles.map((a) => (
            <li key={a.id}>
              <ArticleCard article={a} />
            </li>
          ))}
        </ul>
      )}

      {/* ルックバナー（最後のコラムカードの下）。上の枠とは独立にランダム抽選。 */}
      <AdBanner banners={adBanners} />
    </main>
  );
}
