'use client';

import { useEffect, useState } from 'react';
import { CardLink } from '@/components/CardLink';
import { ResponsivePicture } from '@/app/components/ResponsivePicture';

// ★ 第2238便（2026-12-31・カッキーさん）: 全国版の見本のいちばん上の写真。広告枠にする予定なので、3枚のスライダーにした。
//   ★ いまは同じ写真の色違い3枚（public/hp-a）。広告が入ったら、page.tsx の HERO_SLIDES を差し替える（href を入れると押せる）。
//   ★ 4秒ごとに切り替え。前後のボタン・点を押すと、そこから数え直す。「動きを減らす」設定の端末では自動で切り替えない。
export type HeroSlide = { pc: string; sp: string; href?: string; label?: string };

const INTERVAL_MS = 4000;

export function ZenkokuHeroSlider({ slides }: { slides: HeroSlide[] }) {
  const [cur, setCur] = useState(0);
  const n = slides.length;

  useEffect(() => {
    if (n <= 1) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = window.setTimeout(() => setCur((c) => (c + 1) % n), INTERVAL_MS);
    return () => window.clearTimeout(t);
  }, [cur, n]);

  if (n === 0) return null;
  const go = (i: number) => setCur((i + n) % n);

  return (
    <section aria-label="ピックアップ" className="relative overflow-hidden bg-[#1a0409] h-[220px] sm:h-[420px]">
      {slides.map((s, i) => {
        const pic = (
          <ResponsivePicture
            fill
            sp={{ src: s.sp, width: 1080, height: 760 }}
            pc={{ src: s.pc, width: 2400, height: 960 }}
            alt={s.label ?? ''}
            sizes="100vw"
            priority={i === 0}
            className="object-cover"
          />
        );
        return (
          <div key={s.pc} aria-hidden={i !== cur} className={`absolute inset-0 transition-opacity duration-700 ${i === cur ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}>
            {s.href ? (
              <CardLink href={s.href} tabIndex={i === cur ? 0 : -1} className="absolute inset-0 block">{pic}</CardLink>
            ) : pic}
          </div>
        );
      })}

      {n > 1 && (
        <>
          <button type="button" onClick={() => go(cur - 1)} aria-label="前の画像" className="absolute left-2 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-full bg-black/40 hover:bg-black/60 text-white text-xl">‹</button>
          <button type="button" onClick={() => go(cur + 1)} aria-label="次の画像" className="absolute right-2 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-full bg-black/40 hover:bg-black/60 text-white text-xl">›</button>
          <div className="absolute bottom-1.5 left-1/2 -translate-x-1/2 flex">
            {slides.map((s, i) => (
              <button key={s.pc} type="button" onClick={() => go(i)} aria-label={`${i + 1}枚目を表示`} aria-current={i === cur} className="p-1.5">
                <span className={`block w-2.5 h-2.5 rounded-full ${i === cur ? 'bg-white' : 'bg-white/50'}`} />
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
