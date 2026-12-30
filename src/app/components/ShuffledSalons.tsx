'use client';

import { useState, useEffect, useRef, Fragment } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { CardLink } from '@/components/CardLink';
import { useRouter } from 'next/navigation';
import { fitFontBatched } from '@/lib/fitFont';
import { checkDutyStatus } from '@/lib/dutyStatus';
import { isNewFaceActive } from '@/lib/newFace';
import { isImasuguLiveCamel } from '@/lib/imasugu';
import { NewBadge } from '@/components/NewBadge';
import { SalonNameRow } from './SalonNameRow';
import { SaveButton } from './SaveButton';
import { useSalonTherapists, type TherapistThumb } from './useSalonTherapists';
import { ImpressionMark } from './ImpressionMark';
import { areaLabel } from '../lib/areaLabel';
import { areaHref, DISPATCH_AREA, normalizeAreaKey } from '../lib/areas';
import { type Salon } from '@/app/lib/salons';
import { PointShopRibbon } from '@/app/components/PointShopRibbon';
import { SalonCardTabs } from './SalonCardTabs';
import { SalonCardCta } from './SalonCardCta';
import { type SalonCardTabCount, type SalonCardTabCounts } from '@/lib/salonCardTabs';

export type { Salon };

const GRADIENTS = [
  'from-pink-300 to-rose-400',
  'from-fuchsia-300 to-pink-400',
  'from-rose-300 to-pink-500',
  'from-pink-400 to-fuchsia-400',
];

function StarRating({ rating }: { rating: number }) {
  const full = Math.floor(rating);
  return (
    <span className="flex items-center gap-px">
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className={i < full ? 'text-pink-500' : 'text-slate-300'} style={{ fontSize: '14px', lineHeight: 1 }}>
          ★
        </span>
      ))}
    </span>
  );
}

// 口コミ評価の表示（カード共通）。0件は「口コミなし」、1件以上は ★＋数値（小数1位）＋件数。
// 各表示箇所の flex コンテナ内に並べる前提で、要素を Fragment で返す。
function RatingDisplay({ rating, reviewCount }: { rating: number; reviewCount: number }) {
  if (reviewCount === 0) {
    return <span className="text-slate-400 text-xs">口コミなし</span>;
  }
  return (
    <>
      <StarRating rating={rating} />
      <span className="text-pink-600 font-bold text-sm">{rating.toFixed(1)}</span>
      <span className="text-slate-400 text-xs">({reviewCount}件)</span>
    </>
  );
}

// ── Therapist mini card (matches TherapistScroller Card design) ──

// ★ 第2130便（2026-12-17・カッキーさん）: スマホは画面に【4.2枚】見える大きさ（幅は枠の幅から計算・写真の比率は今までと同じ）。
//   ・12px ＝ 見えている5枚のすき間（3px×4）。タブレットで大きくなりすぎないよう 116px（前の大きさ）で止める。PC（lg）は今までどおり 92px。
//   ・2段（grid）は列の幅で決めるので、カードは列いっぱい（w-full）。★ 4.2 を変えるときは下の3つ（1段・2段・空枠の高さ）をそろえる。
const LARGE_CARD_SIZE = 'aspect-[116/169] w-[min(116px,calc((100%-12px)/4.2))] group-data-[rows=two]/thumbs:w-full lg:aspect-auto lg:w-[92px] lg:h-[134px] lg:group-data-[rows=two]/thumbs:w-[92px]';
const LARGE_TWO_ROW_COLS = 'auto-cols-[min(116px,calc((100%-12px)/4.2))] lg:auto-cols-max';

function TherapistMiniCard({ therapist, index, showAge = false, compact = false, large = false }: { therapist: TherapistThumb; index: number; showAge?: boolean; compact?: boolean; large?: boolean }) {
  const grad = GRADIENTS[index % GRADIENTS.length];
  const dutyStatus = !therapist.onDuty
    ? 'off'
    : !therapist.workHours
      ? 'onDuty'
      : checkDutyStatus(therapist.workHours).status;
  const availableNow = isImasuguLiveCamel(therapist);

  return (
    <CardLink
      href={`/therapist/${therapist.id}`}
      className={`relative flex-shrink-0 ${large ? LARGE_CARD_SIZE : compact ? 'w-[92px] h-[134px]' : 'w-[105px] h-[153px]'} overflow-hidden shadow-md hover:-translate-y-1 hover:shadow-xl transition-all duration-300`}
      onClick={e => e.stopPropagation()}
    >
      {/* background */}
      {therapist.imageUrl ? (
        <Image src={therapist.imageUrl} alt={therapist.name} width={120} height={175} className="absolute inset-0 w-full h-full object-cover" />
      ) : (
        <div className={`absolute inset-0 bg-gradient-to-br ${grad} flex items-center justify-center`}>
          <span className="text-white/30 font-bold text-3xl">{therapist.name.charAt(0)}</span>
        </div>
      )}

      {/* bottom gradient overlay */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/40 via-black/10 to-transparent" />

      {/* 右上バッジ：今すぐの子は出勤状況バッジを出さず、今すぐを点滅表示。それ以外は出勤状況バッジ。 */}
      {availableNow ? (
        <span className="absolute top-1.5 right-1.5 animate-pulse" style={{ background: 'linear-gradient(to right, #ec4899, #f97316)', color: 'white', fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '20px' }}>
          今すぐ
        </span>
      ) : (
        <>
          {dutyStatus === 'off' && (
            <span className="absolute top-1.5 right-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-white/90 text-slate-400 border border-slate-200">
              お休み
            </span>
          )}
          {dutyStatus === 'onDuty' && (
            <span className="absolute top-1.5 right-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-white text-emerald-500 border border-emerald-100 animate-pulse">
              出勤中
            </span>
          )}
          {dutyStatus === 'before' && (
            <span className="absolute top-1.5 right-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-white/90 text-blue-500 border border-blue-100">
              出勤予定
            </span>
          )}
          {dutyStatus === 'after' && (
            <span className="absolute top-1.5 right-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-white/90 text-slate-400 border border-slate-200">
              受付終了
            </span>
          )}
        </>
      )}

      {/* text overlay */}
      <div className={`absolute bottom-0 left-0 right-0 text-white ${large ? 'px-1 py-2 lg:px-2' : 'p-2'}`}>
        {showAge && isNewFaceActive(therapist.isNewFace, therapist.newFaceSince) && (
          <div className="mb-0.5"><NewBadge /></div>
        )}
        {/* ★ 第2131便（カッキーさん）: 名前が長く出るように、年齢は半角カッコ・すき間は 1px（第2132便。2px にすると 390px 幅で名前が5→4文字に減る）（!showAge のときは NEW との間に 4px） */}
        <div className={`flex items-center min-w-0 ${showAge ? 'gap-px' : 'gap-1'}`}>
          <p className="font-bold text-[11px] leading-tight drop-shadow line-clamp-1 min-w-0">{therapist.name}</p>
          {showAge && therapist.age && (
            <span className="font-bold text-[11px] leading-tight drop-shadow flex-shrink-0">({therapist.age})</span>
          )}
          {!showAge && isNewFaceActive(therapist.isNewFace, therapist.newFaceSince) && <NewBadge />}
        </div>
        {therapist.workHours && (dutyStatus === 'onDuty' || dutyStatus === 'before') && (
          <p className={`text-pink-200 font-medium mt-0.5 text-center ${compact ? 'text-[11px] whitespace-nowrap' : 'text-[13px]'}`}>{therapist.workHours}</p>
        )}
      </div>
    </CardLink>
  );
}

// ── Therapist mini cards row (hover auto-scroll / touch swipe) ──

// ★ 第2129便（2026-12-17・カッキーさん）: Aプランの店はセラピストの横スクロールを【2段】にする（Bプランは今までの1段）。
//   ・縦に詰めて並べる（1人目=左上・2人目=左下・3人目=次の列の上）＝今すぐ・出勤中の方が左に集まる。
//   ・2段は最大19人＋「一覧を見る」＝ちょうど10列。1段は今までどおり最大10人＋「一覧を見る」。
//   ・4人に満たない店は2段にしない（1〜2列だけになって右ががらんと空くため）。
const TWO_ROW_MIN = 4;
const TWO_ROW_MAX = 19;

// ★ moreImageUrl（第218便）: 末尾「一覧を見る」タイルの画像。★ /admin「セラピスト共通画像設定」で運営が置く（出勤中・新人の横スクロールと同じ1枚）。
function TherapistMiniCardsRow({ therapists, salonId, showAge = false, compact = false, large = false, moreImageUrl = null, twoRows = false }: { twoRows?: boolean; therapists: TherapistThumb[]; salonId: number; showAge?: boolean; compact?: boolean; large?: boolean; moreImageUrl?: string | null }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const rafRef    = useRef<number | null>(null);

  const startScroll = () => {
    const step = () => {
      const el = scrollRef.current;
      if (!el) return;
      if (el.scrollLeft + el.clientWidth >= el.scrollWidth - 1) return;
      el.scrollLeft += 1.2;
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
  };

  const stopScroll = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  const displayed = therapists.slice(0, twoRows ? TWO_ROW_MAX : 10);

  return (
    <div
      ref={scrollRef}
      className={`${twoRows ? `grid grid-rows-2 grid-flow-col justify-start ${large ? LARGE_TWO_ROW_COLS : 'auto-cols-max'}` : 'flex'} group/thumbs gap-[3px] overflow-x-auto pb-1`}
      data-rows={twoRows ? 'two' : 'one'}
      style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' } as React.CSSProperties}
      onMouseEnter={startScroll}
      onMouseLeave={stopScroll}
      onClick={e => e.stopPropagation()}
    >
      {displayed.map((t, i) => (
        <TherapistMiniCard key={t.id} therapist={t} index={i} showAge={showAge} compact={compact} large={large} />
      ))}

      {/* View-all button */}
      <CardLink
        href={`/salon/${salonId}`}
        className={`relative flex-shrink-0 ${large ? LARGE_CARD_SIZE : compact ? 'w-[92px] h-[134px]' : 'w-[105px] h-[153px]'} rounded-none overflow-hidden ${moreImageUrl ? 'bg-slate-100' : 'border border-pink-200 bg-gradient-to-b from-pink-50 to-fuchsia-100 hover:from-pink-100 hover:to-fuchsia-200'} flex flex-col items-center justify-center gap-2 transition-colors shadow-sm`}
        onClick={e => e.stopPropagation()}
      >
        {moreImageUrl ? (
          // ★ 画像は文字入りで作る前提。★ こちらからは何も重ねない（第218便）。
          // ★ 第1522便: 素の <img> → next/image（原寸 1000×1448 を 116×169・2x に縮める。PageSpeed 指摘）
          <Image src={moreImageUrl} alt="一覧を見る" width={116} height={169} className="absolute inset-0 w-full h-full object-cover" />
        ) : (
          <>
            <div className="w-10 h-10 rounded-full bg-white/70 flex items-center justify-center shadow-sm">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-pink-500">
                <rect x="3" y="3" width="7" height="7" rx="1" />
                <rect x="14" y="3" width="7" height="7" rx="1" />
                <rect x="3" y="14" width="7" height="7" rx="1" />
                <rect x="14" y="14" width="7" height="7" rx="1" />
              </svg>
            </div>
            <p className="text-[11px] font-bold text-pink-600 text-center leading-snug">
              一覧を<br />見る
            </p>
          </>
        )}
      </CardLink>
    </div>
  );
}

// ★ 第1534便: 画面の上下 600px 以内に入ってから中身を描く（一度描いたらそのまま）。それまでは同じ高さの空枠。
//   サムネ列はクライアント取得なので、初期 HTML・SEO には元から載っていない（描くタイミングが変わるだけ）。
function NearViewport({ className, placeholderClassName, children }: { className: string; placeholderClassName: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // サムネ列はデータ取得後（クライアント）にだけ出るので、ここは SSR／hydration を通らない＝初期値をブラウザで決めてよい。
  // IntersectionObserver が無い古いブラウザは最初から描く。
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (near) return;
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setNear(true);
        io.disconnect();
      }
    }, { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  return (
    <div ref={ref} className={className}>
      {near ? children : <div aria-hidden className={placeholderClassName} />}
    </div>
  );
}

// ── 店名の1行自動縮小（デスクトップ wideLayout 用） ──
// 店名行が2行になりそうなとき、利用可能幅に収まるまでフォントを段階的に下げて1行を保つ。
// flex 行の中で min-w-0 により自分の幅が縮むので、その幅に対して文字幅を測って縮小する。
function WideAutoFitName({ name, salonId }: { name: string; salonId: number }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const MAX = 18; // 既定（text-lg 相当。zoom で表示はさらに拡大される）
  const MIN = 11;
  const [size, setSize] = useState(MAX);

  useEffect(() => {
    const fit = () => {
      const c = containerRef.current;
      const t = textRef.current;
      if (!c || !t) return;
      let s = MAX;
      t.style.fontSize = `${s}px`;
      while (t.scrollWidth > c.clientWidth && s > MIN) {
        s -= 0.5;
        t.style.fontSize = `${s}px`;
      }
      setSize(s);
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [name]);

  return (
    <div ref={containerRef} className="min-w-0 overflow-hidden">
      {/* 店名リンク（SSRで <a href> を出す）。カード onClick との二重遷移は stopPropagation で防ぐ。 */}
      <CardLink href={`/salon/${salonId}`} className="inline-block max-w-full" onClick={(e) => e.stopPropagation()}>
        <span
          ref={textRef}
          className="inline-block max-w-full whitespace-nowrap font-bold text-slate-900 group-hover:text-pink-700 transition-colors leading-snug"
          style={{ fontSize: `${size}px`, overflow: 'hidden', textOverflow: 'ellipsis' }}
        >
          {name}
        </span>
      </CardLink>
    </div>
  );
}

// ── AutoFitAreaBadges ─────────────────────────────────
// 地域バッジ（最大2個）＋「出張のみ」バッジを、バッジ行の残り幅（flex-1 min-w-0）に
// 1行で収まるようフォント実測縮小（12px→最小9px）する。最小でも収まらない場合は
// 縮小をやめて元サイズ・折り返し（従来表示）にフォールバックする。
// 計測は fit() 内で fallback 解除 → requestAnimationFrame でリフロー後に行う
//（fallback 中はコンテナ幅が「残り幅」でなくなるため、必ず通常状態で測る）。
const BADGE_MAX = 12; // 従来の text-xs
const BADGE_MIN = 9;

function AutoFitAreaBadges({ labels, dispatchOnly }: { labels: string[]; dispatchOnly: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(BADGE_MAX);
  const [wrapFallback, setWrapFallback] = useState(false);
  // リサイズのたびに測り直すためのカウンタ（effect の依存に入れる）
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const onResize = () => { setWrapFallback(false); setTick(t => t + 1); };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // ★ 第1524便: 計測は lib/fitFont（ページ全体で読む→書くをまとめる・比例で 1 発）。
  //   fallback 中はコンテナ幅が「残り幅」でなくなるため、必ず通常状態（nowrap・flex-1）に戻してから測る。
  //   戻す＝state を変えて再描画 → この effect が wrapFallback=false でもう一度走る、という順で測る。
  useEffect(() => {
    if (wrapFallback) return;
    const c = containerRef.current;
    const t = innerRef.current;
    if (!c || !t) return;
    const cancel = fitFontBatched({
      container: c,
      text: t,
      max: BADGE_MAX,
      min: BADGE_MIN,
      step: 0.5,
      start: size,
      onDone: (s, overflowAtMin) => {
        if (overflowAtMin) {
          // 最小でも収まらない → 元サイズで折り返し（従来表示）に戻す。
          setWrapFallback(true);
          setSize(BADGE_MAX);
        } else {
          setSize(s);
        }
      },
    });
    return cancel;
    // labels は配列だが中身は salon 由来で不変。join した文字列を依存に使う。size は計測の開始値なので依存に入れない。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [labels.join('|'), dispatchOnly, wrapFallback, tick]);

  if (labels.length === 0 && !dispatchOnly) return null;

  return (
    <div ref={containerRef} className={wrapFallback ? 'w-full min-w-0' : 'min-w-0 flex-1 overflow-hidden'}>
      <div
        ref={innerRef}
        className={`flex items-center gap-2 ${wrapFallback ? 'flex-wrap' : 'whitespace-nowrap'}`}
        style={{ fontSize: `${size}px` }}
      >
        {labels.map((label) => (
          <span key={label} className="flex-shrink-0 font-semibold px-2.5 py-0.5 rounded-full bg-pink-50 text-pink-700 border border-pink-200">
            {label}
          </span>
        ))}
        {dispatchOnly && (
          <span className="flex-shrink-0 font-semibold px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-700 border border-blue-300">
            出張のみ
          </span>
        )}
      </div>
    </div>
  );
}

// ── Salon card ────────────────────────────────────────────────

export function SalonCard({ salon, therapists, showAge = false, areaNextToDuty = false, ratingAtBottom = false, compactTherapists = false, showSaveButton = false, wideDesktop = false, nameBanner = false, bleedTherapists = false, largeThumbs = false, moreImageUrl = null, tabCounts, planRows = false }: { /** ★ 第2129便: true の画面（TOP・地域ページ）だけ、Aプランの店のセラピストを2段にする */ planRows?: boolean; salon: Salon; therapists: TherapistThumb[]; showAge?: boolean; areaNextToDuty?: boolean; ratingAtBottom?: boolean; compactTherapists?: boolean; showSaveButton?: boolean; wideDesktop?: boolean; nameBanner?: boolean; bleedTherapists?: boolean; largeThumbs?: boolean; moreImageUrl?: string | null; tabCounts?: SalonCardTabCount }) {
  const router = useRouter();
  const onDutyCount = therapists.filter(t => t.onDuty).length;

  // 共通の小要素（モバイル/デスクトップ両レイアウトで使い回し）
  const hoursEl = (
    <span className="inline-flex items-center gap-1 text-xs text-slate-500 min-w-0">
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-slate-400 flex-shrink-0">
        <circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" />
      </svg>
      <span className="truncate">{salon.hours}</span>
    </span>
  );
  const dutyBadge = (
    <span className="inline-flex items-center gap-1 flex-shrink-0" style={{ background: '#fef3c7', color: '#92400e', borderRadius: '20px', padding: '3px 10px', fontSize: '12px' }}>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ color: '#92400e', flexShrink: 0 }}>
        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
      出勤 <span style={{ color: '#be185d', fontSize: '15px', fontWeight: 700 }}>{onDutyCount}</span>名
    </span>
  );
  // 出張バッジ：only（出張のみ）のときだけ出す（青）。available/none では出さない。
  const dispatchBadge = salon.dispatchType === 'only' ? (
    <span className="flex-shrink-0 text-xs font-semibold px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-700 border border-blue-300">
      出張のみ
    </span>
  ) : null;
  // 地域バッジ（ピンク）＋出張バッジをまとめて1要素に（areaBadge を出す全箇所で揃う）。
  // エリアが「出張」のサロンは拠点地域が無いので地域バッジは出さない。
  const areaBadge = (
    <>
      {salon.area !== DISPATCH_AREA && (
        <span className="flex-shrink-0 text-xs font-semibold px-2.5 py-0.5 rounded-full bg-pink-50 text-pink-700 border border-pink-200">
          {areaLabel(salon.area)}
        </span>
      )}
      {/* 第2エリア（任意）。設定時のみ2個目の地域バッジを出す。第1と同値・出張は念のため除外。 */}
      {salon.area2 && salon.area2 !== salon.area && salon.area2 !== DISPATCH_AREA && (
        <span className="flex-shrink-0 text-xs font-semibold px-2.5 py-0.5 rounded-full bg-pink-50 text-pink-700 border border-pink-200">
          {areaLabel(salon.area2)}
        </span>
      )}
      {dispatchBadge}
    </>
  );
  // AutoFitAreaBadges 用のラベル配列（既存 areaBadge と同じ出し分けロジック）。
  const areaBadgeLabels = [
    ...(salon.area !== DISPATCH_AREA ? [areaLabel(salon.area)] : []),
    ...(salon.area2 && salon.area2 !== salon.area && salon.area2 !== DISPATCH_AREA ? [areaLabel(salon.area2)] : []),
  ];
  const ratingEl = (
    <div className="flex items-center gap-1.5">
      <RatingDisplay rating={salon.rating} reviewCount={salon.reviewCount} />
    </div>
  );
  // キャッチフレーズ（TOP/地域の店舗カード：出勤数・地域バッジの上）。セラピストPUキャプションと同配色・サイズ。
  // ★ 第1752便（2026-11-06・カッキーさん）: スマホで最後の文字が「…」で消えるので、左の余白を外して始まりを左に寄せる（px-1 → pr-1）。
  //   右の余白は残す（「…」がカードの縁に当たらないように）。PC は今までどおり。
  const catchEl = salon.catchphrase ? (
    <p className="pr-1 sm:px-1 -mt-[3px] sm:mt-[2px] mb-1.5 text-left whitespace-nowrap overflow-hidden text-ellipsis font-bold text-slate-600 leading-tight text-[12.5px]">
      {salon.catchphrase}
    </p>
  ) : null;
  const priceEl = <p className="text-pink-600 font-bold text-sm whitespace-nowrap flex-shrink-0">{salon.price}</p>;
  // 「詳しく見る」もクローラが辿れる実リンクにする（見た目は従来の span と同一）。
  // カード全体の onClick（router.push）とは stopPropagation で二重遷移を防ぐ。
  const detailBtn = (
    <CardLink
      href={`/salon/${salon.id}`}
      onClick={(e) => e.stopPropagation()}
      className="flex-shrink-0 px-4 py-2 rounded-xl bg-pink-600 text-white font-bold text-xs group-hover:bg-pink-500 transition-colors shadow-sm shadow-pink-500/20"
      aria-label={`${salon.name}の詳細を見る`}
    >
      詳しく見る →
    </CardLink>
  );
  // bleedTherapists: セラピスト帯のみカード内側の左右パディング(px-5=20px)を負マージンで相殺し、
  // カード端寄りに広げる。-mx-3(12px相殺)＝両端に約8pxの余白を残す。スマホ(stackedLayout)だけ効かせ、
  // PC(wideLayout)は lg:mx-0 で従来の余白を維持。
  // ★ 第1534便: サムネ列は「画面に近づいてから」描く（NearViewport）。トップでは店舗カードが全部ファーストビューの下にあり、
  //   取得が終わった瞬間に全カードぶん（約1,600要素・画像176枚）を1回で描いていた＝PageSpeed の TBT が 0.1〜2.7秒と大きく揺れる元。
  //   描くまでは同じ高さの空枠を置くので、描いたときに下が動かない。データ（therapists）・件数・タブは今までどおり。
  const twoRows = planRows && salon.planTier === 'A' && therapists.length >= TWO_ROW_MIN;
  const therapistThumbs = therapists.length > 0 ? (
    <NearViewport
      className={`${compactTherapists ? 'mb-2' : 'mb-4'}${bleedTherapists ? ' -mx-3 lg:mx-0' : ''}`}
      placeholderClassName={twoRows
        ? (largeThumbs ? 'pb-[min(345px,69.4%)] lg:pb-0 lg:h-[275px]' : compactTherapists ? 'h-[275px]' : 'h-[313px]')
        : largeThumbs ? 'pb-[min(173px,34.7%)] lg:pb-0 lg:h-[138px]' : compactTherapists ? 'h-[138px]' : 'h-[157px]'}
    >
      <TherapistMiniCardsRow therapists={therapists} salonId={salon.id} showAge={showAge} compact={compactTherapists} large={largeThumbs} moreImageUrl={moreImageUrl} twoRows={twoRows} />
    </NearViewport>
  ) : null;

  // ★ 第1126便: タブ（写メ日記・口コミ・新人・クーポン）。tabCounts を渡した画面（TOP）だけ出す。
  //   スマホ／PC の2つのレイアウトにそれぞれ置く（片方は非表示。読むのは押したときだけなので二重には読まない）。
  const cardTabs = tabCounts ? (
    <SalonCardTabs
      salonId={salon.id}
      reviewCount={salon.reviewCount}
      // ★ 第1133便: お店の総合評価は口コミのタブの中（3行目の左）に出す
      ratingNode={<RatingDisplay rating={salon.rating} reviewCount={salon.reviewCount} />}
      counts={tabCounts}
      therapists={therapists}
      // ★ 2026-10-19: 最後のタブ「お店紹介」（店舗詳細の「店舗について」の頭120字・HTML に入れておく）
      description={salon.description}
    />
  ) : null;

  // ── 従来（モバイル/タブレット）の縦積みレイアウト ──
  const stackedLayout = (
    <div className={`flex flex-col flex-1${wideDesktop ? ' lg:hidden' : ''}`}>
      {/* 1. サロン名（＋トップページのみ保存ボタン）。1行自動縮小。
          バナー時（nameBanner）はカード上端の全幅帯で店名を描画するため、ここでは出さない。 */}
      {nameBanner ? null : showSaveButton ? (
        <SalonNameRow salonId={salon.id} salonName={salon.name} showSaveButton />
      ) : (
        <h3 className="font-bold text-lg text-slate-900 group-hover:text-pink-700 transition-colors leading-snug mb-3">
          {/* 店名リンク（SSRで <a href> を出す。カード onClick との二重遷移は stopPropagation で防ぐ） */}
          <CardLink href={`/salon/${salon.id}`} onClick={(e) => e.stopPropagation()}>
            {salon.name}
          </CardLink>
        </h3>
      )}

      {catchEl}

      {/* 2. 評価・エリア・タグなどの情報。
          compactTherapists（トップ/保存）はバッジ行（出勤数・地域）の上下余白を半分に
          （上: 店名 mb-3=12px を -mt-1.5 で 6px に、下: バッジ行 mb-1=4px ＋ ブロック mb-0.5=2px の計6px）。 */}
      <div className={compactTherapists ? 'mb-0.5 -mt-1.5' : 'mb-2'}>
        {/* Hours + 出勤中バッジ（営業時間は ratingAtBottom=トップ/保存では下の料金横に移動するためここでは非表示） */}
        <div className={`flex items-center gap-2 text-xs flex-wrap ${compactTherapists ? 'mb-1' : 'mb-2'}`}>
          {!ratingAtBottom && (
            <div className="flex items-center gap-1.5">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-slate-400 flex-shrink-0">
                <circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" />
              </svg>
              <span className="text-slate-500">{salon.hours}</span>
            </div>
          )}
          {dutyBadge}
          {areaNextToDuty && <AutoFitAreaBadges labels={areaBadgeLabels} dispatchOnly={salon.dispatchType === 'only'} />}
        </div>

        {/* Stars + count + area */}
        {!ratingAtBottom && (
          <div className="flex items-center gap-2 mb-2">
            <RatingDisplay rating={salon.rating} reviewCount={salon.reviewCount} />
            {!areaNextToDuty && <AutoFitAreaBadges labels={areaBadgeLabels} dispatchOnly={salon.dispatchType === 'only'} />}
          </div>
        )}
      </div>

      {/* 3. セラピスト写真の横スクロール */}
      {therapistThumbs}

      {/* Rating (top page) or Price + CTA。★ 第1139便: 下にタブが来るときは、タブの線との間を少しあける（pb） */}
      <div className={`flex items-center justify-between ${compactTherapists ? 'pt-[5px]' : 'pt-3.5'}${cardTabs ? ' pb-[6px]' : ''} border-t border-slate-200 mt-auto`}>
        {ratingAtBottom ? (
          <div className="min-w-0">
            {/* ★ 第1133便（カッキーさん）: タブがある画面（TOP）では、ここの ★・「口コミなし」は出さない（口コミのタブの中に出す） */}
            {!cardTabs && (
              <div className="flex items-center gap-2 mb-0.5">
                <RatingDisplay rating={salon.rating} reviewCount={salon.reviewCount} />
              </div>
            )}
            {/* 料金の右隣に営業時間（1行固定：料金はフル表示、営業時間が縮む/省略） */}
            <div className="flex items-center gap-2 min-w-0 flex-nowrap">
              <p className="text-pink-600 font-bold text-sm whitespace-nowrap flex-shrink-0">{salon.price}</p>
              {hoursEl}
            </div>
          </div>
        ) : (
          <div>
            <p className="text-[11px] text-slate-400 mb-0.5">料金目安</p>
            <p className="text-pink-600 font-bold text-sm whitespace-nowrap">{salon.price}</p>
          </div>
        )}
        {detailBtn}
      </div>

      {/* 4. タブ（第1126便・TOP と、第1159便から地域ページ）。★ 第1139便（カッキーさん）: 料金の行と入れ替えて、カードのいちばん下に置く（開くと下へ伸びる）
          ★ 第1536便: タブはスマホ・PC 共通でカードの最下段なので、2つのレイアウトの外（下の本体 div の最後）で1回だけ描く。 */}
    </div>
  );

  // ── デスクトップ1列・幅広レイアウト（lg のみ。トップページ wideDesktop 時） ──
  const wideLayout = wideDesktop && (
    <div className="hidden lg:flex lg:flex-col flex-1">
      {catchEl}
      {/* 1段目: 店名（長い場合はフォント自動縮小で1行維持）→ 営業時間 → 地域 →（右端）保存ボタン */}
      <div className="flex items-center gap-2.5 mb-2.5">
        {/* バナー時（nameBanner）は店名・保存ボタンをカード上端の全幅帯へ移すため、ここでは出さない。 */}
        {!nameBanner && <WideAutoFitName name={salon.name} salonId={salon.id} />}
        {hoursEl}
        {areaBadge}
        {!nameBanner && showSaveButton && (
          <span className="ml-auto flex-shrink-0">
            <SaveButton kind="salon" item={{ id: salon.id, name: salon.name }} variant="paw" />
          </span>
        )}
      </div>

      {/* 2段目: ☆評価 → 料金 → 出勤数 →（右端）詳しく見る。上に細い区切り線。
          1行固定（折り返さない）：料金・出勤はフル表示、評価側が min-w-0 で縮む。 */}
      <div className="flex items-center gap-3 min-w-0 flex-nowrap pt-2.5 mb-3 border-t border-slate-200/70">
        {/* ★ 第1133便: タブがある画面（TOP）では ★ を出さない（口コミのタブの中に出す） */}
        {!cardTabs && <div className="min-w-0 flex items-center gap-1.5 overflow-hidden">{ratingEl}</div>}
        {priceEl}
        {dutyBadge}
        <span className="ml-auto flex-shrink-0">{detailBtn}</span>
      </div>

      {/* 3段目: セラピストサムネ列 */}
      {therapistThumbs}

      {/* 4段目: タブ（第1126便・TOP と、第1159便から地域ページ）→ ★ 第1536便: 下の本体 div で1回だけ描く */}
    </div>
  );

  return (
    <div
      // ★ 第1536便: [content-visibility:auto]＝画面から遠いカードはスタイル計算・レイアウト・描画を後回しにする（HTML・SEO は同じ）。
      //   トップの LCP の内訳「要素のレンダリング遅延」は、ファーストビューの下の大きな DOM の計算待ち。高さの仮置きは auto 420px（一度描いたら実寸を覚える）。
      className={`group [content-visibility:auto] [contain-intrinsic-size:auto_420px] border border-slate-200 bg-white shadow-sm hover:border-pink-300 hover:-translate-y-1 hover:shadow-lg hover:shadow-pink-500/10 transition-all duration-300 flex flex-col cursor-pointer overflow-hidden${
        // デスクトップ(lg)はセラピストカード5枚ぶん（5×92+4×3=472）＋左右パディング40 = 512px。
        // salon-card-zoom で lg のみ比率そのまま拡大（512px×1.413≒723px）。左寄せのため右側に余白。モバイル/タブレットは無効。
        wideDesktop ? ' lg:w-[512px] lg:max-w-full salon-card-zoom' : ''
      }`}
      onClick={() => router.push(`/salon/${salon.id}`)}
    >
      {/* 店舗カードのインプレッション計測（カードが50%見えた時点で1回・セッション内1回） */}
      <ImpressionMark salonId={salon.id} surface="card" />

      {/* Pink shimmer top line */}
      <div className="h-px bg-gradient-to-r from-transparent via-pink-400/60 to-transparent" />

      {/* トップページのみ：店名の全幅バナー帯（淡ピンクグラデ＋濃ピンク文字）。保存ボタンも帯内に置く。
          店名はモバイル/デスクトップ共通のため、ここでカードレベルに1回だけ描画する。 */}
      {nameBanner && (
        // 帯の余白のみ圧縮: py-1(4px)→py-0.5(2px)。肉球（33px）は維持＝帯は約37px。
        <div
          className="px-5 py-0.5"
          style={{
            background: 'linear-gradient(to right, #fdf2f8, #fce7f3)',
            borderBottom: '1px solid #fbcfe8',
          }}
        >
          <SalonNameRow salonId={salon.id} salonName={salon.name} showSaveButton={showSaveButton} nameBanner />
        </div>
      )}

      {/* ★ 第1456便: フクエスポイント加盟店のリボン（店名の帯の下・白い枠のいちばん上・左端から出る） */}
      {salon.pointsMember && <PointShopRibbon />}

      {/* トップページ（compactTherapists）はカード下の余白を約1/3（pb 20px→7px）に。
          nameBanner 時は店名が上端のバナー帯へ移っているため、本体の上パディングを pt-5(20px)→pt-2.5(10px) に
          詰めて、バッジ行の上の空白を下の空白（PC: mb-2.5=10px／SP: -mt-1.5補正後 約4px）と揃える。 */}
      <div className={`${compactTherapists ? `px-5 ${nameBanner ? 'pt-2.5' : 'pt-5'} pb-[7px]` : nameBanner ? 'px-5 pt-2.5 pb-5' : 'p-5'} flex flex-col flex-1`}>
        {stackedLayout}
        {wideLayout}
        {/* ★ 第1718便: 予約ボタン行（ネット予約／電話をする／LINE予約）。タブのある画面（TOP・地域）だけ、タブの上に出す。
            ネット予約を使っていない店はそのボタンを出さない（残りが横に伸びる）。 */}
        {cardTabs && <SalonCardCta salonId={salon.id} phone={salon.phone} lineUrl={salon.lineUrl} bookable={salon.bookable} />}
        {/* ★ 第1536便: 以前は stackedLayout と wideLayout の両方に入れて片方を CSS で隠していた（HTML・hydration が二重）。
            どちらのレイアウトでもカードの最下段なので、ここで1回だけ描く＝見た目は同じ。 */}
        {cardTabs}
      </div>
    </div>
  );
}

// ── Skeleton ──────────────────────────────────────────────────

function SalonCardSkeleton() {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white animate-pulse shadow-sm overflow-hidden">
      <div className="h-px bg-pink-100" />
      <div className="p-5 space-y-3.5">
        <div className="flex justify-between gap-2">
          <div className="h-4 bg-slate-200 rounded-lg w-2/3" />
          <div className="h-5 w-16 bg-slate-200 rounded-full flex-shrink-0" />
        </div>
        <div className="h-3 bg-slate-200 rounded-lg w-1/2" />
        <div className="h-3 bg-slate-200 rounded-lg w-1/3" />
        <div className="flex gap-1.5">
          <div className="h-5 w-16 bg-slate-200 rounded-full" />
          <div className="h-5 w-14 bg-slate-200 rounded-full" />
        </div>
        <div className="flex gap-[3px]">
          {[1, 2, 3].map(i => (
            <div key={i} className="w-[105px] h-[153px] bg-slate-200 rounded-2xl flex-shrink-0" />
          ))}
        </div>
        <div className="space-y-2">
          <div className="h-3 bg-slate-200 rounded-lg" />
          <div className="h-3 bg-slate-200 rounded-lg w-5/6" />
        </div>
      </div>
    </div>
  );
}

// ── ShuffledSalons ────────────────────────────────────────────

/**
 * ★ 第1071便（2026-10-01・カッキーさん）: 「エリアから探す」の見出し＋エリアのタブ（リンク）だけを単独で出す。
 *   トップでは店舗新着情報の【上】に置くため、ShuffledSalons から切り出した（ShuffledSalons 側は hideAreaTabs）。
 *   ★ 見た目は ShuffledSalons の areaSectionTitle ＋ tabs（tabsAsLinks）と同じ。片方を変えたらもう片方も。
 */
export function AreaLinkTabsBlock({ areas, currentArea }: { areas: string[]; currentArea: string }) {
  return (
    <>
      <div className="flex items-center gap-3 mb-4 pl-3 lg:pl-0">
        <h2 className="text-xl font-bold text-slate-900">エリアから探す</h2>
      </div>
      <div className="mb-2">
        {/* ★ 第1379便（カッキーさん）: スマホは【上3つ・下3つ】に分ける（前は幅しだいで 4つ＋2つ になっていた）。
            半分のところに幅いっぱいの見えない区切り（basis-full）を入れて、そこで必ず折り返す。sm 以上は今までどおり1行。
            ★ 行のすき間は gap-y-0.5 ×2（区切りの上下）＝今までの gap-1 と同じ。★ 下の ShuffledSalons の tabs と同じ作り（片方を変えたらもう片方も）。 */}
        <div
          className="flex flex-wrap justify-center gap-x-1 gap-y-0.5 pb-2 sm:flex-nowrap sm:justify-start sm:gap-2 sm:overflow-x-auto"
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' } as React.CSSProperties}
        >
          {areas.map((area, i) => {
            const active = currentArea === area;
            const cls = `flex-shrink-0 flex items-center px-2 py-1 rounded-full text-sm font-medium transition-all sm:gap-1.5 sm:px-4 sm:py-2 ${
              active
                ? 'bg-pink-600 text-white shadow-md shadow-pink-500/25'
                : 'border border-slate-200 bg-white text-slate-600 hover:border-pink-300 hover:text-pink-600 shadow-sm'
            }`;
            return (
              <Fragment key={area}>
                {i === Math.ceil(areas.length / 2) && <span aria-hidden="true" className="basis-full h-0 sm:hidden" />}
                <CardLink href={areaHref(area)} className={cls} aria-current={active ? 'page' : undefined}>
                  {areaLabel(area)}
                </CardLink>
              </Fragment>
            );
          })}
        </div>
      </div>
    </>
  );
}

export function ShuffledSalons({ salons, areas, showAge = false, areaNextToDuty = false, ratingAtBottom = false, compactTherapists = false, showSaveButton = false, wideDesktop = false, mobileSingleColumn = false, bleedTherapists = false, largeThumbs = false, nameBanner = false, tabsAsLinks = false, currentArea, includeDispatch = false, heading, showAreaTitle = false, hideAreaTabs = false, insertBlocks, sideNode, leftNode, moreImageUrl = null, cardTabCounts, emptyNote, hideEmptyMessage = false, sharedTherapistFeed = false }: { salons: Salon[]; /** ★ 第1524便: トップで true。セラピストのサムネ列を TherapistScroller と同じ1回の取得から切り出す（二重取得をやめる） */ sharedTherapistFeed?: boolean; areas: string[]; showAge?: boolean; areaNextToDuty?: boolean; ratingAtBottom?: boolean; compactTherapists?: boolean; showSaveButton?: boolean; wideDesktop?: boolean; mobileSingleColumn?: boolean; bleedTherapists?: boolean; largeThumbs?: boolean; nameBanner?: boolean; tabsAsLinks?: boolean; currentArea?: string; /** ★ 第1396便: 0件のときに「まだありません」の下に出すもの（エリアページが、お店のあるエリアへの案内を渡す） */ emptyNote?: React.ReactNode; /** ★ 第1398便: 有料店が 0件でも「まだありません」を出さない（エリアページが、無料掲載の店を insertBlocks で下に並べるとき） */ hideEmptyMessage?: boolean; includeDispatch?: boolean; heading?: React.ReactNode; showAreaTitle?: boolean; hideAreaTabs?: boolean; insertBlocks?: { afterIndex: number; node: React.ReactNode; zoom?: boolean }[]; sideNode?: React.ReactNode; /** ★ 第1715便: xl 以上でカード列の左に出す縦長カラム（TOP の新着口コミ）。渡すと xl では sideNode を右に出さない（lg では従来どおり右） */ leftNode?: React.ReactNode; moreImageUrl?: string | null; cardTabCounts?: SalonCardTabCounts }) {
  // 並び順は呼び出し元（RSC）で確定済みのものをそのまま使う（2026-07-26変更）。
  // 従来は「初期 list=[] ＋ mount時の useEffect シャッフル」だったが、初期HTMLがスケルトンになり
  // SEO（Googlebot のJSレンダリング第2波待ち）に不利だった。シャッフルは決定的（6時間シード）なので
  // サーバーで実行しても hydration 不一致は起きず、ISR（revalidate=600）とも矛盾しない。
  // 呼び出し元での並べ方: weightedShuffleEvery6h(salons, salt, s => s.cardBoost ? CARD_BOOST_WEIGHT : 1)
  // （2026-07-28: 30分→6時間へ変更。求人・fukuX側の30分シャッフルは対象外＝従来どおり）
  const list = salons;
  const [activeArea,      setActiveArea]      = useState('福岡全域');
  // tabsAsLinks 時はページ自体が絞り込み対象を表すため、currentArea を選択中エリアとして使う
  // （クリックは別ページへの遷移＝Link。内部の activeArea state は使わない）。
  const activeAreaEffective = currentArea ?? activeArea;

  // セラピストサムネイル取得は共有フックに集約（保存ページと同一ロジック）
  const salonTherapists = useSalonTherapists(salons, { feedAll: sharedTherapistFeed });

  // wideDesktop 一覧のカラム定義。mobileSingleColumn=true（TOP用）は lg 未満を常に1列に
  // （既定は sm:grid-cols-2＝640px以上で2列）。lg は元々ワイド1列なので grid-cols-1 で不変。
  const wideGridCols = mobileSingleColumn ? 'grid-cols-1' : 'sm:grid-cols-2 lg:grid-cols-1';

  // エリア一致判定。includeDispatch 時（出張ページ）は、選択中の出張エリアに限り
  // dispatch_type が none 以外（available/only）のサロンも OR で含める。
  // ★ 第1373便: まとめる前のエリアの値（博多・住吉／中洲・天神・薬院）が残っていても、今のエリアとして当てる（salonInArea と同じ）。
  const matchesArea = (s: Salon, area: string) =>
    normalizeAreaKey(s.area) === normalizeAreaKey(area) || (!!s.area2 && normalizeAreaKey(s.area2) === normalizeAreaKey(area)) || (includeDispatch && area === activeAreaEffective && s.dispatchType !== 'none');

  const filtered =
    activeAreaEffective === '福岡全域' ? list : list.filter(s => matchesArea(s, activeAreaEffective));

  /* ── Area filter tabs ── */
  const tabs = (
    // 地域バッジ列と直下（検索バー等）の間の余白。mb-8→mb-4→mb-2 とさらに半分に。
    <div className="mb-2">
      {/* ★ 第1379便: スマホは上3つ・下3つ（AreaLinkTabsBlock と同じ作り・片方を変えたらもう片方も） */}
      <div
        className="flex flex-wrap justify-center gap-x-1 gap-y-0.5 pb-2 sm:flex-nowrap sm:justify-start sm:gap-2 sm:overflow-x-auto"
        style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' } as React.CSSProperties}
      >
        {areas.map((area, i) => {
          const active = activeAreaEffective === area;
          const cls = `flex-shrink-0 flex items-center px-2 py-1 rounded-full text-sm font-medium transition-all sm:gap-1.5 sm:px-4 sm:py-2 ${
            active
              ? 'bg-pink-600 text-white shadow-md shadow-pink-500/25'
              : 'border border-slate-200 bg-white text-slate-600 hover:border-pink-300 hover:text-pink-600 shadow-sm'
          }`;
          const inner = areaLabel(area);
          return (
            <Fragment key={area}>
              {i === Math.ceil(areas.length / 2) && <span aria-hidden="true" className="basis-full h-0 sm:hidden" />}
              {tabsAsLinks ? (
                <CardLink href={areaHref(area)} className={cls} aria-current={active ? 'page' : undefined}>
                  {inner}
                </CardLink>
              ) : (
                <button onClick={() => setActiveArea(area)} className={cls}>
                  {inner}
                </button>
              )}
            </Fragment>
          );
        })}
      </div>
    </div>
  );

  // 地域タブ（tabs）の直上に出すセクション見出し「エリアから探す」。
  // 本体の既存セクション見出し（「出勤中のセラピスト」等）と同一マークアップ：
  // 左のグラデ縦バー ＋ 標準色（text-slate-900）のタイトル。フクエス本体のTOP/地域ページのみ表示。
  const areaSectionTitle = showAreaTitle ? (
    // スマホは親コンテナが px-1(4px) のため、見出しだけ pl-3 で +12px し、
    // 「出勤中のセラピスト」（px-4=16px）と左端を揃える。PC(lg)は親が px-4 なので pl-0。
    <div className="flex items-center gap-3 mb-4 pl-3 lg:pl-0">
      <h2 className="text-xl font-bold text-slate-900">
        エリアから探す
      </h2>
    </div>
  ) : null;

  // 地域見出し→地域バッジ列（tabs）を最上部に置き、その下に見出し（heading）→ カード一覧の順で表示する。
  // ★ 第1071便: hideAreaTabs のときは見出し・タブを出さない（トップは AreaLinkTabsBlock で新着情報の上に出す）。
  const tabsAndHeading = (
    <>
      {!hideAreaTabs && areaSectionTitle}
      {!hideAreaTabs && tabs}
      {heading}
    </>
  );

  if (list.length === 0) {
    return (
      <>
        {tabsAndHeading}
        <div className={`grid ${mobileSingleColumn ? 'grid-cols-1' : 'sm:grid-cols-2'} lg:grid-cols-3 gap-5`}>
          {salons.map(s => <SalonCardSkeleton key={s.id} />)}
        </div>
      </>
    );
  }

  if (filtered.length === 0) {
    return (
      <>
        {tabsAndHeading}
        {!hideEmptyMessage && (
          <div className="flex flex-col items-center justify-center py-24 text-slate-400">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="mb-4 opacity-40">
              <circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" />
            </svg>
            <p className="text-sm">このエリアの掲載店舗はまだありません</p>
            {emptyNote}
          </div>
        )}
        {/* 0件エリアでもピックアップ枠等の挿入ブロックは出す（カードが無いだけで枠は表示したい）。
            ラッパ幅は通常時の zoom:false ブロックと同じ（723px＝カード列と同じ幅感）。 */}
        {[...(insertBlocks ?? [])]
          .filter((b) => b.node != null)
          .sort((a, b) => a.afterIndex - b.afterIndex)
          .map((b, i) => (
            <div key={`empty-block-${i}`} className="my-6 lg:w-[calc(512px*1.413)] lg:max-w-full">
              {b.node}
            </div>
          ))}
      </>
    );
  }

  const cards = filtered.map(salon => (
    <SalonCard
      key={salon.id}
      salon={salon}
      therapists={salonTherapists[salon.id] ?? []}
      showAge={showAge}
      areaNextToDuty={areaNextToDuty}
      ratingAtBottom={ratingAtBottom}
      compactTherapists={compactTherapists}
      showSaveButton={showSaveButton}
      wideDesktop={wideDesktop}
      nameBanner={nameBanner}
      bleedTherapists={bleedTherapists}
      largeThumbs={largeThumbs}
      moreImageUrl={moreImageUrl}
      planRows
      // ★ 第1126便: 数を渡した画面（TOP）だけタブを出す。数が無い店は 0 件（薄く出る）
      tabCounts={cardTabCounts ? (cardTabCounts[salon.id] ?? { diary: 0, coupon: 0 }) : undefined}
    />
  ));

  // ブロック挿入（insertBlocks 指定時のみ。トップページが渡す）：カード配列を各 afterIndex の直下で分割する。
  // 並び順・件数・フィルタ（filtered/cards）には一切手を触れず、描画位置の分割のみ行う（既存ロジック不変）。
  // afterIndex 昇順にセグメント分割し、各セグメント直後に対応ブロックを差し込む。カードが afterIndex 枚未満の
  // ブロックは「その時点の最後のカードの直下（＝最下部）」に出る。
  const blocks = [...(insertBlocks ?? [])]
    .filter((b) => b.node != null)
    .sort((a, b) => a.afterIndex - b.afterIndex);
  const hasInsert = blocks.length > 0;
  // segments.length === blocks.length + 1（最後のセグメントは末尾ブロック以降の残り）。
  const segments: React.ReactNode[][] = [];
  let segStart = 0;
  for (const b of blocks) {
    segments.push(cards.slice(segStart, b.afterIndex));
    segStart = b.afterIndex;
  }
  segments.push(cards.slice(segStart));

  // デスクトップのトップ（wideDesktop）：左にカード列（左寄せ・約723px）、右の余白に縦長ブロック。
  // 外側 flex の items-stretch で縦長ブロックの高さがカード列に揃う＝下端が最後尾カードに一致。
  if (wideDesktop) {
    return (
      <>
        {tabsAndHeading}
        <div className="lg:flex lg:gap-5 lg:items-stretch">
          {/* ★ 第1715便（カッキーさん）: 左の縦長カラム（xl 以上のみ・右カラムと同じ幅）。新着口コミをこちらへ。追跡型（sticky）。 */}
          {leftNode && (
            <div className="hidden xl:flex xl:flex-1 min-w-0 flex-col gap-5 xl:self-start xl:sticky xl:top-[72px]">
              {leftNode}
            </div>
          )}
          {hasInsert ? (
            // 左カラムを1つの flex 子にまとめ、その内部でカード列をセグメント分割して各ブロックを挟む（右カラムの2分割を避ける）。
            // Fragment で余分なDOMを増やさず、grid/ブロックを lg:flex-shrink-0 の直接の子に保つ（従来の描画・余白を維持）。
            <div className="lg:flex-shrink-0">
              {segments.map((seg, i) => (
                <Fragment key={`seg-${i}`}>
                  {(i === 0 || seg.length > 0) && (
                    <div className={`grid ${wideGridCols} lg:justify-items-start gap-5${i > 0 ? ' mt-5' : ''}`}>{seg}</div>
                  )}
                  {blocks[i] && (
                    // zoom:true（バナー）は card と同じ基準幅512px＋salon-card-zoom(≒×1.413)＝723px で左右端をカードに一致。
                    // zoom:false（新人スクローラー等）は等倍のまま、ラッパ幅を zoom:true の実効幅 calc(512px*1.413)=723.456px に固定
                    //   ＝カード列と左右端を一致させつつ、lg:flex-shrink-0 列が内部 overflow-x-auto の中身幅まで拡張して
                    //   ページ横スクロールを起こすのを防ぐ（内部スクロールに収める）。zoom/幅指定は lg のみ＝SP不変。
                    <div className={blocks[i].zoom ? 'my-6 lg:w-[512px] lg:max-w-full salon-card-zoom' : 'my-6 lg:w-[calc(512px*1.413)] lg:max-w-full'}>{blocks[i].node}</div>
                  )}
                </Fragment>
              ))}
            </div>
          ) : (
            <div className={`grid ${wideGridCols} lg:justify-items-start lg:flex-shrink-0 gap-5`}>
              {cards}
            </div>
          )}
          {/* 右の縦長カラム（lg のみ表示・幅は余白いっぱい）。fukuXバナー＋「準備中」ブロックを縦に積む。
              ★ 第1714便（カッキーさん）: 追跡型（sticky）。self-start で中身の高さに縮め、ヘッダー（h-14=56px）の下 top-[72px] に貼り付く。
                親の flex 行は店舗一覧の高さなので、一覧をスクロールしている間ついてくる。 */}
          <div className="hidden lg:flex lg:flex-1 flex-col gap-5 lg:self-start lg:sticky lg:top-[72px]">
            {/* fukuX バナー（独立ブロック・「準備中」の直前）。クリックで /x へ。アスペクト比1200:630維持で歪ませない。 */}
            <CardLink
              href="/x"
              aria-label="fukuX メンズエステ専用SNS"
              className="block border border-pink-100 overflow-hidden shadow-sm"
            >
              {/* ★ 第814便（カッキーさん）: シェア用の ogp-fukux.png から、サイドバー専用の画像に分けた */}
              <Image
                src="/fukux-side-banner.webp"
                alt="fukuX メンズエステ専用SNS"
                width={1200}
                height={630}
                className="w-full h-auto"
              />
            </CardLink>
            {/* ★ 第1561便（カッキーさん）: fukuX の下にフクエスポイントのバナー（同じ幅・同じ枠） */}
            <CardLink
              href="/points"
              aria-label="フクエスポイント"
              className="block border border-pink-100 overflow-hidden shadow-sm"
            >
              <Image
                src="/points/banner.webp"
                alt="フクエスならポイントが貯まる 貯めたポイントはお支払いにも使える"
                width={960}
                height={503}
                className="w-full h-auto"
              />
            </CardLink>
            {/* 右カラムの中身。sideNode が渡されていればそれを、無ければ従来の
                「PRこの枠は準備中です」を出す＝渡さないページ（エリアページ等）は何も変わらない。
                ★ 呼び出し側は「出すものが無いとき」に undefined を渡すこと。
                  中で null を返すコンポーネントを常に渡すと、要素そのものは truthy なので
                  ここのフォールバックが効かず【枠ごと消える】。 */}
            {/* ★ 第1715便: leftNode があるときは xl で sideNode を右に出さない（lg では右のまま）。contents で flex の直接の子のまま。 */}
            {sideNode && leftNode ? <div className="contents xl:hidden">{sideNode}</div> : sideNode ?? (
            <aside className="flex-1 flex flex-col rounded-2xl border border-pink-100 bg-gradient-to-b from-pink-50 via-white to-fuchsia-50/40 overflow-hidden shadow-sm">
              <div className="p-6 text-center">
                <div className="w-12 h-12 mx-auto rounded-full bg-white border border-pink-200 flex items-center justify-center shadow-sm mb-3">
                  <span className="text-pink-500 text-xl leading-none">◆</span>
                </div>
                <p className="text-sm font-bold text-pink-600 mb-1">PR</p>
                <p className="text-[11px] text-slate-400 leading-relaxed">この枠は準備中です</p>
              </div>
            </aside>
            )}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      {tabsAndHeading}
      {hasInsert ? (
        segments.map((seg, i) => (
          <Fragment key={`seg-${i}`}>
            {(i === 0 || seg.length > 0) && (
              <div className={`grid sm:grid-cols-2 lg:grid-cols-3 gap-5${i > 0 ? ' mt-5' : ''}`}>{seg}</div>
            )}
            {/* 非wideDesktop（zoom列なし）：ブロックはフル幅の通常ブロックで元々 overflow しないが、
                内部 overflow-x-auto を container 幅内に確実に収める（max-w-full min-w-0＝flex文脈に置かれても膨張しない）。 */}
            {blocks[i] && <div className="my-6 max-w-full min-w-0">{blocks[i].node}</div>}
          </Fragment>
        ))
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {cards}
        </div>
      )}
    </>
  );
}
