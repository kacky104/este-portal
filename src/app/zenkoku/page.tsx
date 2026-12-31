import type { Metadata } from 'next';
import { CardLink } from '@/components/CardLink';
import { PREFECTURES, REGIONS, prefectureHref, type Prefecture } from '@/app/lib/prefectures';
import { ZenkokuShell } from './ZenkokuShell';

// ★ 第2221便（2026-12-31・カッキーさん）: 全国版トップの見本。代理店に見せるためのページ。
//   ★ 検索に出さない（noindex）・サイトのどこからもリンクしない・サイトマップにも入れない。DB は読まない。
//   ★ 本番のトップ（/）は変えていない。2県目の契約がまとまったら、この画面をトップにして福岡を /fukuoka へ移す予定。
const TITLE = '全国メンズエステ情報・口コミポータルサイト【フクエス】';
const DESCRIPTION = '都道府県からメンズエステを探せる、フクエス全国版（準備中）です。';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: { index: false, follow: false },
  openGraph: { title: TITLE, description: DESCRIPTION, siteName: 'フクエス', images: [{ url: '/logo.png' }], locale: 'ja_JP', type: 'website' },
  twitter: { card: 'summary', title: TITLE, description: DESCRIPTION, images: ['/logo.png'] },
};

const OPEN_CLASS = 'bg-gradient-to-br from-[#FB923C] to-[#DB2777] text-white font-bold';

function Tile({ p }: { p: Prefecture }) {
  const region = REGIONS.find((r) => r.key === p.region)!;
  const [col, row, w = 1, h = 1] = p.tile;
  return (
    <CardLink
      href={prefectureHref(p)}
      className={`flex flex-col items-center justify-center border text-[13px] lg:text-sm leading-tight whitespace-nowrap transition hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-pink-600 ${p.href ? OPEN_CLASS : 'text-slate-700'}`}
      style={{
        gridColumn: `${col} / span ${w}`,
        gridRow: `${row} / span ${h}`,
        ...(p.href ? { borderColor: '#DB2777' } : { backgroundColor: region.tint, borderColor: region.line }),
      }}
    >
      {p.short}
      {p.href && <span className="text-[10px] mt-0.5">公開中</span>}
    </CardLink>
  );
}

export default function ZenkokuPage() {
  return (
    <ZenkokuShell>
      <div className="max-w-5xl mx-auto px-4 pt-5 pb-12">
        <h1 className="bg-gradient-to-r from-[#FB923C] to-[#DB2777] text-white text-center font-bold text-[clamp(14px,4.2vw,18px)] sm:text-[22px] leading-snug py-2.5 px-2 whitespace-nowrap">
          全国メンズエステポータルサイト
        </h1>

        {/* PC・タブレット：日本地図の形に並べる。左上の空きに案内を置く。 */}
        <nav
          aria-label="都道府県から探す（地図）"
          className="hidden md:grid gap-1 mt-7"
          style={{
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr)) 12px repeat(10, minmax(0, 1fr))',
            gridTemplateRows: 'repeat(12, 46px)',
          }}
        >
          <div style={{ gridColumn: '1 / span 9', gridRow: '1 / span 5' }} className="pr-10">
            <h2 className="text-[26px] lg:text-[30px] font-bold leading-snug">都道府県から探す</h2>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">店舗情報・出勤・口コミ・写メ日記を、お住まいの地域から。</p>
            <CardLink href="/" className={`mt-5 inline-flex items-center gap-4 px-6 py-3.5 hover:brightness-95 transition ${OPEN_CLASS}`}>
              <span className="text-lg">福岡のメンズエステを見る</span>
              <span aria-hidden="true">→</span>
            </CardLink>
            <p className="mt-3 text-xs text-slate-600">福岡は公開中です。ほかの地域は掲載店舗を募集しています。</p>
          </div>
          {PREFECTURES.map((p) => <Tile key={p.slug} p={p} />)}
        </nav>

        {/* スマホ：地方ごとに並べる。福岡を先に出す。 */}
        <div className="md:hidden mt-5">
          <h2 className="text-lg font-bold">都道府県から探す</h2>
          <CardLink href="/" className={`mt-3 flex items-center justify-between px-4 py-4 ${OPEN_CLASS}`}>
            <span>福岡のメンズエステを見る</span>
            <span aria-hidden="true">→</span>
          </CardLink>
          <p className="mt-2 text-xs text-slate-600 leading-relaxed">福岡は公開中です。ほかの地域は掲載店舗を募集しています。</p>
          {REGIONS.map((r) => (
            <section key={r.key} className="mt-5">
              <h3 className="text-sm font-bold text-slate-700 mb-2">{r.label}</h3>
              <ul className="grid grid-cols-4 gap-1.5">
                {PREFECTURES.filter((p) => p.region === r.key).map((p) => (
                  <li key={p.slug}>
                    <CardLink
                      href={prefectureHref(p)}
                      className={`flex items-center justify-center h-11 border text-[13px] whitespace-nowrap ${p.href ? OPEN_CLASS : 'text-slate-700'}`}
                      style={p.href ? { borderColor: '#DB2777' } : { backgroundColor: r.tint, borderColor: r.line }}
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
