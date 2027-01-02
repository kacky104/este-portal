import type { Metadata } from 'next';
import Image from 'next/image';
import { CardLink } from '@/components/CardLink';
import { fetchZenkokuLive } from '@/app/lib/zenkokuLive';
import { fetchPublishedMainArticles } from '@/app/lib/mainArticles';
import { ArticleCard } from '@/app/column/ArticleCard';
import { Stars } from '@/app/components/Stars';
import { DiaryThumb } from '@/components/DiaryThumb';
import { DiaryDate } from '@/components/DiaryDate';
import { RegionPicker } from './RegionPicker';
import { ZenkokuHeroSlider, type HeroSlide } from './ZenkokuHeroSlider';
import { ZenkokuShell } from './ZenkokuShell';

// ★ 第2221便（2026-12-31・カッキーさん）: 全国版トップの見本。代理店に見せるためのページ。
//   ★ 検索に出さない（noindex）・サイトのどこからもリンクしない・サイトマップにも入れない。
//   ★ 本番のトップ（/）は変えていない。2県目の契約がまとまったら、この画面をトップにして福岡を /fukuoka へ移す予定。
// ★ 第2222便: 日本地図の並びをやめ、大きな写真＋地方ごとの写真つきパネルに作り替えた。
// ★ 第2223便（カッキーさん OK）: 福岡の実際の情報（数・出勤中・口コミ・写メ日記）を並べた。公開の情報を読むだけ・10分ごとに作り直す。
export const revalidate = 600;

const TITLE = '全国メンズエステ情報・口コミポータルサイト【フクエス】';
// ★ 第2225便（カッキーさん）: フクエスの意味を「福岡」から「至福」の福へ（全国版のことば）。福岡のページのタイトルは変えていない。
const DESCRIPTION = '至福のエステ探しなら、フクエス。都道府県からメンズエステを探せる全国版（準備中）です。';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: { index: false, follow: false },
  openGraph: { title: TITLE, description: DESCRIPTION, siteName: 'フクエス', images: [{ url: '/logo.png' }], locale: 'ja_JP', type: 'website' },
  twitter: { card: 'summary', title: TITLE, description: DESCRIPTION, images: ['/logo.png'] },
};

// ★ 第2238便: いちばん上のスライダー（広告枠の予定）。いまは同じ写真の色違い3枚。
const HERO_SLIDES: HeroSlide[] = [
  { pc: '/hp-a/hero-pc-magenta.webp', sp: '/hp-a/hero-sp-magenta.webp' },
  { pc: '/hp-a/hero-pc-gold.webp', sp: '/hp-a/hero-sp-gold.webp' },
  { pc: '/hp-a/hero-pc-sienna.webp', sp: '/hp-a/hero-sp-sienna.webp' },
];

/** 「どこの情報か」の印。いまは福岡だけ。 */
function PrefMark() {
  return <span className="flex-shrink-0 px-1.5 py-0.5 text-[11px] font-bold leading-none bg-pink-100 text-pink-800">福岡</span>;
}

function SectionHead({ title, href, more }: { title: string; href: string; more: string }) {
  return (
    <div className="flex items-end justify-between gap-3 mb-3">
      <h2 className="text-[clamp(15px,4.8vw,18px)] sm:text-2xl font-bold leading-snug">{title}</h2>
      <CardLink href={href} className="flex-shrink-0 py-1 text-xs sm:text-sm font-bold text-pink-700 hover:underline">{more}</CardLink>
    </div>
  );
}

export default async function ZenkokuPage() {
  // ★ 第2295便（2027-01-02・カッキーさん）: 新着コラム4本（記事はファイルから読む＝DB は読まない）。福岡の記事も外さない（フクエスワーク全国版の第2271便と同じ扱い）。
  const [{ stats, reviews, diaries }, columns] = await Promise.all([
    fetchZenkokuLive(),
    fetchPublishedMainArticles(4).catch(() => []),
  ]);
  return (
    <ZenkokuShell brand="全国メンズエステポータル">
      <h1 className="sr-only">至福のエステ探しなら フクエス</h1>
      <ZenkokuHeroSlider slides={HERO_SLIDES} />

      {/* ★ 第2231便（カッキーさん）: 見出しと数は写真の外（下）に出す。今の福岡のトップと同じ並び（写真 → 帯 → 数）。 */}
      {/* ★ 第2256便（カッキーさん）: 総会員数を足して5つになったので、スマホは左右の余白を詰めて幅いっぱいに・数字を少し小さく（18→16px）。 */}
      <section className="bg-white pt-1 sm:pt-2.5 sm:pb-1">
        <div className="max-w-5xl mx-auto px-1 sm:px-4 text-center">
          {stats.length > 0 && (
            <>
              <dl className="grid" style={{ gridTemplateColumns: `repeat(${stats.length}, minmax(0, 1fr))` }}>
                {stats.map((x) => (
                  <div key={x.label} className="flex flex-col-reverse py-[3px] sm:py-[5px]">
                    <dt className="mt-0.5 text-[10px] sm:text-xs text-slate-500 leading-tight whitespace-nowrap">{x.label}</dt>
                    <dd className="text-[16px] sm:text-[22px] font-bold leading-tight text-[#DB2777] tabular-nums whitespace-nowrap">
                      {x.count.toLocaleString('ja-JP')}<span className="ml-0.5 text-[10px] sm:text-xs">{x.unit}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </div>
      </section>

      <div className="max-w-5xl mx-auto px-4 pt-2.5 sm:pt-10 pb-3.5 sm:pb-14">
        <h2 className="text-xl sm:text-2xl font-bold">エリアを選ぶ</h2>

        <RegionPicker />
      </div>

      {/* ★ 第2291便（2027-01-02・カッキーさん）: 全国セラピストランキングの画像バナー。行き先は、今は福岡のランキング（/ranking・最初からセラピストのタブが開く）。
          2県目を開けるとき、全国のランキングへ差し替える。
          ★ 第2280便: フクエックス全国版の見本（/zenkoku/x）への入口（画像は今のトップの右の列と同じ fukux-side-banner.webp）。
          ★ 第2292便（カッキーさん）: PC（sm 以上）は2枚を横並び（左がランキング・右がフクエックス）。スマホは縦に2枚・幅いっぱい。 */}
      <div className="max-w-5xl mx-auto px-4 pb-3.5 sm:pb-12 grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-5">
        <CardLink href="/ranking" aria-label="全国セラピストランキング" className="block overflow-hidden border border-pink-100 shadow-sm transition hover:brightness-105">
          <Image src="/zenkoku-therapist-ranking-banner.webp" alt="全国セラピストランキング いま注目のセラピストをチェック" width={1200} height={630} sizes="(max-width: 639px) 100vw, 480px" className="w-full h-auto" />
        </CardLink>
        <CardLink href="/zenkoku/x" aria-label="fukuX（フクエックス）メンズエステ専用SNS" className="block overflow-hidden border border-pink-100 shadow-sm transition hover:brightness-105">
          <Image src="/fukux-side-banner.webp" alt="fukuX（フクエックス）メンズエステ専用SNS" width={1200} height={630} sizes="(max-width: 639px) 100vw, 480px" className="w-full h-auto" />
        </CardLink>
      </div>

      {/* ★ 第2242便（カッキーさん）: 出勤中のセラピストの帯は消した。写メ日記 → 口コミの順。 */}
      {diaries.length > 0 && (
        <section className="border-t border-slate-200 max-w-5xl mx-auto px-4 py-3.5 sm:py-12">
          <SectionHead title="新着の写メ日記" href="/diary" more="もっと見る →" />
          <ul className="grid grid-cols-2 md:grid-cols-4 gap-1.5 sm:gap-x-4 sm:gap-y-5">
            {diaries.map((d) => (
              <li key={d.id}>
                <CardLink href={`/diary/${d.id}`} className="group block">
                  <div className="relative aspect-square overflow-hidden bg-slate-100">
                    {d.image || d.therapistImage ? (
                      <DiaryThumb src={(d.image || d.therapistImage) as string} alt="" className={`w-full h-full object-cover group-hover:brightness-95 transition ${d.image ? '' : 'object-top'}`} />
                    ) : (
                      <span className="flex h-full items-center justify-center text-3xl font-bold text-slate-400">{d.therapistName.charAt(0)}</span>
                    )}
                    {/* ★ 第2243便（カッキーさん）: スマホは、題・名前・日付・店名を写真の中（下側）に重ねる。sm 以上は今までどおり写真の下。 */}
                    <div className="sm:hidden absolute inset-x-0 bottom-0 px-2 pt-8 pb-1.5 bg-gradient-to-t from-black/85 via-black/50 to-transparent text-white">
                      <p className="text-[12px] font-bold leading-snug line-clamp-2 break-all">{d.title || `${d.therapistName}の写メ日記`}</p>
                      <p className="mt-1 flex items-center gap-1.5 min-w-0 text-[11px]">
                        <PrefMark />
                        <span className="min-w-0 truncate">{d.therapistName}</span>
                        <DiaryDate iso={d.createdAt} className="ml-auto flex-shrink-0 text-[10px] text-white/85" />
                      </p>
                      <p className="mt-0.5 truncate text-[10px] text-white/85">{d.salonName}</p>
                    </div>
                  </div>
                  <div className="hidden sm:block">
                    <p className="mt-2 text-[13px] font-bold leading-snug line-clamp-2 break-all">{d.title || `${d.therapistName}の写メ日記`}</p>
                    <p className="mt-1.5 flex items-center gap-1.5 min-w-0 text-xs text-slate-600">
                      <PrefMark />
                      <span className="min-w-0 truncate">{d.therapistName}</span>
                      <DiaryDate iso={d.createdAt} className="ml-auto flex-shrink-0 text-[11px] text-slate-500" />
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-slate-500">{d.salonName}</p>
                  </div>
                </CardLink>
              </li>
            ))}
          </ul>
        </section>
      )}

      {reviews.length > 0 && (
        <section className="border-t border-slate-200 max-w-5xl mx-auto px-4 py-3.5 sm:py-12">
          <SectionHead title="新着の口コミ" href="/reviews" more="もっと見る →" />
          <ul className="grid grid-cols-1 md:grid-cols-3 md:gap-x-7">
            {reviews.map((r) => (
              <li key={r.id} className="min-w-0 py-4 border-t border-slate-200">
                <div className="flex items-center gap-2 min-w-0">
                  <PrefMark />
                  <CardLink href={`/therapist/${r.therapistId}`} className="min-w-0 truncate text-sm font-bold text-pink-700 hover:underline">{r.therapistName}</CardLink>
                </div>
                <p className="mt-1 truncate text-xs text-slate-600">{r.salonName}</p>
                <div className="mt-2 flex items-center gap-2">
                  <Stars value={r.overall} size={14} />
                  <span className="text-[13px] font-bold tabular-nums">{r.overall.toFixed(1)}</span>
                  <span className="min-w-0 truncate text-xs text-slate-500">{r.nickname}</span>
                </div>
                <p className="mt-2 text-[13px] leading-relaxed text-slate-700 line-clamp-4 break-words">{r.body}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      {/* ★ 第2295便（カッキーさん）: いちばん下に新着コラムと、用語集への入口（主役はエリア選びなので下に置く）。
          記事の中身は今は直さない（2県目を開けるときに仕分ける・調査メモ 12/31）。用語集の入口は第2296便で画像バナーに。 */}
      <section className="border-t border-slate-200 max-w-5xl mx-auto px-4 pt-3.5 sm:pt-12 pb-14">
        {columns.length > 0 && (
          <>
            <SectionHead title="新着コラム" href="/column" more="もっと見る →" />
            <ul className="grid gap-3 md:grid-cols-2">
              {columns.map((a) => <li key={a.id} className="min-w-0"><ArticleCard article={a} /></li>)}
            </ul>
          </>
        )}
        {/* ★ 第2296便（カッキーさん）: 用語集への入口を画像バナーに（カッキーさんが用意・横3：縦1・文字は画像の中）。 */}
        <CardLink href="/glossary" aria-label="メンズエステ用語集を見る" className="mt-5 sm:mt-8 block overflow-hidden border border-slate-200 shadow-sm transition hover:brightness-105">
          <Image src="/zenkoku-glossary-banner.webp" alt="メンズエステ用語集 はじめてでも分かる、基本のことば" width={1500} height={500} sizes="(max-width: 1055px) 100vw, 992px" className="w-full h-auto" />
        </CardLink>
      </section>
    </ZenkokuShell>
  );
}
