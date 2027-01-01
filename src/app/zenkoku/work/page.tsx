import type { Metadata } from 'next';
import Image from 'next/image';
import { CardLink } from '@/components/CardLink';
import { ResponsivePicture } from '@/app/components/ResponsivePicture';
import { fetchActiveJobs } from '@/app/lib/jobs';
import { fetchPublishedArticles } from '@/app/lib/workArticles';
import { ArticleCard } from '@/app/jobs/column/ArticleCard';
import { RegionPicker } from '../RegionPicker';
import { WorkZenkokuShell } from './WorkZenkokuShell';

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
  openGraph: { title: TITLE, description: DESCRIPTION, siteName: 'フクエスワーク', images: [{ url: '/ogp-fukuwork-zenkoku.jpg', width: 1200, height: 630 }], locale: 'ja_JP', type: 'website' },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: ['/ogp-fukuwork-zenkoku.jpg'] },
};


function SectionHead({ title, href, more }: { title: string; href: string; more: string }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-3">
      <h2 className="text-[clamp(15px,4.8vw,18px)] font-bold leading-snug sm:text-2xl">{title}</h2>
      <CardLink href={href} className="flex-shrink-0 py-1 text-xs font-bold text-emerald-700 hover:underline sm:text-sm">{more}</CardLink>
    </div>
  );
}

export default async function ZenkokuWorkPage() {
  const [jobs, articles] = await Promise.all([
    fetchActiveJobs().catch(() => []),
    fetchPublishedArticles().catch(() => []),
  ]);
  // ★ 第2263便（カッキーさん）: 数は掲載店舗数だけ（求人を公開中の店の数。同じ店は1つに数える）。
  const salonCount = new Set(jobs.map((j) => j.salon.id)).size;
  // ★ 第2271便（カッキーさん）: コラムは全部の記事から、更新日（無ければ公開日）の新しい順に4本。福岡の記事も外さない。
  const columns = articles.slice(0, 4);

  return (
    <WorkZenkokuShell>
      {/* ★ 第2262便（カッキーさん）: 上の写真を、今の /jobs のバナーから「福岡で」を外した全国版のバナーに（PC／スマホ別・OpenArt）。
          文字は画像の中にあるので、見出し（h1）は画面に出さずに残し、alt にも同じ言葉を入れる。切らずに全体を出す。 */}
      <h1 className="sr-only">全国のメンズエステ求人・セラピスト募集｜フクエスワーク</h1>
      <ResponsivePicture
        sp={{ src: '/work-zenkoku-banner-sp.webp', width: 1280, height: 1024 }}
        pc={{ src: '/work-zenkoku-banner-pc-v2.webp', width: 2003, height: 785 }}
        alt="メンズエステのお仕事さがしならフクエスワーク｜好きな時間に好きなだけ働ける・空いた時間に・高収入"
        sizes="100vw"
        priority
        className="block h-auto w-full"
      />

      {salonCount > 0 && (
        <p className="flex items-baseline justify-center gap-2 px-4 pt-2 sm:pt-4">
          <span className="text-[12px] text-slate-600 sm:text-sm">掲載店舗数</span>
          <span className="text-[20px] font-bold leading-tight tabular-nums text-emerald-700 sm:text-[28px]">
            {salonCount.toLocaleString('ja-JP')}<span className="ml-0.5 text-[12px] sm:text-sm">店</span>
          </span>
        </p>
      )}

      <div className="mx-auto max-w-5xl px-4 pb-3.5 pt-2.5 sm:pb-12 sm:pt-10">
        <h2 className="text-xl font-bold sm:text-2xl">働きたいエリアを選ぶ</h2>
        {/* ★ 第2275便: スマホは地方を押さないと都道府県が出ないので、一言そえる。灰色の県が準備中なことも書く。 */}
        <p className="mt-1 text-[12px] text-slate-600 sm:hidden">エリアを押すと、都道府県が出ます。</p>
        <RegionPicker site="work" />
        <p className="mt-3 text-[12px] text-slate-600">灰色の都道府県は準備中です。</p>
      </div>

      {/* ★ 第2264便（カッキーさん）: 「特徴から探す」「募集中の求人」「お店からの新着情報」は消した。 */}
      <div className="mx-auto max-w-5xl px-4 py-3.5 sm:py-8">
        <CardLink href="/zenkoku/work/matching" className="mx-auto block max-w-3xl transition hover:brightness-105">
          <ResponsivePicture
            pc={{ src: '/matching-banner-pc-v4.webp', width: 2172, height: 724 }}
            sp={{ src: '/matching-banner-sp-v4.webp', width: 1495, height: 1052 }}
            alt="フクエスワーク公式マッチング｜希望のエリアや条件から、あなたに合うお店探しをお手伝いします。相談無料・未経験OK"
            sizes="(max-width: 767px) 100vw, 768px"
            className="h-auto w-full"
          />
        </CardLink>
      </div>

      {columns.length > 0 && (
        <section className="mx-auto max-w-5xl border-t border-slate-200 px-4 pb-14 pt-3.5 sm:pt-12">
          <SectionHead title="はじめての方へ お仕事コラム" href="/jobs/column" more="すべて見る →" />
          <ul className="grid gap-3 md:grid-cols-2">
            {columns.map((a) => <li key={a.id} className="min-w-0"><ArticleCard article={a} /></li>)}
          </ul>
          {/* ★ 第2272便（カッキーさん）: 用語集への入口は、今の /jobs と同じ画像バナー（写真の左に HTML の文字）。 */}
          <CardLink
            href="/jobs/glossary"
            className="group relative mx-auto mt-6 block max-w-3xl overflow-hidden rounded-2xl border border-emerald-100 shadow-sm transition-shadow hover:shadow-md"
            aria-label="セラピスト用語集を見る"
          >
            <div className="relative h-[150px] sm:h-[180px]">
              <Image src="/work-glossary/hero-bg.webp" alt="" fill sizes="(max-width: 768px) 100vw, 768px" className="object-cover" style={{ objectPosition: 'right 20%' }} />
              <div className="absolute inset-0" style={{ background: 'linear-gradient(to right, rgba(255,255,255,0.95) 0%, rgba(255,255,255,0.8) 45%, rgba(255,255,255,0) 72%)' }} />
              <div className="absolute inset-y-0 left-0 flex w-[66%] flex-col justify-center px-4 sm:w-[64%] sm:px-7">
                <p className="text-[9px] font-bold tracking-[0.3em] sm:text-[10px]" style={{ color: '#047857' }}>THERAPIST GLOSSARY</p>
                <p className="mt-1 text-xl font-black leading-tight text-slate-900 sm:text-2xl">セラピスト用語集</p>
                <p className="mt-1.5 text-[11px] leading-snug text-slate-600 sm:text-[13px]">
                  バック率・日払い・体験入店など、<br />働く前に知りたい言葉をやさしく解説
                </p>
                <span className="mt-2.5 inline-flex w-fit items-center gap-1 rounded-full px-3 py-1 text-[11px] font-bold text-white transition-opacity group-hover:opacity-90 sm:text-xs" style={{ background: 'linear-gradient(95deg,#10B981,#84CC16)' }}>
                  用語集を見る →
                </span>
              </div>
            </div>
          </CardLink>
        </section>
      )}
    </WorkZenkokuShell>
  );
}
