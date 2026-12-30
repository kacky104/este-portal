'use client';

import { useState, useEffect, useRef } from 'react';
import { CardLink } from '@/components/CardLink';
import { useRouter } from 'next/navigation';
import type { SalonTheme } from '@/app/lib/themes';
import { isNewFaceActive } from '@/lib/newFace';
import { formatBodySizes } from '@/lib/bodyType';
import { getScheduleWindowStatus } from '@/lib/dutyStatus';
import { NewBadge } from '@/components/NewBadge';
import { FeatureBadges } from '@/components/FeatureBadges';
import { SaveButton } from '@/app/components/SaveButton';
import { isImasuguLiveCamel } from '@/lib/imasugu';
import { shiftRangeText } from '@/lib/scheduleFormat';

export type DaySchedule = {
  id:             string;
  name:           string;
  age:            string | null;
  imageUrl:       string | null;
  startTime:      string;   // "HH:MM"
  endTime:        string;   // "HH:MM"
  isAvailableNow: boolean;
  availableUntil: string | null;
  isAvailableNowCast: boolean;
  availableUntilCast: string | null;
  isAvailableNowImport: boolean;
  availableUntilImport: string | null;
  isNewFace:      boolean;
  newFaceSince:   string | null;
  bodyType:       string | null;
  hasDiary:       boolean;
  reviewCount:    number;   // 承認済み口コミ件数（0なら非表示）
  onFukuX:        boolean;   // fukuX（approved な therapist プロフィール）を利用中か
  xHandle:        string | null; // fukuX プロフィールのハンドル（/x/u/{handle} リンク用。未連携は null）
  featureBadges:  string[];
};

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

// 2026年 日本の祝日（振替休日・国民の休日を含む）
const HOLIDAYS_2026 = new Set([
  '2026-01-01', // 元日
  '2026-01-12', // 成人の日
  '2026-02-11', // 建国記念の日
  '2026-02-23', // 天皇誕生日
  '2026-03-20', // 春分の日
  '2026-04-29', // 昭和の日
  '2026-05-03', // 憲法記念日
  '2026-05-04', // みどりの日
  '2026-05-05', // こどもの日
  '2026-05-06', // 振替休日（5/3が日曜のため）
  '2026-07-20', // 海の日
  '2026-08-11', // 山の日
  '2026-09-21', // 敬老の日
  '2026-09-22', // 国民の休日
  '2026-09-23', // 秋分の日
  '2026-10-12', // スポーツの日
  '2026-11-03', // 文化の日
  '2026-11-23', // 勤労感謝の日
]);

function dateParts(dateStr: string): { md: string; wd: string } {
  const d = new Date(dateStr + 'T00:00:00');
  return { md: `${d.getMonth() + 1}/${d.getDate()}`, wd: WEEKDAYS[d.getDay()] };
}

// 曜日・祝日に応じた文字色（日曜・祝日=赤、土曜=青、平日=null＝デフォルト）
function dayColor(dateStr: string): string | null {
  const dow = new Date(dateStr + 'T00:00:00').getDay();
  if (dow === 0 || HOLIDAYS_2026.has(dateStr)) return '#dc2626';
  if (dow === 6) return '#2563eb';
  return null;
}

// ★ 第1409便: 「翌」の付け方は lib/scheduleFormat.ts の1か所（朝6時より前の開始にも「翌」）
function displayHours(start: string, end: string): string {
  return shiftRangeText(start, end);
}

// 出勤ステータスのバッジ表示（本日のみライブ判定。未来日は一律「出勤予定」）
function statusBadge(t: DaySchedule, isToday: boolean): { label: string; cls: string } {
  const status = isToday ? getScheduleWindowStatus(t.startTime, t.endTime) : 'before';
  switch (status) {
    case 'onDuty': return { label: '出勤中',       cls: 'bg-emerald-50 text-emerald-600 animate-pulse' };
    case 'after':  return { label: '受付終了',     cls: 'bg-rose-50 text-rose-400' };
    default:       return { label: '出勤予定',     cls: 'bg-slate-100 text-slate-500' };
  }
}

function TherapistCard({ t, isToday, salonId }: { t: DaySchedule; isToday: boolean; salonId: number }) {
  const router = useRouter();
  const availableNow = isImasuguLiveCamel(t);
  const isNew = isNewFaceActive(t.isNewFace, t.newFaceSince);
  const badge = statusBadge(t, isToday);
  const bodySizes = formatBodySizes(t.bodyType);
  // 出勤中バッジと同一条件（本日タブの onDuty のみ）。出勤中カードの外枠を緑キラリ。
  const working = isToday && getScheduleWindowStatus(t.startTime, t.endTime) === 'onDuty';

  // 「名前(年齢) 出勤バッジ 出勤時間」を1行に。溢れるカードだけ名前＋年齢を縮める（一律縮小しない）。
  const nameRowRef  = useRef<HTMLDivElement>(null);
  const nameWrapRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const row = nameRowRef.current, nameWrap = nameWrapRef.current;
    if (!row || !nameWrap) return;
    const fit = () => {
      nameWrap.style.fontSize = '';                 // まず基準サイズで計測
      if (row.scrollWidth <= row.clientWidth + 1) return;
      const base = parseFloat(getComputedStyle(nameWrap).fontSize) || 14;
      const factor = Math.max(0.7, row.clientWidth / row.scrollWidth);
      nameWrap.style.fontSize = `${base * factor}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(row);
    return () => ro.disconnect();
  }, [t.name, t.age, t.startTime, t.endTime, badge.label]);

  return (
    <div className="relative">
    {/* ★ カードの高さは min-h（最低168px・中身が多いときだけ伸びる）。2026-08-19 修正。
        以前は h-[168px] 固定で、「バッジ2行＋口コミ＋写メ日記」が全部載ると中身が約180px必要になり、
        あふれた分を flex が子要素の圧縮で吸収していた。縮められるのは overflow-hidden を持つ
        バッジ容器（FeatureBadges の max-h-[33px]）だけなので、そこだけ 33px→26px に潰されて
        バッジの2行目が半分切れていた（口コミの無いカードは168pxに収まるので無事＝発見が遅れた）。
        固定に戻すなら「全部載ったときに何を削るか」を先に決めること。 */}
    <CardLink
      href={`/therapist/${t.id}?from=schedule`}
      className={`border border-slate-200 bg-white shadow-sm flex min-h-[168px] overflow-hidden hover:shadow-md transition-all duration-200${working ? ' therapist-working-shimmer' : ''}`}
    >
      <div className="relative w-[140px] flex-shrink-0 overflow-hidden bg-gradient-to-br from-pink-300 to-rose-400 flex items-center justify-center">
        {t.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={t.imageUrl} alt={t.name} loading="lazy" decoding="async" className="absolute inset-0 w-full h-full object-cover" />
        ) : (
          <span className="text-white/70 font-bold text-2xl">{t.name.charAt(0)}</span>
        )}
        {/* 今すぐバッジ（写真右上オーバーレイ）。表示条件は従来どおり今すぐフラグの子のみ。 */}
        {availableNow && (
          <span className="absolute top-1.5 right-1.5 z-10" style={{ background: 'linear-gradient(to right, #ec4899, #f97316)', color: 'white', fontSize: '10px', fontWeight: 700, padding: '2px 6px', borderRadius: '20px', whiteSpace: 'nowrap' }}>
            今すぐ
          </span>
        )}
        {/* NEWバッジ（写真左下オーバーレイ）。表示条件は新規60日以内の子のみ（判定は lib/newFace.ts の1本）。 */}
        {isNew && <NewBadge className="absolute bottom-1.5 left-1.5 z-10" />}
      </div>
      <div className="p-3 flex-1 flex flex-col justify-start min-w-0">
        {/* 1行目：名前（右端に保存ボタンを重ねる＝pr-8で余白を確保） */}
        <div ref={nameRowRef} className="flex items-center gap-1.5 mb-1 flex-nowrap min-w-0 overflow-hidden pr-8">
          <span ref={nameWrapRef} className="flex items-baseline gap-1 flex-shrink-0 text-[15px]">
            <span className="font-bold text-slate-900 whitespace-nowrap">{t.name}</span>
            {t.age && <span className="text-[0.9em] text-slate-500 whitespace-nowrap">({t.age})</span>}
          </span>
        </div>
        {/* 2行目：身長・スリーサイズのみ */}
        {bodySizes && (
          <div className="mb-0.5 min-w-0">
            <span className="block text-slate-500 truncate min-w-0" style={{ fontSize: '13px' }}>{bodySizes}</span>
          </div>
        )}
        {/* 3行目：出勤中バッジ＋右隣りに出勤時間 */}
        <div className="flex items-center gap-1.5 mb-1 min-w-0 flex-nowrap overflow-hidden">
          <span className={`inline-flex items-center flex-shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded-full whitespace-nowrap ${badge.cls}`}>{badge.label}</span>
          <span className="flex-shrink-0 text-[13px] font-medium text-pink-600 whitespace-nowrap">{displayHours(t.startTime, t.endTime)}</span>
        </div>
        <FeatureBadges badges={t.featureBadges} className="mb-1" />
        {/* 口コミ件数（承認済みが1件以上のときのみ・特徴バッジの下） */}
        {t.reviewCount > 0 && (
          <p className="mb-1 text-[11px] font-bold text-pink-600">口コミ{t.reviewCount}件</p>
        )}
        {/* 写メ日記バッジ（日記が1件以上ある子のみ）。カード全体は /therapist/[id] へのリンクのため、
            ここは preventDefault + stopPropagation で日記一覧ページへ遷移させる。 */}
        {/* 写メ日記バッジ＋fukuX利用中アイコン（写メ日記の右横にfukuXマーク）。どちらか一方でも表示。 */}
        {(t.hasDiary || t.onFukuX) && (
          <div className="flex items-center gap-1.5 mt-1 self-start">
            {t.hasDiary && (
              <span
                role="link"
                tabIndex={0}
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.push(`/therapist/${t.id}/diary`); }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); router.push(`/therapist/${t.id}/diary`); } }}
                className="inline-flex items-center gap-1 rounded-md border border-pink-500 text-pink-600 font-bold hover:bg-pink-50 transition-colors cursor-pointer"
                style={{ fontSize: '11px', padding: '3px 9px' }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0">
                  <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                  <circle cx="12" cy="13" r="3" />
                </svg>
                写メ日記
              </span>
            )}
            {t.onFukuX && t.xHandle && (
              <span
                role="link"
                tabIndex={0}
                onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.push(`/x/u/${encodeURIComponent(t.xHandle!)}`); }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); router.push(`/x/u/${encodeURIComponent(t.xHandle!)}`); } }}
                className="inline-flex items-center gap-1 rounded-md border border-blue-500 text-blue-600 font-bold hover:bg-blue-50 transition-colors cursor-pointer flex-shrink-0"
                style={{ fontSize: '11px', padding: '3px 9px' }}
              >
                {/* サロン詳細ページと同じ fukuX アイコン（lucide MessagesSquare／二重吹き出し） */}
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0">
                  <path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4c0-1.1.9-2 2-2h8a2 2 0 0 1 2 2z" />
                  <path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1" />
                </svg>
                fukuX
              </span>
            )}
          </div>
        )}
      </div>
    </CardLink>
      {/* 保存ボタン（名前行の右端＝カード右上）。Link の外側に重ね、anchor 内ネストとスパーククリップを回避。 */}
      <div className="absolute top-3 right-3 z-20">
        <SaveButton
          kind="therapist"
          item={{ id: Number(t.id), name: t.name, salonId }}
          size={30}
          variant="sakura"
        />
      </div>
    </div>
  );
}

export function WeeklySchedule({
  dates,
  byDate,
  theme,
  salonId,
}: {
  dates: string[];
  byDate: Record<string, DaySchedule[]>;
  theme: SalonTheme;
  salonId: number;
}) {
  const [selected, setSelected] = useState(dates[0]);
  const list = byDate[selected] ?? [];
  const isToday = selected === dates[0];

  return (
    <div>
      {/* 日付アイコン（7日分を画面幅に均等分割） */}
      <div className="flex gap-1 pb-2 mb-5">
        {dates.map((d) => {
          const { md, wd } = dateParts(d);
          const active = d === selected;
          // 選択中（ピンク背景）は白文字を優先。それ以外は土日祝の色を適用。
          const textColor = active ? undefined : dayColor(d) ?? undefined;
          return (
            <button
              key={d}
              type="button"
              onClick={() => setSelected(d)}
              className="flex-1 min-w-0 px-0.5 py-2 rounded-2xl border flex flex-col items-center gap-0.5 transition-colors"
              style={
                active
                  ? { backgroundColor: '#ec4899', borderColor: '#ec4899', color: '#ffffff' }
                  : { backgroundColor: theme.card, borderColor: theme.cardBorder, color: theme.body }
              }
            >
              <span className="text-xs sm:text-sm font-bold leading-none" style={{ color: textColor }}>{md}</span>
              <span className="text-[11px] leading-none" style={{ color: textColor }}>{wd}</span>
            </button>
          );
        })}
      </div>

      {/* 選択日のセラピストカード */}
      {list.length === 0 ? (
        <p className="text-center text-sm py-10 rounded-2xl border border-dashed" style={{ color: theme.body, borderColor: theme.cardBorder }}>
          この日の出勤予定はありません
        </p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {list.map((t) => (
            <TherapistCard key={t.id} t={t} isToday={isToday} salonId={salonId} />
          ))}
        </div>
      )}
    </div>
  );
}
