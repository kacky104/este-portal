'use client';

import { useState } from 'react';
import Image from 'next/image';
import { CardLink } from '@/components/CardLink';
import { PREFECTURES, REGIONS, type Prefecture, type RegionKey } from '@/app/lib/prefectures';

// ★ 第2229便（2026-12-31・カッキーさん「6ブロックで始まるのがまとまってよい」）: エリア選び。
//   スマホ … 写真つきの6ブロック（3列×2段）だけを出し、押した地方の都道府県をその下に出す。
//   sm 以上 … 今までどおり、ブロックの下に都道府県をいつも出す（押しても変わらない）。
//   ★ マークアップは1つ（スマホは section を display: contents にして、ブロックと都道府県を同じ grid に並べる）。同じリンクを2回出さない。
// ★ 第2258便: site="work" でフクエスワーク用（緑・行き先は求人ページ）。既定は今までどおりフクエス用。
// ★ 第2270便: site="matching" は見た目はフクエスワーク用のまま、行き先だけその県のお仕事マッチングのフォームにする。
export function RegionPicker({ site = 'main' }: { site?: 'main' | 'work' | 'matching' }) {
  const work = site !== 'main';
  const hrefOf = (p: Prefecture) => (site === 'matching' ? p.workMatchingHref : work ? p.workHref : p.href);
  const [open, setOpen] = useState<RegionKey | null>(null);
  return (
    <div className="mt-2 sm:mt-5 grid grid-cols-3 gap-1.5 sm:grid-cols-2 sm:gap-x-5 sm:gap-y-8 lg:grid-cols-3">
      {REGIONS.map((r) => {
        const prefs = PREFECTURES.filter((p) => p.region === r.key);
        const on = open === r.key;
        return (
          <section key={r.key} aria-label={`${r.label}エリア`} className="contents sm:block">
            <button
              type="button"
              onClick={() => setOpen(on ? null : r.key)}
              aria-expanded={on}
              className={`relative block w-full h-24 sm:h-36 overflow-hidden bg-slate-800 sm:pointer-events-none`}
            >
              <Image src={work ? r.workImage : r.image} alt="" fill sizes="(max-width: 639px) 33vw, (max-width: 1023px) 50vw, 330px" className={`object-cover ${work ? '' : 'object-[50%_28%]'}`} style={work ? { objectPosition: r.workPos } : undefined} />
              <span className={`absolute inset-0 bg-gradient-to-t ${work ? 'from-black/70 via-black/10' : 'from-black/80 via-black/25'} to-transparent`} />
              {on && <span className={`sm:hidden absolute inset-0 border-[3px] ${work ? 'border-emerald-500' : 'border-pink-500'}`} />}
              {prefs.some((p) => hrefOf(p)) && (
                <span className={`sm:hidden absolute top-1.5 left-1.5 px-1.5 py-0.5 text-[10px] font-bold leading-none bg-white ${work ? 'text-emerald-700' : 'text-pink-700'}`}>公開中</span>
              )}
              <span className="absolute inset-x-0 bottom-2 text-center text-white text-[13px] font-bold leading-tight sm:inset-x-auto sm:left-4 sm:bottom-3 sm:text-[21px]">
                {r.label}<span className="hidden sm:inline">エリア</span>
              </span>
            </button>
            <ul className={`${on ? 'grid' : 'hidden'} order-last col-span-3 mt-2 grid-cols-4 gap-1.5 sm:order-none sm:col-span-1 sm:mt-1.5 sm:grid`}>
              {prefs.map((p) => {
                const href = hrefOf(p);
                return (
                <li key={p.slug}>
                  {/* ★ 第2248便（カッキーさん）: 公開中の県（福岡）だけ白地で押せる。ほかの県は灰色で、押しても移動しない。 */}
                  {href ? (
                    <CardLink href={href} className={`flex items-center justify-center h-11 border bg-white text-[13px] font-bold whitespace-nowrap transition ${work ? 'border-emerald-400 text-emerald-700 hover:border-emerald-600 hover:bg-emerald-50' : 'border-pink-300 text-[#DB2777] hover:border-pink-500 hover:bg-pink-50'}`}>
                      {p.short}
                    </CardLink>
                  ) : (
                    <span className="flex items-center justify-center h-11 border border-slate-200 bg-slate-100 text-slate-500 text-[13px] whitespace-nowrap">
                      {p.short}
                    </span>
                  )}
                </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
