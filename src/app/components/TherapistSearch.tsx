'use client';

// 特徴バッジ（＋エリア）でセラピストを絞り込む検索クライアント。
// - 全アクティブセラピストを取得し（非表示サロン所属・非公開は除外）、クライアントで絞り込む。
// - 特徴バッジは therapistBadges.ts の定義をそのまま利用。複数選択は AND（すべて満たす）。
// - 並びは「今すぐ → 出勤中 → その他（30分ごとシャッフル）」。カードは既存 TherapistScroller の Card を流用。
// - 条件は URL（?b=バッジA,バッジB &area=...）に同期し、共有・リロードで復元できる。
//
// SSR対応（2026-08-05）:
// - page（Server）が fetchTherapistPool で取得したリストを initialList / initialSalonAreaMap で
//   渡すと、初期HTMLに全セラピストカード（<a href="/therapist/N">）が焼き込まれる。
// - フィルタ状態は useSearchParams ではなくマウント後の window.location 読み取りで復元する。
//   useSearchParams はISR（静的）ページでは Suspense 境界までCSRフォールバックさせるため、
//   せっかくの initialList もHTMLに出なくなってしまう（＝従来「中身なしページ」だった根本原因）。
//   初期描画（SSR含む）は常に「絞り込みなし・全件」で、?b=/?area= はマウント後に適用される。
// - シャッフルseedは initialSeed（サーバー計算）を優先し、SSRとhydrationの並び不一致を防ぐ。

import { readAllRows } from '@/lib/readAllRows';
import { useEffect, useMemo, useState } from 'react';

const PAGE_STEP = 60;
import { useRouter } from 'next/navigation';
import { createClient } from '@/app/lib/supabase/client';
import { fillTherapistImages } from '@/app/lib/therapistPlaceholder';
import { getBusinessDateJST } from '@/lib/dutyStatus';
import { Card, getScheduleStatus, type TherapistItem } from '@/app/components/TherapistScroller';
import {
  sanitizeBadges,
  BADGE_CATEGORY_ORDER,
  BADGES_BY_CATEGORY,
  BADGE_CATEGORY_LABELS,
  BADGE_CATEGORY_COLORS,
  getBadgeColors,
} from '@/lib/therapistBadges';
import { isImasuguLiveCamel, imasuguUntilCamel } from '@/lib/imasugu';
import { seededShuffle, thirtyMinSeed } from '@/lib/shuffle';
import { AREA_ORDER, ALL_AREA, salonInArea, normalizeAreaKey } from '@/app/lib/areas';
import { areaLabel } from '@/app/lib/areaLabel';
import { THERAPIST_CARD_COLUMNS } from '@/lib/therapistColumns';

type SalonAreaInfo = { area: string; area2: string; dispatchType: string };

const CHIP_ACTIVE = 'bg-pink-600 text-white shadow-md shadow-pink-500/25';
const CHIP_INACTIVE =
  'border border-slate-200 bg-white text-slate-600 hover:border-pink-300 hover:text-pink-600 shadow-sm';

export function TherapistSearch({
  lockedBadges = [],
  initialList,
  initialSalonAreaMap,
  initialSeed,
}: {
  lockedBadges?: string[];
  initialList?: TherapistItem[];
  initialSalonAreaMap?: Record<number, SalonAreaInfo>;
  initialSeed?: number;
} = {}) {
  const router = useRouter();
  const hasInitial = initialList !== undefined;

  const [list, setList] = useState<TherapistItem[]>(initialList ?? []);
  const [salonAreaMap, setSalonAreaMap] = useState<Record<number, SalonAreaInfo>>(initialSalonAreaMap ?? {});
  const [loaded, setLoaded] = useState(hasInitial);
  // シャッフルseed。サーバーから渡されたものを固定で使う（SSRとhydrationで並びを一致させる）。
  const [seed] = useState<number>(() => initialSeed ?? thirtyMinSeed());

  // ── フィルタ状態（?area= / ?b=）。初期描画は常に「絞り込みなし」で、マウント後にURLから復元。 ──
  const [area, setAreaState] = useState<string>(ALL_AREA);
  const [selectedBadges, setSelectedBadges] = useState<string[]>([]);
  // ★ 第1078便: 一度に出す枚数。461人を全部 SSR すると HTML 2MB・DOM 5,000ノードになるので 60人ずつ。
  //   ★ 条件（エリア・バッジ）を変えたら先頭に戻す。★ SEO: セラピストの個別ページは sitemap と店舗ページから届く。
  const [visibleCount, setVisibleCount] = useState(PAGE_STEP);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const a = p.get('area');
    if (a) setAreaState(normalizeAreaKey(a)); // ★ 第1373便: 古いエリアの値（博多・住吉など）の付いた共有URLも、今のエリアとして開く
    const b = (p.get('b') || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (b.length) setSelectedBadges(b);
  }, []);

  // ── 全アクティブセラピスト＋所属サロン＋本日スケジュールを取得（WorkingTherapists と同じ取り方）。
  //    initialList がサーバーから渡されている場合は自己フェッチをスキップ（salonTherapists.ts と同方針）。 ──
  useEffect(() => {
    if (hasInitial) return;
    (async () => {
      const supabase = createClient();

      const { data: therapistData } = await readAllRows((lo, hi) => supabase
        .from('therapists')
        .select(THERAPIST_CARD_COLUMNS)
        .eq('salons.is_hidden', false)
        .eq('is_active', true)
        .order('id').range(lo, hi));

      const salonIds = [...new Set((therapistData ?? []).map((t) => t.salon_id as number).filter(Boolean))];

      const salonNameMap: Record<number, string> = {};
      const areaMap: Record<number, SalonAreaInfo> = {};
      if (salonIds.length > 0) {
        const { data: salonData } = await supabase
          .from('salons')
          .select('id, name, area, area2, dispatch_type')
          .in('id', salonIds);
        for (const s of salonData ?? []) {
          const sid = s.id as number;
          salonNameMap[sid] = (s.name as string) ?? '';
          areaMap[sid] = {
            area: (s.area as string) ?? '',
            area2: (s.area2 as string) ?? '',
            dispatchType: (s.dispatch_type as string) ?? 'none',
          };
        }
      }

      const rawIds = (therapistData ?? []).map((t) => t.id);
      const today = getBusinessDateJST();
      let schedRows: Array<{ therapist_id: unknown; is_active: unknown; start_time: unknown; end_time: unknown }> = [];
      if (rawIds.length > 0) {
        const { data } = await readAllRows((lo, hi) => supabase
          .from('therapist_schedules')
          .select('therapist_id, is_active, start_time, end_time')
          .in('therapist_id', rawIds)
          .eq('schedule_date', today)
          .order('therapist_id').range(lo, hi));
        schedRows = data ?? [];
      }
      const schedMap: Record<number, { is_active: boolean; start_time: string | null; end_time: string | null }> = {};
      schedRows.forEach((row) => {
        schedMap[row.therapist_id as number] = {
          is_active: Boolean(row.is_active),
          start_time: row.start_time ? String(row.start_time).slice(0, 5) : null,
          end_time: row.end_time ? String(row.end_time).slice(0, 5) : null,
        };
      });

      const mapped: TherapistItem[] = (therapistData ?? []).map((t) => ({
        id: String(t.id),
        name: (t.name as string) ?? '',
        salonId: t.salon_id as number,
        salonName: salonNameMap[t.salon_id as number] ?? '',
        workHours: (t.work_hours as string) ?? '',
        area: (t.area as string) ?? '',
        comment: (t.comment as string) ?? '',
        age: (t.age as string) ?? '',
        profileImageUrl: (t.profile_image_url as string | null) ?? null,
        today: schedMap[t.id as number] ?? { is_active: false, start_time: null, end_time: null },
        isAvailableNow: Boolean(t.is_available_now),
        availableUntil: (t.available_until as string | null) ?? null,
        isAvailableNowCast: Boolean(t.is_available_now_cast),
        availableUntilCast: (t.available_until_cast as string | null) ?? null,
        isAvailableNowImport: Boolean(t.is_available_now_import),
        availableUntilImport: (t.available_until_import as string | null) ?? null,
        isNewFace: Boolean(t.is_new_face),
        newFaceSince: (t.new_face_since as string | null) ?? null,
        featureBadges: sanitizeBadges(t.feature_badges),
      }));

      setSalonAreaMap(areaMap);
      // ★ 既定画像（第217便）。★ 本人 → 店舗 → 運営。
      setList(await fillTherapistImages(supabase, mapped, {
        salonId: (t) => t.salonId,
        image: (t) => t.profileImageUrl,
        set: (t, url) => ({ ...t, profileImageUrl: url }),
      }));
      setLoaded(true);
    })();
  }, [hasInitial]);

  // ランディングページ等で固定するバッジ（lockedBadges）＋選択中バッジを AND で合成した実効フィルタ。
  const lockedKey = lockedBadges.join('|');
  const badgeFilter = useMemo(
    () => Array.from(new Set([...lockedBadges, ...selectedBadges])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lockedKey, selectedBadges],
  );

  // フィルタ変更時は state を即時更新し、URL（?area=/?b=）にも同期する（共有・リロード用）。
  const syncUrl = (nextArea: string, nextBadges: string[]) => {
    const p = new URLSearchParams();
    if (nextArea !== ALL_AREA) p.set('area', nextArea);
    if (nextBadges.length) p.set('b', nextBadges.join(','));
    const qs = p.toString();
    router.replace(qs ? `${window.location.pathname}?${qs}` : window.location.pathname, { scroll: false });
  };
  const setArea = (a: string) => {
    setAreaState(a);
    setVisibleCount(PAGE_STEP);
    syncUrl(a, selectedBadges);
  };
  const toggleBadge = (badge: string) => {
    if (lockedBadges.includes(badge)) return; // 固定バッジは外せない
    const set = new Set(selectedBadges);
    if (set.has(badge)) set.delete(badge);
    else set.add(badge);
    const next = Array.from(set);
    setSelectedBadges(next);
    setVisibleCount(PAGE_STEP);
    syncUrl(area, next);
  };
  const resetAll = () => {
    setAreaState(ALL_AREA);
    setSelectedBadges([]);
    setVisibleCount(PAGE_STEP);
    syncUrl(ALL_AREA, []);
  };

  // ── 絞り込み＋並び替え（今すぐ → 出勤中 → その他）。 ──
  const ordered = useMemo(() => {
    const results = list.filter((t) => {
      if (badgeFilter.length && !badgeFilter.every((b) => t.featureBadges.includes(b))) return false;
      if (area !== ALL_AREA) {
        const info = salonAreaMap[t.salonId];
        if (!info || !salonInArea(info, area)) return false;
      }
      return true;
    });

    const imasugu = results
      .filter((t) => isImasuguLiveCamel(t))
      .sort((a, b) => imasuguUntilCamel(a) - imasuguUntilCamel(b));
    const onDuty = seededShuffle(
      results.filter((t) => !isImasuguLiveCamel(t) && getScheduleStatus(t.today).status === 'onDuty'),
      seed,
    );
    const usedIds = new Set([...imasugu, ...onDuty].map((t) => t.id));
    const rest = seededShuffle(results.filter((t) => !usedIds.has(t.id)), seed);
    return [...imasugu, ...onDuty, ...rest];
  }, [list, salonAreaMap, badgeFilter, area, seed]);

  const hasFilter = area !== ALL_AREA || selectedBadges.length > 0;

  return (
    <div>
      {/* ── 絞り込みパネル ── */}
      <div className="rounded-2xl border border-pink-100 bg-white shadow-sm p-4 sm:p-5 mb-6">
        {/* エリア */}
        <div className="mb-4">
          <p className="flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-2">
            エリア
          </p>
          <div className="flex flex-wrap gap-1.5">
            {AREA_ORDER.map((a) => {
              const active = area === a;
              return (
                <button
                  key={a}
                  type="button"
                  onClick={() => setArea(a)}
                  className={`flex-shrink-0 px-3 py-1.5 rounded-full text-sm font-medium transition-all ${active ? CHIP_ACTIVE : CHIP_INACTIVE}`}
                >
                  {areaLabel(a)}
                </button>
              );
            })}
          </div>
        </div>

        {/* 特徴バッジ（カテゴリ別・複数選択＝AND） */}
        <div>
          <p className="flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-3">
            特徴バッジ<span className="font-normal text-slate-400">（すべてを満たすセラピストを表示）</span>
          </p>
          <div className="space-y-3">
            {BADGE_CATEGORY_ORDER.map((cat) => {
              const catColor = BADGE_CATEGORY_COLORS[cat];
              return (
                <div key={cat} className="rounded-xl p-2.5" style={{ background: `${catColor.fill}55` }}>
                  <p className="flex items-center gap-1.5 text-[11px] font-bold mb-1.5" style={{ color: catColor.text }}>
                    <span className="inline-block w-1.5 h-1.5 rounded-full" style={{ background: catColor.text }} />
                    {BADGE_CATEGORY_LABELS[cat]}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {BADGES_BY_CATEGORY[cat].map((badge) => {
                      const active = badgeFilter.includes(badge);
                      const locked = lockedBadges.includes(badge);
                      const colors = getBadgeColors(badge) ?? { fill: '#f1f5f9', text: '#64748b', border: '#e2e8f0' };
                      return (
                        <button
                          key={badge}
                          type="button"
                          onClick={() => toggleBadge(badge)}
                          disabled={locked}
                          aria-pressed={active}
                          title={locked ? 'このページの固定条件です' : undefined}
                          className={`flex-shrink-0 px-3 py-1 rounded-full text-xs font-bold border transition-all ${active ? 'shadow-sm' : 'hover:brightness-95'} ${locked ? 'cursor-default' : ''}`}
                          style={
                            active
                              ? { background: colors.text, color: '#fff', borderColor: colors.text }
                              : { background: '#fff', color: colors.text, borderColor: colors.border }
                          }
                        >
                          {active && '✓ '}{badge}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* ── 件数＋リセット ── */}
      <div className="flex items-center justify-between mb-4">
        <p className="text-sm text-slate-600">
          該当 <span className="font-bold text-pink-600">{loaded ? ordered.length : '…'}</span> 名
        </p>
        {hasFilter && (
          <button
            type="button"
            onClick={resetAll}
            className="px-3 py-1.5 rounded-full text-xs font-medium text-slate-500 border border-slate-200 bg-white hover:text-pink-600 hover:border-pink-300"
          >
            条件をクリア
          </button>
        )}
      </div>

      {/* ── 結果一覧 ── */}
      {!loaded ? (
        <div className="py-20 text-center text-slate-400 text-sm">読み込み中…</div>
      ) : ordered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 text-slate-400">
          <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="mb-4 opacity-40">
            <circle cx="11" cy="11" r="8" />
            <path d="M21 21l-4.35-4.35" />
          </svg>
          <p className="text-sm mb-3">条件に合うセラピストが見つかりませんでした</p>
          {hasFilter && (
            <button type="button" onClick={resetAll} className="px-4 py-2 rounded-full text-sm font-medium text-pink-600 border border-pink-200 bg-white hover:bg-pink-50">
              条件をクリアして全員表示
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-3 lg:grid-cols-5 gap-1 sm:gap-3 justify-items-center max-sm:[&>a]:!w-full max-sm:[&>a]:!h-auto max-sm:[&>a]:!aspect-[105/153]">
          {ordered.slice(0, visibleCount).map((t, i) => (
            <Card key={t.id} therapist={t} index={i} showAge />
          ))}
        </div>
      )}
      {loaded && ordered.length > visibleCount && (
        <div className="mt-6 text-center">
          <button
            type="button"
            onClick={() => setVisibleCount((n) => n + PAGE_STEP)}
            className="px-6 py-2.5 rounded-full text-sm font-bold text-pink-600 border border-pink-200 bg-white hover:bg-pink-50 transition-colors"
          >
            もっと見る（残り {ordered.length - visibleCount} 名）
          </button>
        </div>
      )}

    </div>
  );
}
