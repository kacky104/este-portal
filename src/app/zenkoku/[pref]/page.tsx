import type { Metadata } from 'next';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import { CardLink } from '@/components/CardLink';
import { PREFECTURES, REGIONS, prefectureHref } from '@/app/lib/prefectures';
import { ZenkokuShell } from '../ZenkokuShell';

// ★ 第2221便: 全国版の見本。まだ開けていない県の「準備中」ページ（noindex・DB は読まない）。
//   ★ 架空の店舗は載せない。公開中の県（href あり）は、このページを作らない。
export const dynamicParams = false;

export function generateStaticParams() {
  return PREFECTURES.filter((p) => !p.href).map((p) => ({ pref: p.slug }));
}

type Props = { params: Promise<{ pref: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { pref } = await params;
  const p = PREFECTURES.find((x) => x.slug === pref);
  const title = `${p?.short ?? ''}メンズエステ情報・口コミポータルサイト【フクエス】（準備中）`;
  const description = `フクエス${p?.name ?? ''}版は準備中です。掲載店舗を募集しています。`;
  return {
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: { title, description, siteName: 'フクエス', images: [{ url: '/logo.png' }], locale: 'ja_JP', type: 'website' },
    twitter: { card: 'summary', title, description, images: ['/logo.png'] },
  };
}

// いまの福岡のサイトで実際に動いているものだけを書く。
const FEATURES = [
  { title: '店舗とセラピストの紹介', body: '料金・アクセス・プロフィールを写真つきで掲載します。' },
  { title: '出勤情報', body: '今日と今週の出勤を、一覧から探せます。' },
  { title: '口コミ・写メ日記', body: '来店された方の声と、セラピストの日記が集まります。' },
  { title: 'ネット予約', body: '店舗のページから、そのまま予約を申し込めます。' },
];

export default async function PrefecturePage({ params }: Props) {
  const { pref } = await params;
  const p = PREFECTURES.find((x) => x.slug === pref);
  if (!p || p.href) notFound();
  const region = REGIONS.find((r) => r.key === p.region)!;
  const neighbors = PREFECTURES.filter((x) => x.region === p.region && x.slug !== p.slug);

  return (
    <ZenkokuShell brand={`${p.short}メンズエステポータル`}>
      <div className="relative overflow-hidden bg-slate-800 text-white">
        <Image src={region.image} alt="" fill priority sizes="100vw" className="object-cover object-[50%_28%]" />
        <div className="absolute inset-0 bg-black/60" />
        <div className="relative max-w-5xl mx-auto px-4 py-10 sm:py-16">
          <CardLink href="/zenkoku" className="inline-block py-1 text-xs hover:underline">← 都道府県を選びなおす</CardLink>
          <h1 className="mt-3 text-[26px] sm:text-4xl font-bold leading-snug">{p.short}のメンズエステ</h1>
          <p className="mt-3 text-sm sm:text-base leading-relaxed">{p.name}のページは準備中です。掲載店舗を募集しています。</p>
        </div>
      </div>
      <div className="max-w-5xl mx-auto px-4 py-9">
        <h2 className="text-lg sm:text-xl font-bold">公開後に見られる内容</h2>
        <dl className="mt-4 grid sm:grid-cols-2 gap-x-10">
          {FEATURES.map((f) => (
            <div key={f.title} className="py-4 border-t border-slate-200">
              <dt className="font-bold text-[15px]">{f.title}</dt>
              <dd className="mt-1 text-sm text-slate-600 leading-relaxed">{f.body}</dd>
            </div>
          ))}
        </dl>
        <CardLink href="/" className="mt-5 flex sm:inline-flex items-center justify-between gap-4 px-6 py-4 bg-gradient-to-r from-[#EA580C] to-[#DB2777] text-white font-bold hover:brightness-110 transition">
          <span>公開中の福岡のページを見る</span>
          <span aria-hidden="true">→</span>
        </CardLink>

        <h2 className="mt-11 text-sm font-bold text-slate-700">{region.label}エリアのほかの地域</h2>
        <ul className="mt-3 flex flex-wrap gap-1.5">
          {neighbors.map((n) => (
            <li key={n.slug}>
              <CardLink
                href={prefectureHref(n)}
                className={`flex items-center h-11 px-4 border text-[13px] ${n.href ? 'border-transparent bg-gradient-to-r from-[#EA580C] to-[#DB2777] text-white font-bold' : 'border-slate-300 bg-white text-slate-700 hover:border-pink-500 hover:text-pink-700'}`}
              >
                {n.short}
              </CardLink>
            </li>
          ))}
        </ul>
      </div>
    </ZenkokuShell>
  );
}
