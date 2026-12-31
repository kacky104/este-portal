import type { Metadata } from 'next';
import Image from 'next/image';
import { CardLink } from '@/components/CardLink';
import { ResponsivePicture } from '@/app/components/ResponsivePicture';
import { PREFECTURES, REGIONS, prefectureHref } from '@/app/lib/prefectures';
import { ZenkokuShell } from './ZenkokuShell';

// ★ 第2221便（2026-12-31・カッキーさん）: 全国版トップの見本。代理店に見せるためのページ。
//   ★ 検索に出さない（noindex）・サイトのどこからもリンクしない・サイトマップにも入れない。DB は読まない。
//   ★ 本番のトップ（/）は変えていない。2県目の契約がまとまったら、この画面をトップにして福岡を /fukuoka へ移す予定。
// ★ 第2222便: 日本地図の並びをやめ、大きな写真＋地方ごとの写真つきパネルに作り替えた。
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

export default function ZenkokuPage() {
  return (
    <ZenkokuShell>
      <section className="relative overflow-hidden bg-[#1a0409] h-[400px] sm:h-[440px]">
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
    </ZenkokuShell>
  );
}
