'use client';

import { readAllRows } from '@/lib/readAllRows';
import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import Link from 'next/link';
import { CardLink } from '@/components/CardLink';
import { useRouter } from 'next/navigation';
import { createClient } from '@/app/lib/supabase/client';
import { fillTherapistImages } from '@/app/lib/therapistPlaceholder';
import { fetchSiteImage, LIST_MORE_CARD_KEY } from '@/app/lib/siteImages';
import { getBusinessDateJST, getScheduleWindowStatus } from '@/lib/dutyStatus';
import { isNewFaceActive } from '@/lib/newFace';
import { formatBodySizes } from '@/lib/bodyType';
import { NewBadge } from '@/components/NewBadge';
import { FeatureBadges } from '@/components/FeatureBadges';
import { sanitizeBadges } from '@/lib/therapistBadges';
import { SaveButton } from '@/app/components/SaveButton';
import { isImasuguLiveCamel, imasuguUntilCamel } from '@/lib/imasugu';
// 並び替えは lib/therapistSort.ts に集約（サーバー側 lib/salonTherapists.ts と共有するため）。
import { dutyRank, sameRankOrder, sortSalonTherapists, photoRank } from '@/lib/therapistSort';
import type { SalonTheme } from '@/app/lib/themes';
import { IMASUGU_COLUMNS, SALON_THERAPIST_COLUMNS } from '@/lib/therapistColumns';
import { buildDisplayHours as buildDisplayHoursShared } from '@/lib/scheduleFormat';

// GridCard は initialList 経由でサーバー描画されるようになった（SEO対応 2026-07-28）。
// useLayoutEffect はサーバーでは動作せず React が警告を出すため、SSR時は useEffect にフォールバックする。
// （クライアントでは従来どおり useLayoutEffect ＝ 描画前に名前行のフォントを詰めるのでチラつかない）
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const GRADS = ['from-pink-300 to-rose-400', 'from-fuchsia-300 to-pink-400', 'from-rose-300 to-pink-500'];
const SYMS  = ['✿', '❀', '✾', '♡', '✦'];

// ── helpers ──────────────────────────────────────────────────

type ScheduleStatus = 'off' | 'onDuty' | 'before' | 'after';

type TodaySchedule = {
  is_active: boolean;
  start_time: string | null;
  end_time:   string | null;
};

type StatusResult = {
  status:   ScheduleStatus;
  label:    string;
  badgeCls: string;
};

function getScheduleStatus(s: TodaySchedule): StatusResult {
  const status = s.is_active ? getScheduleWindowStatus(s.start_time, s.end_time) : 'off';
  switch (status) {
    case 'onDuty': return { status, label: '出勤中',       badgeCls: 'bg-emerald-50 text-emerald-600 animate-pulse' };
    case 'before': return { status, label: '本日出勤予定', badgeCls: 'bg-slate-100 text-slate-500' };
    case 'after':  return { status, label: '受付終了',     badgeCls: 'bg-rose-50 text-rose-400' };
    default:       return { status: 'off', label: '本日はお休み', badgeCls: 'bg-slate-100 text-slate-400' };
  }
}

// 入店日表示用（new_face_since → "2026年6月18日入店"）。JST基準でフォーマット。
function formatJoinDate(since: string | null): string {
  if (!since) return '';
  const d = new Date(since);
  if (Number.isNaN(d.getTime())) return '';
  const text = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric',
  }).format(d);
  return `${text}入店`;
}

// ★ 第1409便: 「翌」の付け方は lib/scheduleFormat.ts の1か所（朝6時より前の開始にも「翌」）
const buildDisplayHours = buildDisplayHoursShared;

// ── types ─────────────────────────────────────────────────────

export type Therapist = {
  id:              string;
  name:            string;
  age:             string | null;
  workHours:       string;
  comment:         string;
  catchphrase:     string;
  area:            string;
  profileImageUrl: string | null;
  today:           TodaySchedule;
  isAvailableNow:  boolean;
  availableUntil:  string | null;
  isAvailableNowCast: boolean;
  availableUntilCast: string | null;
  isAvailableNowImport: boolean;
  availableUntilImport: string | null;
  isNewFace:       boolean;
  newFaceSince:    string | null;
  bodyType:        string | null;
  hasDiary:        boolean;
  reviewCount:     number;   // 承認済み口コミ件数（0なら非表示）
  onFukuX:         boolean;   // fukuX（approved な therapist プロフィール）を利用中か
  xHandle:         string | null; // fukuX プロフィールのハンドル（/x/u/{handle} へのリンク用。未連携は null）
  featureBadges:   string[]; // 特徴バッジ（上限は therapistBadges.ts の MAX_BADGES）
  salonId?:        number;   // 保存ボタン用（/saved のセラピストカードで使用）
};

// セラピストカードの取得列（全コンポーネントで共有）。
const THERAPIST_SELECT =
  `id, name, age, work_hours, area, comment, profile_image_url, ${IMASUGU_COLUMNS}, is_new_face, new_face_since, body_type, feature_badges, salon_id, user_id, catchphrase`;

// ── 同じ読み取りを1回にまとめる（第2209便・2026-12-30）──────────
// 店舗ページでは「本日の出勤」「新人」などの部品が、同じ店の therapists・出勤・日記の印・口コミ数・fukuX を
// それぞれ読んでいた（実測：同じ読み取りが2回ずつ）。同じ中身の要求は SHARE_MS の間、同じ Promise を返す。
// ★ 返した値は部品どうしで共有する（書き換えない。読むだけ）。★ 失敗したものは覚えない。
const SHARE_MS = 30_000;
const shared = new Map<string, { at: number; p: Promise<unknown> }>();
function share<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = shared.get(key);
  if (hit && now - hit.at < SHARE_MS) return hit.p as Promise<T>;
  if (shared.size > 200) shared.clear();
  const p = fn();
  shared.set(key, { at: now, p });
  p.catch(() => { if (shared.get(key)?.p === p) shared.delete(key); });
  return p;
}
const idsKey = (ids: unknown[]) => ids.map((v) => String(v)).sort().join(',');

/** 店の公開中セラピスト（★ 非公開 is_active=false は出さない・第216便）。読めないときは空（これまでと同じ）。 */
function loadSalonRows(salonId: number) {
  return share(`rows:${salonId}`, async () => {
    const { data } = await createClient()
      .from('therapists')
      .select(SALON_THERAPIST_COLUMNS)
      .eq('salon_id', salonId)
      .eq('is_active', true);
    return data ?? [];
  });
}

// ── shared schedule fetch ──────────────────────────────────────

function fetchScheduleMap(rawIds: unknown[]): Promise<Record<string, TodaySchedule>> {
  return share(`sched:${getBusinessDateJST()}:${idsKey(rawIds)}`, () => fetchScheduleMapRaw(rawIds));
}
async function fetchScheduleMapRaw(rawIds: unknown[]): Promise<Record<string, TodaySchedule>> {
  if (rawIds.length === 0) return {};
  const supabase = createClient();
  const today = getBusinessDateJST();

  const { data } = await supabase
    .from('therapist_schedules')
    .select('therapist_id, is_active, start_time, end_time')
    .in('therapist_id', rawIds)
    .eq('schedule_date', today);

  const map: Record<string, TodaySchedule> = {};
  (data ?? []).forEach(row => {
    const key = String(row.therapist_id);
    map[key] = {
      is_active:  Boolean(row.is_active),
      start_time: row.start_time ? String(row.start_time).slice(0, 5) : null,
      end_time:   row.end_time   ? String(row.end_time).slice(0, 5)   : null,
    };
  });
  return map;
}

// ── 写メ日記の有無を1クエリでまとめて取得 ──────────────────────
// 対象セラピストのうち diary_posts を1件以上持つ therapist_id を Set で返す（N+1回避）。
function fetchDiarySet(rawIds: unknown[]): Promise<Set<string>> {
  return share(`diary:${idsKey(rawIds)}`, () => fetchDiarySetRaw(rawIds));
}
async function fetchDiarySetRaw(rawIds: unknown[]): Promise<Set<string>> {
  if (rawIds.length === 0) return new Set();
  const supabase = createClient();
  const { data } = await readAllRows((lo, hi) => supabase
    .from('diary_posts')
    .select('therapist_id')
    .in('therapist_id', rawIds)
    .order('id').range(lo, hi));
  return new Set((data ?? []).map(r => String(r.therapist_id)));
}

// ── 承認済み口コミ件数を1クエリでまとめて取得（therapist_id → 件数） ──────────
// 対象セラピストの therapist_reviews（status='approved'）を therapist_id ごとに集計（N+1回避）。
function fetchReviewCountMap(rawIds: unknown[]): Promise<Record<string, number>> {
  return share(`rev:${idsKey(rawIds)}`, () => fetchReviewCountMapRaw(rawIds));
}
async function fetchReviewCountMapRaw(rawIds: unknown[]): Promise<Record<string, number>> {
  if (rawIds.length === 0) return {};
  const supabase = createClient();
  const { data } = await readAllRows((lo, hi) => supabase
    .from('therapist_reviews')
    .select('therapist_id')
    .in('therapist_id', rawIds)
    .eq('status', 'approved')
    .order('id').range(lo, hi));
  const map: Record<string, number> = {};
  (data ?? []).forEach(r => {
    const key = String(r.therapist_id);
    map[key] = (map[key] ?? 0) + 1;
  });
  return map;
}

// ── fukuX 利用中セラピストを1クエリでまとめて取得（auth_user_id の Set） ──────────
// therapists.user_id (uuid) === x_profiles.auth_user_id で突き合わせ、kind='therapist' かつ
// status='approved'（handleあり）のプロフィールを持つ user_id の集合を返す（xLink.ts と同方式）。
function fetchFukuXHandles(userIds: unknown[]): Promise<Map<string, string>> {
  return share(`fx:${idsKey(userIds)}`, () => fetchFukuXHandlesRaw(userIds));
}
async function fetchFukuXHandlesRaw(userIds: unknown[]): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.map(u => (u == null ? '' : String(u))).filter(s => s !== ''))];
  if (ids.length === 0) return new Map();
  const supabase = createClient();
  const { data } = await supabase
    .from('x_profiles')
    .select('auth_user_id, handle')
    .in('auth_user_id', ids)
    .eq('kind', 'therapist')
    .eq('status', 'approved')
    .not('handle', 'is', null);
  const map = new Map<string, string>();
  (data ?? []).forEach(r => {
    if (r.handle) map.set(String(r.auth_user_id), String(r.handle));
  });
  return map;
}

// ── 行→Therapist 変換（取得ロジックを共有して二重実装しない） ──
function buildTherapist(
  t: Record<string, unknown>,
  schedMap: Record<string, TodaySchedule>,
  diarySet: Set<string>,
  reviewMap: Record<string, number>,
  fukuxHandles: Map<string, string>
): Therapist {
  const key = String(t.id);
  return {
    id:              key,
    name:            (t.name as string) ?? '',
    workHours:       (t.work_hours as string) ?? '',
    area:            (t.area as string) ?? '',
    comment:         (t.comment as string) ?? '',
    catchphrase: (t.catchphrase as string) ?? '',
    profileImageUrl: (t.profile_image_url as string | null) ?? null,
    today:           schedMap[key] ?? { is_active: false, start_time: null, end_time: null },
    isAvailableNow:  Boolean(t.is_available_now),
    availableUntil:  (t.available_until as string | null) ?? null,
    isAvailableNowCast: Boolean(t.is_available_now_cast),
    availableUntilCast: (t.available_until_cast as string | null) ?? null,
    isAvailableNowImport: Boolean(t.is_available_now_import),
    availableUntilImport: (t.available_until_import as string | null) ?? null,
    isNewFace:       Boolean(t.is_new_face),
    newFaceSince:    (t.new_face_since as string | null) ?? null,
    bodyType:        (t.body_type as string | null) ?? null,
    age:             (t.age as string | null) ?? null,
    hasDiary:        diarySet.has(key),
    reviewCount:     reviewMap[key] ?? 0,
    onFukuX:         fukuxHandles.has(String(t.user_id)),
    xHandle:         fukuxHandles.get(String(t.user_id)) ?? null,
    featureBadges:   sanitizeBadges(t.feature_badges),
    salonId:         (t.salon_id as number | null) ?? undefined,
  };
}

// 指定 ID 群のセラピストを取得（/saved のセラピストセクション用）。
// 既存の取得ロジック（THERAPIST_SELECT・fetchScheduleMap・fetchDiarySet・buildTherapist）を流用。
export async function fetchTherapistsByIds(ids: number[]): Promise<Therapist[]> {
  if (ids.length === 0) return [];
  const supabase = createClient();
  const { data: rows } = await supabase
    .from('therapists')
    .select(THERAPIST_SELECT)
    .in('id', ids);

  const rawIds = (rows ?? []).map(t => t.id);
  const userIds = (rows ?? []).map(t => t.user_id);
  const [schedMap, diarySet, reviewMap, fukuxHandles] = await Promise.all([
    fetchScheduleMap(rawIds),
    fetchDiarySet(rawIds),
    fetchReviewCountMap(rawIds),
    fetchFukuXHandles(userIds),
  ]);
  // ★ 既定画像（第217便）。★ 本人 → 店舗 → 運営。
  return fillTherapistImages(
    supabase,
    (rows ?? []).map(t => buildTherapist(t as Record<string, unknown>, schedMap, diarySet, reviewMap, fukuxHandles)),
    { salonId: (t) => t.salonId ?? null, image: (t) => t.profileImageUrl, set: (t, url) => ({ ...t, profileImageUrl: url }) },
  );
}

// ── GridCard ──────────────────────────────────────────────────

export function GridCard({ therapist, index, showJoinDate = false, from, enableWorkingShimmer = false, showSaveButton = false, saveButtonPos = 'photo-left', largeImage = false, hideSaveOnMobile = false, hideDiaryFukuxOnMobile = false }: {
  therapist:    Therapist;
  index:        number;
  showJoinDate?: boolean;   // 新人紹介セクションのみ true（入店日を表示）
  from?:        string;     // パンくず用 ?from= パラメータ
  enableWorkingShimmer?: boolean;   // 出勤中カードの外枠を緑キラリ（schedule / imasugu下段のみ true）
  showSaveButton?: boolean;  // 保存ボタンを表示（/saved・在籍一覧）
  saveButtonPos?: 'photo-left' | 'card-right';  // 'photo-left'=/saved（写真左上）/ 'card-right'=在籍一覧（カード右上）
  largeImage?: boolean;  // 在籍セラピスト一覧（ページ／タブ）のみ true：写真を幅×1.25・高さ×1.5に拡大
  hideSaveOnMobile?: boolean;  // スマホ(<640px)でのみ保存ボタンを隠す（sm以上は表示）。サロン詳細の在籍一覧セクション用。
  hideDiaryFukuxOnMobile?: boolean;  // スマホ(<640px)でのみ写メ日記＋fukuXバッジを隠す（sm以上は表示）。今すぐ下段の本日出勤用。
}) {
  const grad = GRADS[index % GRADS.length];
  const sym  = SYMS[index % SYMS.length];
  const router = useRouter();
  const [ss, setSS] = useState<StatusResult | null>(null);
  useEffect(() => { setSS(getScheduleStatus(therapist.today)); }, [therapist.today]);

  const displayHours = buildDisplayHours(therapist.today.start_time, therapist.today.end_time);
  const bodySizes    = formatBodySizes(therapist.bodyType);
  // 出勤中バッジと同一条件（status==='onDuty'）。enableWorkingShimmer の時だけ外枠を緑キラリ。
  const working = enableWorkingShimmer && ss?.status === 'onDuty';

  // 「名前(年齢) 出勤バッジ 出勤時間」を1行に並べる。行が溢れるカードだけ名前＋年齢の
  // フォントを縮めて1行に収める（短いカードは元サイズ維持＝一律縮小しない）。
  const nameRowRef  = useRef<HTMLDivElement>(null);
  const nameWrapRef = useRef<HTMLSpanElement>(null);
  useIsomorphicLayoutEffect(() => {
    const row = nameRowRef.current, nameWrap = nameWrapRef.current;
    if (!row || !nameWrap) return;
    const fit = () => {
      nameWrap.style.fontSize = '';                 // まず基準サイズに戻して計測
      if (row.scrollWidth <= row.clientWidth + 1) return; // 収まる→そのまま
      const base = parseFloat(getComputedStyle(nameWrap).fontSize) || 12;
      const factor = Math.max(0.7, row.clientWidth / row.scrollWidth);
      nameWrap.style.fontSize = `${base * factor}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(row);
    return () => ro.disconnect();
  }, [therapist.name, therapist.age, displayHours, ss]);

  const card = (
    // ★ 大カードの高さは min-h（最低168px・中身が多いときだけ伸びる）。2026-08-19 修正。
    //   週間出勤ページのカードで「バッジ2行＋口コミ＋写メ日記」が全部載ると中身が168pxを超え、
    //   バッジの2行目が半分切れるバグが出た（WeeklySchedule.tsx のコメント参照）。
    //   このカードは今の中身なら168pxに収まっている（実測済み）が、同じ構造なので
    //   将来の行追加で同じ事故にならないよう先に min-h へ揃えておく。
    //   ★ 小カード（h-28）は据え置き。今すぐ・保存の横スクロールで高さが揃っている前提のため。
    <CardLink
      href={from ? `/therapist/${therapist.id}?from=${from}` : `/therapist/${therapist.id}`}
      className={`text-left w-full border border-pink-50 bg-white shadow-sm flex ${largeImage ? 'min-h-[168px]' : 'h-28'} overflow-hidden hover:border-pink-200 hover:shadow-md transition-all duration-200${working ? ' therapist-working-shimmer' : ''}`}
    >
      <div className={`relative ${largeImage ? 'w-[140px]' : 'w-28'} bg-gradient-to-br ${grad} flex items-center justify-center flex-shrink-0 overflow-hidden`}>
        {therapist.profileImageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={therapist.profileImageUrl}
            alt={therapist.name}
            loading="lazy"
            decoding="async"
            className="absolute inset-0 w-full h-full object-cover"
          />
        ) : (
          <>
            <div className="w-14 h-14 rounded-full bg-white/30 flex items-center justify-center text-white font-bold text-xl">
              {therapist.name.charAt(0)}
            </div>
            <span className="absolute bottom-1 right-2 text-white/40 text-sm">{sym}</span>
          </>
        )}
        {/* 今すぐバッジ（写真右上オーバーレイ）。表示条件は従来どおり今すぐフラグの子のみ。 */}
        {isImasuguLiveCamel(therapist) && (
          <span className="absolute top-1.5 right-1.5 z-10" style={{ background: 'linear-gradient(to right, #ec4899, #f97316)', color: 'white', fontSize: '10px', fontWeight: 700, padding: '2px 6px', borderRadius: '20px', whiteSpace: 'nowrap' }}>
            今すぐ
          </span>
        )}
        {/* NEWバッジ（写真左下オーバーレイ）。表示条件は新規60日以内の子のみ（判定は lib/newFace.ts の1本）。 */}
        {isNewFaceActive(therapist.isNewFace, therapist.newFaceSince) && (
          <NewBadge className="absolute bottom-1.5 left-1.5 z-10" />
        )}
      </div>
      <div className="pt-1.5 px-3 pb-3 flex-1 flex flex-col justify-between min-w-0 text-xs">
        <div>
          {largeImage ? (
            /* 大カード（在籍一覧・新人紹介）：1行目=名前（左端に保存ボタンを重ねる）/2行目=身長スリーサイズ/3行目=出勤バッジ＋出勤時間 */
            <>
              <div ref={nameRowRef} className={`flex items-center gap-1.5 mb-0.5 flex-nowrap min-w-0 overflow-hidden${showSaveButton ? ' pr-8' : ''}`}>
                <span ref={nameWrapRef} className="flex items-baseline gap-1 flex-shrink-0 text-[13px]">
                  <span className="font-bold text-slate-900 whitespace-nowrap">{therapist.name}</span>
                  {therapist.age && <span className="text-[0.9em] text-slate-500 whitespace-nowrap">({therapist.age})</span>}
                </span>
              </div>
              {/* 2行目：身長・スリーサイズのみ */}
              {bodySizes && (
                <div className="mb-0.5 min-w-0">
                  <span className="block text-slate-500 truncate min-w-0" style={{ fontSize: '13px' }}>{bodySizes}</span>
                </div>
              )}
              {/* 3行目：出勤中バッジ＋右隣りに出勤時間 */}
              {ss && (
                <div className="flex items-center gap-1.5 mb-1 min-w-0 flex-nowrap overflow-hidden">
                  <span className={`inline-flex items-center flex-shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded-full ${ss.badgeCls}`}>{ss.label}</span>
                  {ss.status !== 'off' && (
                    <span className="flex-shrink-0 text-[11px] text-pink-500 font-medium whitespace-nowrap">{displayHours || therapist.workHours || '—'}</span>
                  )}
                </div>
              )}
            </>
          ) : (
            /* 小カード（今すぐ・保存など）：従来どおり名前行に出勤バッジ・時間を同居させて縦を詰める */
            <>
              <div ref={nameRowRef} className="flex items-center gap-1.5 mb-0.5 flex-nowrap min-w-0 overflow-hidden">
                <span ref={nameWrapRef} className="flex items-baseline gap-1 flex-shrink-0">
                  <span className="font-bold text-slate-900 whitespace-nowrap">{therapist.name}</span>
                  {therapist.age && <span className="text-[0.9em] text-slate-500 whitespace-nowrap">({therapist.age})</span>}
                </span>
                {ss && (
                  <span className={`hidden md:inline-flex items-center flex-shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded-full ${ss.badgeCls}`}>
                    {ss.label}
                  </span>
                )}
                {ss && ss.status !== 'off' && (
                  <span className="flex-shrink-0 text-[10px] text-pink-500 font-medium whitespace-nowrap">
                    {displayHours || therapist.workHours || '—'}
                  </span>
                )}
                {ss && (
                  <span className={`md:hidden inline-flex items-center flex-shrink-0 text-[9px] font-bold px-1.5 py-0.5 rounded-full ${ss.badgeCls}`}>
                    {ss.label}
                  </span>
                )}
              </div>
              {bodySizes && (
                <div className="flex items-center gap-1.5 mb-0.5 min-w-0">
                  <span className="text-slate-500 truncate min-w-0" style={{ fontSize: '12px' }}>
                    {bodySizes}
                  </span>
                </div>
              )}
            </>
          )}
          <FeatureBadges badges={therapist.featureBadges} className="mb-1" />
          {/* 口コミ件数（承認済みが1件以上のときのみ・特徴バッジの下） */}
          {therapist.reviewCount > 0 && (
            <p className="mb-1 text-[11px] font-bold text-pink-600">口コミ{therapist.reviewCount}件</p>
          )}
          {showJoinDate && isNewFaceActive(therapist.isNewFace, therapist.newFaceSince) && therapist.newFaceSince && (
            <p className="mb-0.5" style={{ fontSize: '12px', color: '#15803d' }}>
              {formatJoinDate(therapist.newFaceSince)}
            </p>
          )}
          {/* 写メ日記バッジ（日記が1件以上ある子のみ）。カード全体は /therapist/[id] へのリンクのため、
              ここは preventDefault + stopPropagation で日記一覧ページへ遷移させる。 */}
          {/* 写メ日記バッジ＋fukuX利用中アイコン（写メ日記の右横にfukuXマーク）。どちらか一方でも表示。 */}
          {(therapist.hasDiary || therapist.onFukuX) && (
            <div className={`${hideDiaryFukuxOnMobile ? 'hidden sm:flex' : 'flex'} items-center gap-1.5 mb-1`}>
              {therapist.hasDiary && (
                <span
                  role="link"
                  tabIndex={0}
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.push(`/therapist/${therapist.id}/diary`); }}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); router.push(`/therapist/${therapist.id}/diary`); } }}
                  className="inline-flex items-center gap-1 rounded-md border border-pink-500 text-pink-600 font-bold hover:bg-pink-50 transition-colors cursor-pointer flex-shrink-0 whitespace-nowrap"
                  style={{ fontSize: '11px', padding: '3px 9px' }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0">
                    <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                    <circle cx="12" cy="13" r="3" />
                  </svg>
                  写メ日記
                </span>
              )}
              {therapist.onFukuX && therapist.xHandle && (
                <span
                  role="link"
                  tabIndex={0}
                  onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.push(`/x/u/${encodeURIComponent(therapist.xHandle!)}`); }}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); router.push(`/x/u/${encodeURIComponent(therapist.xHandle!)}`); } }}
                  className="inline-flex items-center gap-1 rounded-md border border-blue-500 text-blue-600 font-bold hover:bg-blue-50 transition-colors cursor-pointer flex-shrink-0 whitespace-nowrap"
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
          <p className="text-[10px] text-slate-500 line-clamp-2 leading-relaxed break-all">
            {therapist.comment}
          </p>
          {therapist.catchphrase && (
            <p className="mt-1 whitespace-nowrap overflow-hidden text-ellipsis font-bold text-slate-600 leading-tight text-[11.5px]">
              {therapist.catchphrase}
            </p>
          )}
        </div>
      </div>
    </CardLink>
  );

  if (!showSaveButton) return card;

  // 保存ボタンは Link の外側に重ねる（anchor 内の button ネストとスパークのクリップを避ける）。
  // photo-left=/saved（写真左上・出勤バッジと干渉しない） / card-right=在籍一覧（カード右下・スリーサイズ切れ対策で右上から移動）。
  // largeImage（在籍一覧・新人紹介）は保存ボタンを名前行の右端（カード右上）に重ねる。
  const posClass = largeImage
    ? 'top-3 right-3'
    : saveButtonPos === 'card-right' ? 'bottom-2 right-2' : 'top-1.5 left-1.5';
  return (
    <div className="relative">
      {card}
      <div className={`absolute ${posClass} z-20${hideSaveOnMobile ? ' hidden sm:block' : ''}`}>
        <SaveButton
          kind="therapist"
          item={{ id: Number(therapist.id), name: therapist.name, salonId: therapist.salonId ?? 0 }}
          size={30}
          variant="sakura"
        />
      </div>
    </div>
  );
}

// ── MiniCard（トップページの個別サロンカード内セラピストカードと同レイアウト） ──
// 横スクロール用の縦長カード（写真背景＋名前/年齢/出勤時間オーバーレイ＋各バッジ）。

function MiniCard({ therapist, index, fill = false }: { therapist: Therapist; index: number; fill?: boolean }) {
  const grad = GRADS[index % GRADS.length];
  // fill: カルーセル用の大きい表示。文字・バッジも比例して大きくする。
  const badgeCls = fill
    ? 'absolute top-2.5 right-2.5 text-[12px] font-bold px-2 py-1 rounded-full'
    : 'absolute top-1.5 right-1.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full';
  const [ss, setSS] = useState<StatusResult | null>(null);
  useEffect(() => { setSS(getScheduleStatus(therapist.today)); }, [therapist.today]);

  const displayHours = buildDisplayHours(therapist.today.start_time, therapist.today.end_time);
  const availableNow = isImasuguLiveCamel(therapist);
  // 3サイズ（例: T164 B87(D) W54 H85）。GridCard と同じ整形を使う。
  // カルーセル（fill）のときだけ出す。PCの小さいカードは従来どおり名前・時間・キャッチのみ。
  const bodySizes = formatBodySizes(therapist.bodyType);

  return (
    <CardLink
      href={`/therapist/${therapist.id}`}
      className={`relative overflow-hidden shadow-md transition-all duration-300 ${fill ? 'block w-full h-full' : 'flex-shrink-0 w-[105px] h-[153px] md:w-[150px] md:h-56 hover:-translate-y-1 hover:shadow-xl'}`}
    >
      {/* background */}
      {therapist.profileImageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={therapist.profileImageUrl} alt={therapist.name} loading="lazy" decoding="async" className="absolute inset-0 w-full h-full object-cover" />
      ) : (
        <div className={`absolute inset-0 bg-gradient-to-br ${grad} flex items-center justify-center`}>
          <span className="text-white/30 font-bold text-3xl">{therapist.name.charAt(0)}</span>
        </div>
      )}

      {/* bottom gradient overlay */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/40 via-black/10 to-transparent" />

      {/* 今すぐバッジ — top left */}
      {availableNow && (
        <span className={fill ? 'absolute top-2.5 left-2.5 text-[15px]' : 'absolute top-1.5 left-1.5 text-[11px]'} style={{ background: 'linear-gradient(to right, #ec4899, #f97316)', color: 'white', fontWeight: 700, padding: '2px 8px', borderRadius: '20px' }}>
          今すぐ
        </span>
      )}

      {/* duty status badge — top right */}
      {ss?.status === 'onDuty' && (
        <span className={`${badgeCls} bg-white text-emerald-500 border border-emerald-100 animate-pulse`}>
          出勤中
        </span>
      )}
      {ss?.status === 'before' && (
        <span className={`${badgeCls} bg-white/90 text-blue-500 border border-blue-100`}>
          出勤予定
        </span>
      )}
      {ss?.status === 'after' && (
        <span className={`${badgeCls} bg-white/90 text-slate-400 border border-slate-200`}>
          受付終了
        </span>
      )}

      {/* text overlay */}
      <div className={`absolute bottom-0 left-0 right-0 text-white ${fill ? 'p-3 text-center' : 'p-2'}`}>
        {isNewFaceActive(therapist.isNewFace, therapist.newFaceSince) && (
          <div className={`mb-0.5 ${fill ? 'flex justify-center' : ''}`}><NewBadge /></div>
        )}
        <div className={`flex items-center gap-1 min-w-0 ${fill ? 'justify-center' : ''}`}>
          <p className={`font-bold leading-tight drop-shadow line-clamp-1 min-w-0 ${fill ? 'text-[17px]' : 'text-[11px]'}`}>{therapist.name}</p>
          {therapist.age && (
            <span className={`font-bold leading-tight drop-shadow flex-shrink-0 ${fill ? 'text-[17px]' : 'text-[11px]'}`}>（{therapist.age}）</span>
          )}
        </div>
        {fill && bodySizes && (
          <p className="text-[14px] text-white/85 leading-tight drop-shadow mt-0.5 whitespace-nowrap overflow-hidden text-ellipsis" style={{ fontVariantNumeric: 'tabular-nums' }}>{bodySizes}</p>
        )}
        {(ss?.status === 'onDuty' || ss?.status === 'before') && (displayHours || therapist.workHours) && (
          <p className={`text-pink-200 font-medium mt-0.5 text-center whitespace-nowrap ${fill ? 'text-[19px]' : 'text-[13px]'}`}>{displayHours || therapist.workHours}</p>
        )}
        {therapist.catchphrase && (
          <p className={`font-bold leading-tight drop-shadow whitespace-nowrap overflow-hidden text-ellipsis mt-0.5 ${fill ? 'text-[16px]' : 'text-[11.5px]'}`}>{therapist.catchphrase}</p>
        )}
      </div>
    </CardLink>
  );
}

// ── ViewAllCard（PCの横スクロール末尾の「全部見る」カード。クリックで遷移） ──
// ★ 第35便: スマホのカルーセルからは外した（ヘッダー右上に「全部見る」があり重複のため）。
//   使うのは PC の横スクロールのみなので fill（カード全面に広げる）対応も畳んだ。

// ★ imageUrl（第218便）: /admin「セラピスト共通画像設定」の「一覧を見る」カードの画像。★ あれば画像だけ（文字は重ねない）。角は直角。
function ViewAllCard({ href, imageUrl = null }: { href: string; imageUrl?: string | null }) {
  return (
    <CardLink
      href={href}
      className={`relative rounded-none overflow-hidden ${imageUrl ? 'bg-slate-100' : 'border border-pink-200 bg-gradient-to-b from-pink-50 to-fuchsia-100 hover:from-pink-100 hover:to-fuchsia-200'} flex flex-col items-center justify-center gap-2 transition-colors shadow-sm flex-shrink-0 w-[105px] h-[153px] md:w-[150px] md:h-56`}
    >
      {imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imageUrl} alt="全部見る" className="absolute inset-0 w-full h-full object-cover" />
      ) : (
        <>
          <div className="rounded-full bg-white/70 flex items-center justify-center shadow-sm w-10 h-10">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="text-pink-500">
              <path d="M5 12h14M12 5l7 7-7 7" />
            </svg>
          </div>
          <p className="font-bold text-pink-600 text-center leading-snug text-[12px]">全部見る</p>
        </>
      )}
    </CardLink>
  );
}

// ── TodayCardCarousel（スマホ用センターモード・第34便）────────────────────
// 個別セラピストページの画像スライダー（TherapistImageSlider）と同じ考え方を
// セラピストカードに移植したもの。中央のカードを大きく出し、前後を左右に見切れさせる。
// サムネイルは付けない（オーナー指定）。スワイプ・見切れカードのタップ・矢印で切替。
// 高さは幅から自動で決まる: 中央カード=幅90%、カードの縦横比 105:153 → 全体 1000:1311。
// PC（md以上）は従来どおりの横スクロールを使うので、ここは md:hidden。
// ★ moreHref / moreImageUrl（第218便・2026-09-08・カッキーさんの指示）:
//   末尾に「一覧を見る」の画像カードを1枚足す（★ 押すと週間出勤 /salon/[id]/schedule へ）。
//   ★ 第35便で外した「全部見る」の復活だが、★ 画像が /admin に置かれているときだけ出す（無ければ第35便のまま）。
function TodayCardCarousel({ list, moreHref, moreImageUrl = null }: { list: Therapist[]; moreHref: string; moreImageUrl?: string | null }) {
  const [idx, setIdx] = useState(0);
  const dragStartX = useRef<number | null>(null);
  const hasMore = Boolean(moreImageUrl);
  const slides = list.length + (hasMore ? 1 : 0);

  const go = (delta: number) => setIdx((prev) => (prev + delta + slides) % slides);

  const onPointerDown = (e: React.PointerEvent) => { dragStartX.current = e.clientX; };
  const onPointerUp = (e: React.PointerEvent) => {
    if (dragStartX.current === null) return;
    const dx = e.clientX - dragStartX.current;
    dragStartX.current = null;
    if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1); // 左へスワイプ＝次、右へ＝前
  };

  return (
    <div
      className="relative w-full overflow-hidden select-none touch-pan-y md:hidden"
      style={{ aspectRatio: '1000 / 1311' }}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerLeave={() => (dragStartX.current = null)}
    >
      {Array.from({ length: slides }, (_, i) => {
        // 円環状の最短オフセット（端と端をつなげて自然に回す）
        let offset = i - idx;
        if (offset > slides / 2) offset -= slides;
        if (offset < -slides / 2) offset += slides;
        const isActive = offset === 0;
        const visible = Math.abs(offset) <= 1; // 中央と左右1枚だけ描く

        return (
          <div
            key={i}
            // 見切れカードを押したときは遷移させず、そのカードを中央へ持ってくる
            onClickCapture={(e) => {
              if (!isActive) { e.preventDefault(); e.stopPropagation(); setIdx(i); }
            }}
            className={`absolute top-0 left-1/2 h-full w-[90%] transition-all duration-300 ease-out ${isActive ? 'z-20' : 'z-10 cursor-pointer'}`}
            style={{
              transform: `translateX(calc(-50% + ${offset * 100}%)) scale(${isActive ? 1 : 0.82})`,
              // 縮小の基点を中央側の端に固定し、見切れ部分が痩せて消えないようにする
              transformOrigin: isActive ? 'center' : offset < 0 ? 'right center' : 'left center',
              opacity: visible ? (isActive ? 1 : 0.6) : 0,
              pointerEvents: visible ? 'auto' : 'none',
            }}
          >
            {i < list.length ? (
              <MiniCard therapist={list[i]} index={i} fill />
            ) : (
              // ★ 末尾「一覧を見る」（画像だけ・角は直角・週間出勤へ）
              <CardLink href={moreHref} className="block w-full h-full rounded-none overflow-hidden shadow-md bg-slate-100">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={moreImageUrl ?? ''} alt="一覧を見る" className="w-full h-full object-cover" />
              </CardLink>
            )}
          </div>
        );
      })}

      {/* ★ 第35便: 1枚しか無いときは押しても動かないので矢印を出さない */}
      {slides > 1 && (
        <>
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label="前のセラピスト"
            className="absolute left-2 top-1/2 -translate-y-1/2 z-30 w-8 h-8 rounded-full bg-black/40 text-white flex items-center justify-center hover:bg-black/60 transition-colors"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M15 18l-6-6 6-6" /></svg>
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            aria-label="次のセラピスト"
            className="absolute right-2 top-1/2 -translate-y-1/2 z-30 w-8 h-8 rounded-full bg-black/40 text-white flex items-center justify-center hover:bg-black/60 transition-colors"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M9 18l6-6-6-6" /></svg>
          </button>
        </>
      )}
    </div>
  );
}

// ── SalonTherapists (出勤中のみ) ───────────────────────────────

export function SalonTherapists({ salonId }: { salonId: number }) {
  const [list, setList] = useState<Therapist[]>([]);
  // ★ 末尾「全部見る」カードの画像（第218便・TOPの「一覧を見る」と同じ1枚）。
  const [moreImageUrl, setMoreImageUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    fetchSiteImage(createClient(), LIST_MORE_CARD_KEY).then((u) => { if (active) setMoreImageUrl(u); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const rows = await loadSalonRows(salonId); // ★ 第2209便: 同じページの部品どうしで1回にまとめる

      const rawIds = (rows ?? []).map(t => t.id);
      const userIds = (rows ?? []).map(t => t.user_id);
      const [schedMap, diarySet, reviewMap, fukuxHandles] = await Promise.all([
        fetchScheduleMap(rawIds),
        fetchDiarySet(rawIds),
        fetchReviewCountMap(rawIds),
        fetchFukuXHandles(userIds),
      ]);

      const mapped: Therapist[] = (rows ?? []).map(t => {
        const key = String(t.id);
        const todaySchedule = schedMap[key] ?? { is_active: false, start_time: null, end_time: null };
        return {
          id:              key,
          name:            (t.name as string) ?? '',
          workHours:       (t.work_hours as string) ?? '',
          area:            (t.area as string) ?? '',
          comment:         (t.comment as string) ?? '',
          catchphrase: (t.catchphrase as string) ?? '',
          profileImageUrl: (t.profile_image_url as string | null) ?? null,
          today:           todaySchedule,
          isAvailableNow:  Boolean(t.is_available_now),
          availableUntil:  (t.available_until as string | null) ?? null,
          isAvailableNowCast: Boolean(t.is_available_now_cast),
          availableUntilCast: (t.available_until_cast as string | null) ?? null,
          isAvailableNowImport: Boolean(t.is_available_now_import),
          availableUntilImport: (t.available_until_import as string | null) ?? null,
          isNewFace:       Boolean(t.is_new_face),
          newFaceSince:    (t.new_face_since as string | null) ?? null,
          bodyType:        (t.body_type as string | null) ?? null,
          age:             (t.age as string | null) ?? null,
          hasDiary:        diarySet.has(key),
          reviewCount:     reviewMap[key] ?? 0,
          onFukuX:         fukuxHandles.has(String(t.user_id)),
          xHandle:         fukuxHandles.get(String(t.user_id)) ?? null,
          featureBadges:   sanitizeBadges(t.feature_badges),
        };
      });

      // 表示順: 1.今すぐ → 2.出勤中・出勤予定(開始時間が早い順) → 3.受付終了 → 4.お休み
      // ★ 出勤状況（dutyRank）を最優先。同じ状況の中では写真ありを先に出す
      //   （写真なしのイニシャル代替カードが先頭に並ぶと見栄えが悪いため・2026-08-22）。
      const availableNowActive = (t: Therapist) => isImasuguLiveCamel(t);
      // ★ 既定画像（第217便）は【並べ替えの前】に当てる（2026-09-08・カッキーさんの判断）: 既定画像がある子は「写真あり」扱い。
      const FILL = { salonId: () => salonId, image: (t: Therapist) => t.profileImageUrl, set: (t: Therapist, url: string | null) => ({ ...t, profileImageUrl: url }) };
      const filled = await fillTherapistImages(supabase, mapped, FILL);
      const sorted = [...filled].sort((a, b) => {
        const ra = dutyRank(a), rb = dutyRank(b);
        if (ra !== rb) return ra - rb;
        const pa = photoRank(a), pb = photoRank(b);
        if (pa !== pb) return pa - pb;
        return sameRankOrder(ra, a, b);
      });
      // 「本日出勤」ブロックは 今すぐ / 出勤中・出勤予定 / 受付終了 を表示。
      // 受付終了になっても非表示にせずカードを出し続ける。お休み(off)のみ除外。
      const visible = sorted.filter(t => availableNowActive(t) || getScheduleStatus(t.today).status !== 'off');
      // 横スクロール表示。最大7人まで（8枚目は「一覧を見る」カードで週間出勤予定へ）
      setList(visible.slice(0, 7));
    })();
  }, [salonId]);

  if (list.length === 0) return (
    <div className="text-center py-8 text-xs text-slate-400 border border-dashed border-pink-100 rounded-2xl bg-pink-50/10">
      只今、案内可能なセラピストはおりません ✿
    </div>
  );
  return (
    <>
      {/* スマホ: センターモードのカルーセル（第34便） */}
      <TodayCardCarousel list={list} moreHref={`/salon/${salonId}/schedule`} moreImageUrl={moreImageUrl} />
      {/* PC: 従来どおりの横スクロール（見た目は変更なし） */}
      <div className="hidden md:flex gap-[3px] overflow-x-auto pb-2 scrollbar-pink">
        {list.map((t, i) => (
          <MiniCard key={t.id} therapist={t} index={i} />
        ))}
        <ViewAllCard href={`/salon/${salonId}/schedule`} imageUrl={moreImageUrl} />
      </div>
    </>
  );
}

// ── SalonOnDutyExcludingNow（本日出勤のうち「今すぐ」を除いた残り。/imasugu 下段用） ──
// 既存 SalonTherapists の取得・今すぐ判定・並び順ロジックを流用。
//   表示対象: 本日出勤(off以外) かつ 今すぐ以外（今すぐの子は上段の大カードで表示するため除外）。
//   並び順  : 出勤中・出勤予定(開始時間順) → 受付終了。0名なら null（セクションごと非表示）。
export function SalonOnDutyExcludingNow({ salonId, theme }: { salonId: number; theme: SalonTheme }) {
  // null = 取得前 / [] = 該当0人。どちらもセクションを描画しない。
  const [list, setList] = useState<Therapist[] | null>(null);

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const rows = await loadSalonRows(salonId); // ★ 第2209便: 同じページの部品どうしで1回にまとめる

      const rawIds = (rows ?? []).map(t => t.id);
      const userIds = (rows ?? []).map(t => t.user_id);
      const [schedMap, diarySet, reviewMap, fukuxHandles] = await Promise.all([
        fetchScheduleMap(rawIds),
        fetchDiarySet(rawIds),
        fetchReviewCountMap(rawIds),
        fetchFukuXHandles(userIds),
      ]);

      const mapped: Therapist[] = (rows ?? []).map(t => {
        const key = String(t.id);
        const todaySchedule = schedMap[key] ?? { is_active: false, start_time: null, end_time: null };
        return {
          id:              key,
          name:            (t.name as string) ?? '',
          workHours:       (t.work_hours as string) ?? '',
          area:            (t.area as string) ?? '',
          comment:         (t.comment as string) ?? '',
          catchphrase: (t.catchphrase as string) ?? '',
          profileImageUrl: (t.profile_image_url as string | null) ?? null,
          today:           todaySchedule,
          isAvailableNow:  Boolean(t.is_available_now),
          availableUntil:  (t.available_until as string | null) ?? null,
          isAvailableNowCast: Boolean(t.is_available_now_cast),
          availableUntilCast: (t.available_until_cast as string | null) ?? null,
          isAvailableNowImport: Boolean(t.is_available_now_import),
          availableUntilImport: (t.available_until_import as string | null) ?? null,
          isNewFace:       Boolean(t.is_new_face),
          newFaceSince:    (t.new_face_since as string | null) ?? null,
          bodyType:        (t.body_type as string | null) ?? null,
          age:             (t.age as string | null) ?? null,
          hasDiary:        diarySet.has(key),
          reviewCount:     reviewMap[key] ?? 0,
          onFukuX:         fukuxHandles.has(String(t.user_id)),
          xHandle:         fukuxHandles.get(String(t.user_id)) ?? null,
          featureBadges:   sanitizeBadges(t.feature_badges),
          salonId,  // 保存ボタン用（このサロンに在籍）
        };
      });

      // 既存「本日出勤」と同じ並び順ロジックを流用。
      const availableNowActive = (t: Therapist) => isImasuguLiveCamel(t);
      const rank = (t: Therapist): number => {
        if (availableNowActive(t)) return 0;
        const s = getScheduleStatus(t.today).status;
        if (s === 'onDuty' || s === 'before') return 1;
        if (s === 'after') return 2;
        return 3; // off（お休み）
      };
      // ★ 既定画像（第217便）は【並べ替えの前】に当てる（2026-09-08・カッキーさんの判断）: 既定画像がある子は「写真あり」扱い。
      const FILL = { salonId: () => salonId, image: (t: Therapist) => t.profileImageUrl, set: (t: Therapist, url: string | null) => ({ ...t, profileImageUrl: url }) };
      const filled = await fillTherapistImages(supabase, mapped, FILL);
      const sorted = [...filled].sort((a, b) => {
        const ra = rank(a), rb = rank(b);
        if (ra !== rb) return ra - rb;
        // 同じ出勤状況なら写真ありを先に（2026-08-22）。
        const pa = photoRank(a), pb = photoRank(b);
        if (pa !== pb) return pa - pb;
        // 今すぐ（rank 0）同士は残り時間少ない順（有効期限昇順）。
        if (ra === 0) return imasuguUntilCamel(a) - imasuguUntilCamel(b);
        if (ra === 1) {
          const sa = a.today.start_time ?? '99:99';
          const sb = b.today.start_time ?? '99:99';
          return sa.localeCompare(sb);
        }
        return 0;
      });
      // 本日出勤(off以外) かつ 今すぐ以外。今すぐの子は上段の大カードに表示するため重複除外。
      const visible = sorted.filter(t =>
        getScheduleStatus(t.today).status !== 'off' && !availableNowActive(t)
      );
      setList(visible);
    })();
  }, [salonId]);

  if (!list || list.length === 0) return null;

  return (
    <div className="mt-8 rounded-3xl p-5 border shadow-sm" style={{ backgroundColor: theme.card, borderColor: theme.cardBorder }}>
      <div className="flex items-center gap-2 mb-4">
        <span className="text-lg">💖</span>
        <h2 className="text-base font-bold" style={{ color: theme.heading }}>本日出勤のセラピスト</h2>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {list.map((t, i) => (
          <GridCard key={t.id} therapist={t} index={i} enableWorkingShimmer largeImage hideDiaryFukuxOnMobile />
        ))}
      </div>
    </div>
  );
}

// ── SalonAllTherapists (全員表示) ──────────────────────────────

// initialList: サーバー（page）が ISR で取得済みのリストを受け取る場合に渡す。
// 渡された場合は自己フェッチせず、そのまま初期stateとして描画する＝初期HTMLに
// <a href="/therapist/[id]"> が載り、クローラがセラピスト詳細へ辿れるようになる。
// （未指定なら従来どおりクライアントで取得。既存の呼び出し箇所は変更不要）
export function SalonAllTherapists({ salonId, limit, from, showSaveButton = false, singleColumn = false, hideSaveOnMobile = false, initialList, initialCards }: { salonId: number; limit?: number; from?: string; showSaveButton?: boolean; singleColumn?: boolean; hideSaveOnMobile?: boolean; initialList?: Therapist[]; initialCards?: number }) {
  const hasInitial = Array.isArray(initialList);
  // ★ 第1556便: サーバー側（fetchSalonTherapists）の並びをそのまま使う。
  //   ここで sortSalonTherapists を通し直すと、コネックエフの並び（第1555便）が出勤状況の順に崩れていたため。
  const [list, setList] = useState<Therapist[]>(initialList ?? []);
  // ★ 第1579便: 在籍が多いお店（最大157人）は、カードを全員分描くと HTML が 500〜670KB になり
  //   「検出 - インデックス未登録」の原因になっていた。最初の initialCards 人だけカードで描き、
  //   「続きを見る」を押すと残りもカードで出す。
  //   ★ 第1580便（カッキーさん）: 残りの名前リンクの並びはレイアウト的にダメ→ボタンだけにした。
  //     31人目以降の /therapist/[id] へのリンクは初期HTMLに載らない（sitemap・店舗の他ページからは辿れる）。
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (hasInitial) return;  // サーバー取得済み。二重フェッチしない。
    (async () => {
      const supabase = createClient();
      const rows = await loadSalonRows(salonId); // ★ 第2209便: 同じページの部品どうしで1回にまとめる

      const rawIds = (rows ?? []).map(t => t.id);
      const userIds = (rows ?? []).map(t => t.user_id);
      const [schedMap, diarySet, reviewMap, fukuxHandles] = await Promise.all([
        fetchScheduleMap(rawIds),
        fetchDiarySet(rawIds),
        fetchReviewCountMap(rawIds),
        fetchFukuXHandles(userIds),
      ]);

      const mapped: Therapist[] = (rows ?? []).map(t => ({
        id:              String(t.id),
        name:            (t.name as string) ?? '',
        workHours:       (t.work_hours as string) ?? '',
        area:            (t.area as string) ?? '',
        comment:         (t.comment as string) ?? '',
        catchphrase: (t.catchphrase as string) ?? '',
        profileImageUrl: (t.profile_image_url as string | null) ?? null,
        today:           schedMap[String(t.id)] ?? { is_active: false, start_time: null, end_time: null },
        isAvailableNow:  Boolean(t.is_available_now),
        availableUntil:  (t.available_until as string | null) ?? null,
        isAvailableNowCast: Boolean(t.is_available_now_cast),
        availableUntilCast: (t.available_until_cast as string | null) ?? null,
        isAvailableNowImport: Boolean(t.is_available_now_import),
        availableUntilImport: (t.available_until_import as string | null) ?? null,
        isNewFace:       Boolean(t.is_new_face),
        newFaceSince:    (t.new_face_since as string | null) ?? null,
        bodyType:        (t.body_type as string | null) ?? null,
        age:             (t.age as string | null) ?? null,
        hasDiary:        diarySet.has(String(t.id)),
        reviewCount:     reviewMap[String(t.id)] ?? 0,
        onFukuX:         fukuxHandles.has(String(t.user_id)),
        xHandle:         fukuxHandles.get(String(t.user_id)) ?? null,
        featureBadges:   sanitizeBadges(t.feature_badges),
        salonId,  // 保存ボタン用（このサロンに在籍）
      }));

      // 写真あり優先 → 出勤状況の順（sortSalonTherapists）。
      // サーバー取得（lib/salonTherapists.ts）と同じ並びに揃える。
      // ★ 既定画像（第217便）は【並べ替えの前】に当てる（2026-09-08・カッキーさんの判断）:
      //   既定画像がある子は「写真あり」扱い＝出勤順だけで並ぶ。★ 既定画像が無い環境では今までどおり後ろ。
      const FILL = { salonId: () => salonId, image: (t: Therapist) => t.profileImageUrl, set: (t: Therapist, url: string | null) => ({ ...t, profileImageUrl: url }) };
      setList(sortSalonTherapists(await fillTherapistImages(supabase, mapped, FILL)));
    })();
  }, [salonId, hasInitial]);

  if (list.length === 0) return (
    <div className="text-center py-8 text-xs text-slate-400 border border-dashed border-pink-100 rounded-2xl bg-pink-50/10">
      在籍セラピストの情報は準備中です ✿
    </div>
  );
  const shown = limit ? list.slice(0, limit) : list;
  const folded = !expanded && initialCards != null && shown.length > initialCards;
  const cards = folded ? shown.slice(0, initialCards) : shown;
  const grid = (
    // singleColumn: サロンページの「在籍セラピスト一覧」用。新人紹介と同じく常に1列で
    // カードを親幅いっぱいに広げ、情報エリアを確保する。在籍一覧ページは従来の2列。
    <div className={`grid grid-cols-1 gap-3${singleColumn ? '' : ' sm:grid-cols-2'}`}>
      {cards.map((t, i) => (
        <GridCard key={t.id} therapist={t} index={i} from={from} showSaveButton={showSaveButton} saveButtonPos="card-right" largeImage hideSaveOnMobile={hideSaveOnMobile} />
      ))}
    </div>
  );
  if (!folded) return grid;
  return (
    <>
      {grid}
      <div className="mt-5 text-center">
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="inline-flex items-center justify-center rounded-full bg-pink-500 hover:bg-pink-600 text-white font-bold shadow-sm transition-colors"
          style={{ padding: '10px 24px', fontSize: '14px' }}
        >
          続きを見る
        </button>
      </div>
    </>
  );
}

// ── SalonNewFaceTherapists (新人紹介) ──────────────────────────

export function SalonNewFaceTherapists({
  salonId,
  theme,
  header = 'card',
  maxItems = 4,
  from,
  showSaveButton = false,
  emptyMessage,
}: {
  salonId: number;
  theme: SalonTheme;
  emptyMessage?: string;     // ★ 第499便: 指定時は該当0人でも枠を出してこの文を表示（/salon/[id]/newface 用）
  header?: 'card' | 'bar';   // 'card': テーマ背景ブロック+見出し / 'bar': 緑色のタイトルバー
  maxItems?: number | null;  // number: その人数まで表示し超過時「すべて見る」/ null: 全件表示・ボタンなし
  from?: string;             // パンくず用 ?from= パラメータ
  showSaveButton?: boolean;  // 保存ボタン（カード右上）を表示
}) {
  // null = 取得前、[] = 該当0人。どちらもセクションを描画しない。
  const [list, setList] = useState<Therapist[] | null>(null);

  useEffect(() => {
    (async () => {
      const supabase = createClient();
      const rows = await loadSalonRows(salonId); // ★ 第2209便: 同じページの部品どうしで1回にまとめる

      const rawIds = (rows ?? []).map(t => t.id);
      const userIds = (rows ?? []).map(t => t.user_id);
      const [schedMap, diarySet, reviewMap, fukuxHandles] = await Promise.all([
        fetchScheduleMap(rawIds),
        fetchDiarySet(rawIds),
        fetchReviewCountMap(rawIds),
        fetchFukuXHandles(userIds),
      ]);

      const mapped: Therapist[] = (rows ?? []).map(t => ({
        id:              String(t.id),
        name:            (t.name as string) ?? '',
        workHours:       (t.work_hours as string) ?? '',
        area:            (t.area as string) ?? '',
        comment:         (t.comment as string) ?? '',
        catchphrase: (t.catchphrase as string) ?? '',
        profileImageUrl: (t.profile_image_url as string | null) ?? null,
        today:           schedMap[String(t.id)] ?? { is_active: false, start_time: null, end_time: null },
        isAvailableNow:  Boolean(t.is_available_now),
        availableUntil:  (t.available_until as string | null) ?? null,
        isAvailableNowCast: Boolean(t.is_available_now_cast),
        availableUntilCast: (t.available_until_cast as string | null) ?? null,
        isAvailableNowImport: Boolean(t.is_available_now_import),
        availableUntilImport: (t.available_until_import as string | null) ?? null,
        isNewFace:       Boolean(t.is_new_face),
        newFaceSince:    (t.new_face_since as string | null) ?? null,
        bodyType:        (t.body_type as string | null) ?? null,
        age:             (t.age as string | null) ?? null,
        hasDiary:        diarySet.has(String(t.id)),
        reviewCount:     reviewMap[String(t.id)] ?? 0,
        onFukuX:         fukuxHandles.has(String(t.user_id)),
        xHandle:         fukuxHandles.get(String(t.user_id)) ?? null,
        featureBadges:   sanitizeBadges(t.feature_badges),
        salonId,  // 保存ボタン用（このサロンに在籍）
      }));

      // is_new_face かつ new_face_since から60日以内のみ。new_face_since が新しい順。
      const newFaces = mapped
        .filter(t => isNewFaceActive(t.isNewFace, t.newFaceSince))
        .sort((a, b) => {
          const ta = a.newFaceSince ? new Date(a.newFaceSince).getTime() : 0;
          const tb = b.newFaceSince ? new Date(b.newFaceSince).getTime() : 0;
          return tb - ta;
        });
      // ★ 既定画像（第217便）。
      setList(await fillTherapistImages(supabase, newFaces, { salonId: () => salonId, image: (t) => t.profileImageUrl, set: (t, url) => ({ ...t, profileImageUrl: url }) }));
    })();
  }, [salonId]);

  // 該当0人（または取得前）はセクション自体を非表示
  if (!list) return null;
  if (list.length === 0) {
    if (!emptyMessage) return null;
    return (
      <div className="mt-8 rounded-3xl p-6 border shadow-sm text-center space-y-4" style={{ backgroundColor: theme.card, borderColor: theme.cardBorder }}>
        <p className="text-sm" style={{ color: theme.body }}>{emptyMessage}</p>
        <CardLink href={`/salon/${salonId}/therapists`} className="inline-block text-sm font-bold" style={{ color: '#ec4899' }}>在籍セラピスト一覧を見る ›</CardLink>
      </div>
    );
  }

  const shown = maxItems != null ? list.slice(0, maxItems) : list;
  const showAllButton = maxItems != null && list.length > maxItems;

  const cards = (
    // 新人紹介は常に1列（縦並び）。カードが親幅いっぱいに横長になり、特徴バッジが1行に収まる。
    <div className="grid grid-cols-1 gap-3">
      {shown.map((t, i) => (
        <GridCard key={t.id} therapist={t} index={i} showJoinDate from={from} showSaveButton={showSaveButton} saveButtonPos="card-right" largeImage />
      ))}
    </div>
  );

  const allButton = showAllButton && (
    <div className="mt-4 text-center">
      <CardLink
        href={`/salon/${salonId}/newface`} // ★ 第499便: 新人だけの一覧へ（前はセラピスト一覧だった）
        className="inline-flex items-center justify-center text-white shadow-sm hover:opacity-90 transition-opacity"
        style={{
          background: 'linear-gradient(to right, #ec4899, #f97316)',
          color: '#ffffff',
          borderRadius: '9999px',
          padding: '10px 24px',
          fontWeight: 600,
        }}
      >
        すべて見る
      </CardLink>
    </div>
  );

  // 緑色タイトルバー版（週間出勤予定ページ用）
  if (header === 'bar') {
    return (
      <div className="mt-8">
        <div
          className="w-full rounded-xl mb-3"
          style={{ background: '#22c55e', color: 'white', padding: '12px 24px', fontWeight: 700 }}
        >
          🌸 新人紹介
        </div>
        {cards}
        {allButton}
      </div>
    );
  }

  // テーマ背景ブロック版（個別サロンページ用）
  // ★ 2026-10-23: スマホでは左右の余白を p-5(20px)→px-2.5(10px) に詰めてカードを広げる
  //   （実機で写メ日記＋fukuX のバッジが2行に折れていたため）。sm 以上は従来どおり p-5。
  return (
    <div className="mt-8 rounded-3xl px-2.5 py-5 sm:p-5 border shadow-sm" style={{ backgroundColor: theme.card, borderColor: theme.cardBorder }}>
      <div className="flex items-center gap-2 mb-4 px-2.5 sm:px-0">
        <span className="text-lg">🌸</span>
        <h2 className="text-base font-bold" style={{ color: theme.heading }}>新人紹介</h2>
      </div>
      {cards}
      {allButton}
    </div>
  );
}
