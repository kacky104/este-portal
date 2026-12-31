'use client';

import { useState } from 'react';
import Image from 'next/image';
import { CardLink } from '@/components/CardLink';
import { PREFECTURES, REGIONS, prefectureHref, type RegionKey } from '@/app/lib/prefectures';

// ★ 第2229便（2026-12-31・カッキーさん「6ブロックで始まるのがまとまってよい」）: エリア選び。
//   スマホ … 写真つきの6ブロック（3列×2段）だけを出し、押した地方の都道府県をその下に出す。
//   sm 以上 … 今までどおり、ブロックの下に都道府県をいつも出す（押しても変わらない）。
//   ★ マークアップは1つ（スマホは section を display: contents にして、ブロックと都道府県を同じ grid に並べる）。同じリンクを2回出さない。
const OPEN_CLASS = 'bg-gradient-to-r from-[#EA580C] to-[#DB2777] text-white font-bold';

export function RegionPicker() {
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
              <Image src={r.image} alt="" fill sizes="(max-width: 639px) 33vw, (max-width: 1023px) 50vw, 330px" className="object-cover object-[50%_28%]" />
              <span className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />
              {on && <span className="sm:hidden absolute inset-0 border-[3px] border-pink-500" />}
              {prefs.some((p) => p.href) && (
                <span className="sm:hidden absolute top-1.5 left-1.5 px-1.5 py-0.5 text-[10px] font-bold leading-none bg-white text-pink-700">公開中</span>
              )}
              <span className="absolute inset-x-0 bottom-2 text-center text-white text-[13px] font-bold leading-tight sm:inset-x-auto sm:left-4 sm:bottom-3 sm:text-[21px]">
                {r.label}<span className="hidden sm:inline">エリア</span>
              </span>
            </button>
            <ul className={`${on ? 'grid' : 'hidden'} order-last col-span-3 mt-2 grid-cols-4 gap-1.5 sm:order-none sm:col-span-1 sm:mt-1.5 sm:grid`}>
              {prefs.map((p) => (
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
        );
      })}
    </div>
  );
}
