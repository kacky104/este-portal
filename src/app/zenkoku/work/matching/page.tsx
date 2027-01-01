import type { Metadata } from 'next';
import { CardLink } from '@/components/CardLink';
import { ResponsivePicture } from '@/app/components/ResponsivePicture';
import { MatchingFlow } from '@/app/jobs/matching/MatchingFlow';
import { PREFECTURES, REGIONS } from '@/app/lib/prefectures';
import { WorkZenkokuShell } from '../WorkZenkokuShell';

// ★ 第2269便（2027-01-01・カッキーさん）: フクエスワーク全国版の見本の「公式マッチング」の入口。
//   全国版のバナーを押すとここへ来る。入力フォームの場所で都道府県を選び、その県のマッチングのフォームへ進む。
//   ★ いまは福岡だけ（今の /jobs/matching のフォームへ）。ほかの県は灰色で、押しても移動しない。
//   ★ 検索に出さない（noindex）。今の /jobs/matching の中身は変えていない（フォームに目印の id を足しただけ）。
export const revalidate = 600;

const TITLE = 'お仕事マッチング｜働きたい都道府県を選ぶ【フクエスワーク】';
const DESCRIPTION = '希望を教えていただくだけで、運営があなたに合うお店を無料でお探しします。まず、働きたい都道府県を選んでください。';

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
};

export default function ZenkokuWorkMatchingPage() {
  return (
    <WorkZenkokuShell>
      <div className="mx-auto max-w-3xl px-4 pt-4 sm:pt-8">
        <nav aria-label="パンくずリスト" className="mb-3 flex items-center gap-1.5 text-[13px]">
          <CardLink href="/zenkoku/work" className="py-1 text-emerald-700 hover:underline">フクエスワーク</CardLink>
          <span aria-hidden className="text-slate-400">›</span>
          <span aria-current="page" className="font-semibold text-slate-700">お仕事マッチング</span>
        </nav>
        <ResponsivePicture
          pc={{ src: '/matching-banner-pc-v4.webp', width: 2172, height: 724 }}
          sp={{ src: '/matching-banner-sp-v4.webp', width: 1495, height: 1052 }}
          alt="フクエスワーク公式マッチング｜希望のエリアや条件から、あなたに合うお店探しをお手伝いします。相談無料・未経験OK"
          sizes="(max-width: 767px) 100vw, 768px"
          priority
          className="h-auto w-full"
        />
      </div>

      <div className="mt-4 sm:mt-8">
        <MatchingFlow footnote={{ pc: 'まずは下から、働きたい都道府県を選んでください', sp: '下から働きたい都道府県を選んでください' }} />
      </div>

      <div className="mx-auto max-w-3xl px-4 pb-14 pt-6">
        <section aria-labelledby="pref-title" className="border border-emerald-200 bg-white px-4 py-5 sm:px-7 sm:py-7">
          <p className="text-[12px] font-bold text-emerald-700">STEP 01 の前に</p>
          <h2 id="pref-title" className="mt-1 text-[18px] font-bold leading-snug sm:text-xl">働きたい都道府県を選んでください</h2>
          <p className="mt-1.5 text-[13px] leading-relaxed text-slate-600">
            選んだ都道府県の入力フォームへ進みます。いまは福岡だけ受け付けています。ほかの都道府県は準備中です。
          </p>

          <div className="mt-5 space-y-5">
            {REGIONS.map((r) => (
              <div key={r.key} role="group" aria-label={`${r.label}エリア`}>
                <h3 className="mb-2 border-l-4 border-emerald-500 pl-2 text-[13px] font-bold text-slate-700">{r.label}</h3>
                <ul className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                  {PREFECTURES.filter((p) => p.region === r.key).map((p) => (
                    <li key={p.slug}>
                      {p.workMatchingHref ? (
                        <CardLink
                          href={p.workMatchingHref}
                          className="flex h-11 items-center justify-center border-2 border-emerald-500 bg-emerald-50 text-[13px] font-bold whitespace-nowrap text-emerald-800 transition hover:bg-emerald-100"
                        >
                          {p.short}
                        </CardLink>
                      ) : (
                        <span aria-disabled="true" className="flex h-11 items-center justify-center border border-slate-200 bg-slate-100 text-[13px] whitespace-nowrap text-slate-500">
                          {p.short}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <p className="mt-4 text-[11px] leading-relaxed text-slate-500">
          ・掲載店舗への就業をお手伝いする無料のサービスです。無理な勧誘は行いません。<br />
          ・個人情報の取り扱いは
          <CardLink href="/jobs/privacy" className="text-emerald-700 hover:underline">フクエスワークプライバシーポリシー</CardLink>
          をご確認ください。
        </p>
      </div>
    </WorkZenkokuShell>
  );
}
