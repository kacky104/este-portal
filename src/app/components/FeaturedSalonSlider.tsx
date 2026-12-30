'use client';

import { CardLink } from '@/components/CardLink';
import Image from 'next/image';
import { areaLabel } from '@/app/lib/areaLabel';
import { useState, useEffect, useRef, useCallback } from 'react';
import { SalonNameCaption } from './SalonNameCaption';
import { ImpressionMark } from './ImpressionMark';

export type FeaturedSalon = {
  salonId:          number;
  salonName:        string;
  area:             string;
  price:            string;
  rating:           number;
  therapistImages:  string[];
  imageUrl?:        string;
  mobileImageUrl?:  string;
};

const GRADS = [
  'from-pink-400 via-rose-500 to-fuchsia-600',
  'from-fuchsia-400 via-pink-500 to-rose-500',
  'from-rose-400 via-pink-400 to-fuchsia-500',
  'from-pink-500 via-fuchsia-400 to-rose-400',
  'from-fuchsia-500 via-rose-500 to-pink-400',
];

const AUTO_PLAY_MS = 4500;

export function FeaturedSalonSlider({ salons }: { salons: FeaturedSalon[] }) {
  // サーバーの初回HTMLは「渡された順（固定）」でレンダリングし、マウント後（useEffect）に
  // シャッフルして並べ替える（ハイドレーション不一致を避けつつ「開くたびに順番が変わる」を維持）。
  const [displaySalons, setDisplaySalons] = useState<FeaturedSalon[]>(salons);
  const [current, setCurrent] = useState(0);
  const [paused, setPaused]   = useState(false);
  const touchStartX = useRef<number>(0);

  useEffect(() => {
    const arr = [...salons];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    setDisplaySalons(arr);
    setCurrent(0);
  }, [salons]);

  const prev = useCallback(() => setCurrent(c => (c - 1 + displaySalons.length) % displaySalons.length), [displaySalons.length]);
  const next = useCallback(() => setCurrent(c => (c + 1) % displaySalons.length),                [displaySalons.length]);

  // Auto-play
  // deps に current を含める＝矢印・ドット・スワイプの手動操作でタイマーをリセットする
  // （含めないと操作直後に既存タイマーが発火して「2枚連続で進む」。TopBannerSlider と同方式）。
  useEffect(() => {
    if (paused || displaySalons.length <= 1) return;
    const id = setInterval(() => setCurrent(c => (c + 1) % displaySalons.length), AUTO_PLAY_MS);
    return () => clearInterval(id);
  }, [paused, displaySalons.length, current]);

  if (displaySalons.length === 0) return null;

  return (
    <div
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <div className="relative">
      {/* ── Slide track ─────────────────────────────────────── */}
      <div className="overflow-hidden shadow-lg">
        <div
          className="flex transition-transform duration-500 ease-in-out"
          style={{ transform: `translateX(-${current * 100}%)` }}
          onTouchStart={e => { touchStartX.current = e.touches[0].clientX; }}
          onTouchEnd={e => {
            const delta = e.changedTouches[0].clientX - touchStartX.current;
            if (Math.abs(delta) > 50) { if (delta < 0) next(); else prev(); }
          }}
        >
          {displaySalons.map((salon, i) => {
            const bgImage = salon.imageUrl ?? salon.therapistImages[0];
            const mobileBg    = salon.mobileImageUrl ?? null;
            const grad        = GRADS[i % GRADS.length];

            return (
              <div key={salon.salonId} className="w-full flex-shrink-0 relative h-52 sm:h-96">
                {/* バナー面のインプレッション計測。トラック外のスライドはクリップされているため、
                    実際にスライドが表示された時だけカウントされる（IntersectionObserver は祖先の
                    overflow-hidden を考慮する）。 */}
                <ImpressionMark salonId={salon.salonId} surface="banner" />
                {/* Background：スマホ用画像があれば sm 未満はそれ・sm 以上はPC用に出し分け（未設定はPC用をスマホでもトリミング表示）。 */}
                {bgImage ? (
                  mobileBg ? (
                    <>
                      <Image
                        src={mobileBg}
                        alt={salon.salonName}
                        fill
                        className="object-cover sm:hidden"
                        sizes="100vw"
                        priority={i === 0}
                      />
                      <Image
                        src={bgImage}
                        alt={salon.salonName}
                        fill
                        className="object-cover hidden sm:block"
                        sizes="(max-width: 1024px) 100vw, 992px"
                        priority={i === 0}
                      />
                    </>
                  ) : (
                    <Image
                      src={bgImage}
                      alt={salon.salonName}
                      fill
                      className="object-cover"
                      sizes="(max-width: 1024px) 100vw, 992px"
                      priority={i === 0}
                    />
                  )
                ) : (
                  <div className={`absolute inset-0 bg-gradient-to-br ${grad}`} />
                )}

                {/* Overlay */}
                <div className="absolute inset-0 bg-gradient-to-r from-black/10 via-transparent to-transparent" />
                <div className="absolute inset-0 bg-gradient-to-t from-black/30 via-transparent to-transparent" />

                {/* PICKUP badge */}
                <span className="absolute top-4 left-4 text-[11px] font-black text-white bg-pink-600 px-3 py-1 rounded-full shadow-lg tracking-wide">
                  ✦ PICKUP
                </span>

                {/* Area badge */}
                <span
                  className="absolute top-4 right-4 text-[11px] font-semibold backdrop-blur-sm px-3 py-1 rounded-full border"
                  style={{ color: '#ffffff', backgroundColor: 'rgba(249, 115, 22, 0.15)', borderColor: '#f97316' }}
                >
                  📍 {areaLabel(salon.area)}
                </span>

                {/* Bottom content */}
                <div className="absolute bottom-0 left-0 right-0 p-4 sm:p-5">
                  <div className="flex items-center justify-between">
                    {/* Therapist thumbnails */}
                    <div className="flex -space-x-2">
                      {salon.therapistImages.slice(0, 4).map((img, j) => (
                        <div key={j} className="relative w-8 h-8 rounded-full border-2 border-white/80 overflow-hidden shadow-sm">
                          <Image src={img} alt={salon.salonName} width={32} height={32} className="absolute inset-0 w-full h-full object-cover" />
                        </div>
                      ))}
                      {salon.therapistImages.length === 0 && (
                        <div className="w-8 h-8 rounded-full border-2 border-white/40 bg-white/10 flex items-center justify-center">
                          <span className="text-white/50 text-xs">♡</span>
                        </div>
                      )}
                    </div>

                    <CardLink
                      href={`/salon/${salon.salonId}`}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white text-pink-600 text-xs font-black hover:bg-pink-50 transition-colors shadow-md"
                      onClick={e => e.stopPropagation()}
                    >
                      詳細を見る
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path d="M5 12h14M12 5l7 7-7 7" />
                      </svg>
                    </CardLink>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Arrow buttons ──────────────────────────────────── */}
      {displaySalons.length > 1 && (
        <>
          <button
            onClick={prev}
            className="absolute left-3 top-[calc(50%-16px)] -translate-y-1/2 z-10 w-9 h-9 rounded-full bg-black/30 backdrop-blur-sm text-white flex items-center justify-center hover:bg-black/50 transition-colors border border-white/20 shadow"
            aria-label="前へ"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M15 18l-6-6 6-6" />
            </svg>
          </button>
          <button
            onClick={next}
            className="absolute right-3 top-[calc(50%-16px)] -translate-y-1/2 z-10 w-9 h-9 rounded-full bg-black/30 backdrop-blur-sm text-white flex items-center justify-center hover:bg-black/50 transition-colors border border-white/20 shadow"
            aria-label="次へ"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M9 18l6-6-6-6" />
            </svg>
          </button>
        </>
      )}
      </div>

      {/* ── 店名（バナー下・現在のスライド／中央・濃グレー太字・店舗ページへリンク） ── */}
      {displaySalons[current] && (
        <SalonNameCaption salonId={displaySalons[current].salonId} name={displaySalons[current].salonName} />
      )}

      {/* ── Dot indicators ─────────────────────────────────── */}
      {/* ★ 第1582便（カッキーさん）: 店名とドットの間を半分に（店名の下端→ドット 27px → 13px。mt-3 → -mt-0.5。
           ボタンは当たり判定 24px で見える点は 8px のため、上下に 8px ずつ余白がある分を差し引いた値） */}
      {displaySalons.length > 1 && (
        <div className="flex justify-center items-center gap-0 -mt-0.5">
          {displaySalons.map((_, i) => (
            <button
              key={i}
              onClick={() => setCurrent(i)}
              // ★ 第1528便: タップの当たり判定を 24×24 に（PageSpeed ユーザー補助「タップターゲット」。見える点は中の span のまま 8px）
              className="group flex items-center justify-center w-6 h-6"
              aria-label={`スライド${i + 1}へ`}
            >
              <span
                className={`block transition-all duration-300 rounded-full ${
                  i === current
                    ? 'w-6 h-2 bg-pink-500'
                    : 'w-2 h-2 bg-slate-300 group-hover:bg-pink-300'
                }`}
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
