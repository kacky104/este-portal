import type { Metadata } from 'next';
import Image from 'next/image';
import { CardLink } from '@/components/CardLink';
import { ResponsivePicture } from '@/app/components/ResponsivePicture';
import { PREFECTURES, REGIONS, prefectureHref } from '@/app/lib/prefectures';
import { fetchZenkokuLive } from '@/app/lib/zenkokuLive';
import { TherapistScroller } from '@/app/components/TherapistScroller';
import { Stars } from '@/app/components/Stars';
import { DiaryThumb } from '@/components/DiaryThumb';
import { DiaryDate } from '@/components/DiaryDate';
import { ZenkokuShell } from './ZenkokuShell';

// ★ 第2221便（2026-12-31・カッキーさん）: 全国版トップの見本。代理店に見せるためのページ。
//   ★ 検索に出さない（noindex）・サイトのどこからもリンクしない・サイトマップにも入れない。
//   ★ 本番のトップ（/）は変えていない。2県目の契約がまとまったら、この画面をトップにして福岡を /fukuoka へ移す予定。
// ★ 第2222便: 日本地図の並びをやめ、大きな写真＋地方ごとの写真つきパネルに作り替えた。
// ★ 第2223便（カッキーさん OK）: 福岡の実際の情報（数・出勤中・口コミ・写メ日記）を並べた。公開の情報を読むだけ・10分ごとに作り直す。
export const revalidate = 600;

const TITLE = '全国メンズエステ情報・口コミポータルサイト【フクエス】';
const DESCRIPTION = '都道府県からメンズエステを探せる、フクエス全国版（準備中）です。';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: { index: false, follow: false },
  openGraph: { title: TITLE, description: DESCRIPTION, siteName: 'フクエス', images: [{ url: '/logo.png' }], locale: 'ja_JP', type: 'website' },
  twitter: { card: 'summary', title: TITLE, description: DESCRIPTION, images: ['/logo.png'] },
};

const OPEN_CLASS = 'bg-gradient-to-r from-[#EA580C] to-[#DB2777] text-white font-bold';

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
  const { stats, reviews, diaries, moreCardImage } = await fetchZenkokuLive();
  return (
    <ZenkokuShell>
      <section className="relative overflow-hidden bg-[#1a0409] h-[470px] sm:h-[480px]">
        <ResponsivePicture
          fill
          sp={{ src: '/hp-a/hero-sp-magenta.webp', width: 1080, height: 760 }}
          pc={{ src: '/hp-a/hero-pc-magenta.webp', width: 2400, height: 960 }}
          alt=""
          sizes="100vw"
          priority
          className="object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent md:bg-gradient-to-r md:from-black/80 md:via-black/40" />
        <div className="relative h-full max-w-5xl mx-auto px-4 flex flex-col justify-end md:justify-center pb-6 md:pb-0 text-white">
          <h1 className="text-[clamp(21px,7.2vw,27px)] sm:text-[40px] font-bold leading-[1.35]">
            全国のメンズエステを、<br />都道府県から探す。
          </h1>
          <p className="mt-2 sm:mt-4 text-sm sm:text-base leading-relaxed">店舗情報・出勤・口コミ・写メ日記をまとめて見られます。</p>
          <CardLink href="/" className={`mt-4 sm:mt-7 self-stretch sm:self-start flex items-center justify-between gap-5 px-6 py-4 hover:brightness-110 transition ${OPEN_CLASS}`}>
            <span>公開中の福岡を見る</span>
            <span aria-hidden="true">→</span>
          </CardLink>
          {stats.length > 0 && (
            <div className="mt-5 sm:mt-7">
              <p className="text-xs">福岡の掲載数</p>
              <dl className="mt-1.5 flex justify-between sm:justify-start sm:gap-9">
                {stats.map((x) => (
                  <div key={x.label} className="flex flex-col-reverse">
                    <dt className="text-[11px] sm:text-xs whitespace-nowrap">{x.label}</dt>
                    <dd className="text-[19px] sm:text-[26px] font-bold leading-tight tabular-nums whitespace-nowrap">
                      {x.count.toLocaleString('ja-JP')}<span className="ml-0.5 text-[11px] sm:text-sm">{x.unit}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      </section>

      <div className="max-w-5xl mx-auto px-4 pt-8 sm:pt-12 pb-14">
        <h2 className="text-xl sm:text-2xl font-bold">エリアを選ぶ</h2>
        <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">福岡は公開中です。ほかの地域は掲載店舗を募集しています。</p>

        <div className="mt-5 grid sm:grid-cols-2 lg:grid-cols-3 gap-x-5 gap-y-8">
          {REGIONS.map((r) => (
            <section key={r.key} aria-label={`${r.label}エリア`}>
              <div className="relative h-32 sm:h-36 overflow-hidden bg-slate-800">
                <Image src={r.image} alt="" fill sizes="(max-width: 639px) 100vw, (max-width: 1023px) 50vw, 330px" className="object-cover object-[50%_28%]" />
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />
                <h3 className="absolute left-4 bottom-3 text-white text-[21px] font-bold leading-tight">{r.label}エリア</h3>
              </div>
              <ul className="mt-1.5 grid grid-cols-4 gap-1.5">
                {PREFECTURES.filter((p) => p.region === r.key).map((p) => (
                  <li key={p.slug}>
                    <CardLink
                      href={prefectureHref(p)}
                      className={`flex items-center justify-center h-11 border text-[13px] whitespace-nowrap transition ${p.href ? `border-transparent hover:brightness-110 ${OPEN_CLASS}` : 'border-slate-300 bg-white text-slate-700 hover:border-pink-500 hover:text-pink-700'}`}
                    >
                      {p.short}
                    </CardLink>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>

      <section className="border-t border-slate-200 bg-slate-50">
        <div className="max-w-5xl mx-auto px-4 py-8 sm:py-12">
          <SectionHead title="福岡で出勤中のセラピスト" href="/working" more="一覧を見る →" />
          <TherapistScroller showAge bleedMobile largeMobile moreImageUrl={moreCardImage} />
        </div>
      </section>

      {reviews.length > 0 && (
        <section className="max-w-5xl mx-auto px-4 py-8 sm:py-12">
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

      {diaries.length > 0 && (
        <section className="border-t border-slate-200 max-w-5xl mx-auto px-4 pt-8 sm:pt-12 pb-14">
          <SectionHead title="新着の写メ日記" href="/diary" more="もっと見る →" />
          <ul className="grid grid-cols-2 md:grid-cols-4 gap-x-2 sm:gap-x-4 gap-y-5">
            {diaries.map((d) => (
              <li key={d.id}>
                <CardLink href={`/diary/${d.id}`} className="group block">
                  <div className="relative aspect-square overflow-hidden bg-slate-100">
                    {d.image || d.therapistImage ? (
                      <DiaryThumb src={(d.image || d.therapistImage) as string} alt="" className={`w-full h-full object-cover group-hover:brightness-95 transition ${d.image ? '' : 'object-top'}`} />
                    ) : (
                      <span className="flex h-full items-center justify-center text-3xl font-bold text-slate-400">{d.therapistName.charAt(0)}</span>
                    )}
                  </div>
                  <p className="mt-2 text-[13px] font-bold leading-snug line-clamp-2 break-all">{d.title || `${d.therapistName}の写メ日記`}</p>
                  <p className="mt-1.5 flex items-center gap-1.5 min-w-0 text-xs text-slate-600">
                    <PrefMark />
                    <span className="min-w-0 truncate">{d.therapistName}</span>
                    <DiaryDate iso={d.createdAt} className="ml-auto flex-shrink-0 text-[11px] text-slate-500" />
                  </p>
                  <p className="mt-0.5 truncate text-[11px] text-slate-500">{d.salonName}</p>
                </CardLink>
              </li>
            ))}
          </ul>
        </section>
      )}
    </ZenkokuShell>
  );
}
