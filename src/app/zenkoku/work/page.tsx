import type { Metadata } from 'next';
import { CardLink } from '@/components/CardLink';
import { ResponsivePicture } from '@/app/components/ResponsivePicture';
import { createPublicClient } from '@/app/lib/supabase/public';
import { fetchActiveJobs, JOB_BOOST_WEIGHT } from '@/app/lib/jobs';
import { shuffleJobs } from '@/app/lib/shuffleJobs';
import { fetchLatestWorkNews, WORK_NEWS_FEED_TOP } from '@/app/lib/workNewsFeed';
import { fetchPublishedArticles } from '@/app/lib/workArticles';
import { FeatureBrowse } from '@/app/jobs/FeatureBrowse';
import { WorkNewsFeedList } from '@/app/jobs/WorkNewsFeedList';
import { ArticleCard } from '@/app/jobs/column/ArticleCard';
import { RegionPicker } from '../RegionPicker';
import { WorkZenkokuShell } from './WorkZenkokuShell';
import { ZenkokuJobCard } from './ZenkokuJobCard';

// ★ 第2258便（2027-01-01・カッキーさん）: フクエスワーク全国版トップの見本。/zenkoku（フクエス全国版の見本）と同じ扱い。
//   ★ 検索に出さない（noindex）・今のサイトからリンクしない・サイトマップにも入れない。今の /jobs は変えていない。
//   ★ 中身は今の /jobs と同じ読み取り（公開の情報を読むだけ・10分ごとに作り直す）。新しい問い合わせは作っていない。
export const revalidate = 600;

const TITLE = '全国のメンズエステ求人・セラピスト募集【フクエスワーク】';
const DESCRIPTION = 'メンズエステのお仕事探しなら、フクエスワーク。都道府県からセラピスト求人を探せる全国版（準備中）です。';

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  robots: { index: false, follow: false },
  icons: {
    icon: [
      { url: '/favicon-fukuwork.ico', sizes: 'any' },
      { url: '/favicon-fukuwork-32.png', type: 'image/png', sizes: '32x32' },
      { url: '/favicon-fukuwork-16.png', type: 'image/png', sizes: '16x16' },
    ],
    apple: [{ url: '/apple-touch-icon-fukuwork.png', sizes: '180x180' }],
  },
  openGraph: { title: TITLE, description: DESCRIPTION, siteName: 'フクエスワーク', images: [{ url: '/logo-fukuwork.png' }], locale: 'ja_JP', type: 'website' },
  twitter: { card: 'summary', title: TITLE, description: DESCRIPTION, images: ['/logo-fukuwork.png'] },
};

// いま載っている求人は全部福岡。2県目を開けるときに、店の都道府県を読んで出す。
const PREF = '福岡';
const JOBS_SHOWN = 6;

// コラムは、福岡にふれていない（そのまま全国で読める）記事だけを出す（調査メモ_コラムと用語集の仕分け の D）。
const NATIONAL_COLUMNS = new Set([
  'busy-season-guide', 'customer-trouble-guide', 'healthy-shop-guide', 'industry-daily-flow', 'interview-preparation',
  'interview-questions-guide', 'payment-cycle-guide', 'profile-photo-guide', 'quit-guide', 'training-guide',
]);

function SectionHead({ title, href, more }: { title: string; href: string; more: string }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-3">
      <h2 className="text-[clamp(15px,4.8vw,18px)] font-bold leading-snug sm:text-2xl">{title}</h2>
      <CardLink href={href} className="flex-shrink-0 py-1 text-xs font-bold text-emerald-700 hover:underline sm:text-sm">{more}</CardLink>
    </div>
  );
}

export default async function ZenkokuWorkPage() {
  const [jobs, news, articles] = await Promise.all([
    fetchActiveJobs().catch(() => []),
    fetchLatestWorkNews(createPublicClient(), WORK_NEWS_FEED_TOP, true).catch(() => []),
    fetchPublishedArticles().catch(() => []),
  ]);
  const count = (slug: string) => jobs.filter((j) => j.features.includes(slug)).length;
  const stats = [
    { label: '掲載求人', n: jobs.length },
    { label: '未経験歓迎', n: count('mikeiken') },
    { label: '日払いOK', n: count('hibarai') },
    { label: '体験入店OK', n: count('taiken') },
  ].filter((s) => s.n > 0);
  // 並びは今の /jobs と同じ（1日1回の入れ替え・バナー設置の店は上に来やすい）
  const shown = shuffleJobs(jobs, (j) => (j.jobBoost ? JOB_BOOST_WEIGHT : 1)).slice(0, JOBS_SHOWN);
  const columns = articles.filter((a) => NATIONAL_COLUMNS.has(a.slug)).slice(0, 4);

  return (
    <WorkZenkokuShell>
      {/* ★ 第2260便（カッキーさん）: 写真を全国版専用のもの（カフェでスマホを見る女性・OpenArt）に。PC は画面が広いほど少し高くして、顔とスマホが切れないようにする。 */}
      <section className="relative h-[220px] overflow-hidden bg-[#eef6ea] sm:h-[420px] lg:h-[clamp(420px,30vw,560px)]">
        <ResponsivePicture
          fill
          sp={{ src: '/work-zenkoku-hero-sp.webp', width: 1280, height: 720 }}
          pc={{ src: '/work-zenkoku-hero-pc.webp', width: 2400, height: 1029 }}
          spMax={639.98}
          alt=""
          sizes="100vw"
          priority
          className="object-cover object-[100%_45%] sm:object-[85%_8%]"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-white/85 via-white/45 via-50% to-transparent to-70%" />
        <div className="relative mx-auto flex h-full max-w-5xl flex-col justify-center px-4">
          <h1 className="font-bold leading-snug text-slate-900">
            <span className="block text-[15px] sm:text-[20px] lg:text-[26px]">全国のメンズエステの</span>
            <span className="block text-[clamp(18px,5.6vw,21px)] sm:text-[30px] lg:text-[40px]">お仕事探しなら</span>
            <span className="mt-1 block text-[clamp(22px,7.2vw,27px)] leading-tight text-emerald-700 sm:mt-2 sm:text-[40px] lg:text-[56px]">フクエスワーク</span>
          </h1>
          <p className="mt-2 text-[clamp(11px,3.2vw,12px)] leading-relaxed text-slate-700 sm:mt-4 sm:text-sm lg:text-base">未経験から、働きたい街で。<br className="lg:hidden" />都道府県と条件から探せます。</p>
        </div>
      </section>

      {stats.length > 0 && (
        <section className="pt-1 sm:pb-1 sm:pt-2.5">
          <dl className="mx-auto grid max-w-5xl px-1 text-center sm:px-4" style={{ gridTemplateColumns: `repeat(${stats.length}, minmax(0, 1fr))` }}>
            {stats.map((s) => (
              <div key={s.label} className="flex flex-col-reverse py-[3px] sm:py-[5px]">
                <dt className="mt-0.5 whitespace-nowrap text-[10px] leading-tight text-slate-500 sm:text-xs">{s.label}</dt>
                <dd className="whitespace-nowrap text-[16px] font-bold leading-tight tabular-nums text-emerald-700 sm:text-[22px]">
                  {s.n.toLocaleString('ja-JP')}<span className="ml-0.5 text-[10px] sm:text-xs">件</span>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <div className="mx-auto max-w-5xl px-4 pb-3.5 pt-2.5 sm:pb-12 sm:pt-10">
        <h2 className="text-xl font-bold sm:text-2xl">働きたいエリアを選ぶ</h2>
        <RegionPicker site="work" />
      </div>

      <div className="mx-auto max-w-5xl px-4 pb-4 sm:pb-12">
        <div className="mx-auto max-w-3xl"><FeatureBrowse /></div>
      </div>

      {shown.length > 0 && (
        <section className="mx-auto max-w-5xl border-t border-slate-200 px-4 py-3.5 sm:py-12">
          <SectionHead title="募集中の求人" href="/jobs" more="もっと見る →" />
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
            {shown.map((j) => <li key={j.id} className="min-w-0"><ZenkokuJobCard job={j} pref={PREF} /></li>)}
          </ul>
        </section>
      )}

      <div className="mx-auto max-w-5xl px-4 py-3.5 sm:py-8">
        <CardLink href="/jobs/matching" className="mx-auto block max-w-3xl transition hover:brightness-105">
          <ResponsivePicture
            pc={{ src: '/matching-banner-pc-v4.webp', width: 2172, height: 724 }}
            sp={{ src: '/matching-banner-sp-v4.webp', width: 1495, height: 1052 }}
            alt="フクエスワーク公式マッチング｜希望のエリアや条件から、あなたに合うお店探しをお手伝いします。相談無料・未経験OK"
            sizes="(max-width: 767px) 100vw, 768px"
            className="h-auto w-full"
          />
        </CardLink>
      </div>

      {news.length > 0 && (
        <section className="mx-auto max-w-5xl border-t border-slate-200 px-4 py-3.5 sm:py-12">
          <SectionHead title="お店からの新着情報" href="/jobs/news" more="もっと見る →" />
          <WorkNewsFeedList items={news} />
        </section>
      )}

      {columns.length > 0 && (
        <section className="mx-auto max-w-5xl border-t border-slate-200 px-4 pb-14 pt-3.5 sm:pt-12">
          <SectionHead title="はじめての方へ お仕事コラム" href="/jobs/column" more="すべて見る →" />
          <ul className="grid gap-3 md:grid-cols-2">
            {columns.map((a) => <li key={a.id} className="min-w-0"><ArticleCard article={a} /></li>)}
          </ul>
          <p className="mt-4 text-sm">
            <CardLink href="/jobs/glossary" className="inline-block py-1 font-bold text-emerald-700 hover:underline">セラピスト用語集を見る →</CardLink>
          </p>
        </section>
      )}
    </WorkZenkokuShell>
  );
}
