import type { SupabaseClient } from '@supabase/supabase-js';
import { getCalendarDateJST } from '@/lib/dutyStatus';
import { cheapestCoursePrice } from '@/lib/coursePrice';
import { isSalonBookable } from '@/app/salon/[id]/salonBookable';

// リンクバナー設置特典で「カード優先表示」に使う重み。
// トップ／地域ページの6時間ごとカードシャッフルで、card_boost=true のサロンに与える重み。
// 1.0=従来（差なし）。1.5 で「一覧の上側（半数より上）に来やすくなる」効果になる。
export const CARD_BOOST_WEIGHT = 1.5;

// サロン一覧で使うデータ形。トップ／一覧／保存ページで共有する。
export type Salon = {
  id:          number;
  name:        string;
  rating:      number;
  reviewCount: number;
  tags:        string[];
  price:       string;
  area:        string;
  area2:       string; // 第2エリア（任意）。未設定は ''。
  hours:       string;
  description: string;
  catchphrase: string; // TOP/地域の店舗カードに出すキャッチフレーズ（最大27文字）
  // area とは独立した別軸のフラグ。
  showOnTop:    boolean; // トップ（/＝福岡全域）に出すか
  dispatchType: 'none' | 'available' | 'only'; // 出張区分（none=なし / available=店舗あり＋出張 / only=出張専門）
  cardBoost:    boolean; // カード優先表示（バナー設置特典）。true で一覧の上側に来やすい。
  bumpedAt:     string | null; // 上位表示（bump）ボタンを最後に押した時刻。今朝6時以降なら先頭に出す。
  listingPlan:  'standard' | 'free'; // 掲載プラン。standard=本契約（既存の全店）／free=無料掲載枠（第368便）。
  planTier:     'A' | 'B'; // ★ 第2129便: 有料掲載のプラン。A=セラピスト2段／B=1段で、一覧では必ず A の下（withBumpedFirst）。
  pointsMember: boolean; // ★ 第1456便: フクエスポイント加盟店（points_member が ON で CRM 契約中）。店舗カードのリボンに使う
  // ★ 第1718便: 店舗カードの予約ボタン行（ネット予約／電話をする／LINE予約）。店舗詳細の SalonActionButtons と同じ判定。
  phone:    string | null; // 電話番号（空は null＝電話ボタンを出さない）
  lineUrl:  string | null; // LINE予約URL（空・'#' は null＝LINEボタンを出さない）
  bookable: boolean;       // ネット予約を受け付けているか（予約受付ON＋有効な予約コースあり）＝ false ならネット予約ボタンを出さない
};

export type DispatchType = Salon['dispatchType'];

// 取得列はここ1か所に集約（二重実装しない）。
// price はカラム（先頭コース由来の旧スナップショット）だが、カード表示は courses から算出した最安に切替えるため courses も取得。
const SALON_COLUMNS_BASE =
  'id, name, rating, review_count, tags, price, area, area2, hours, description, show_on_top, dispatch_type, courses';
// card_boost を含む本番用。マイグレーション未適用の環境では下記フォールバックで BASE に切替える。
const SALON_COLUMNS = `${SALON_COLUMNS_BASE}, card_boost, catchphrase, bumped_at, listing_plan`;
// ★ 第1456便: フクエスポイント加盟店（列が読めないときは SALON_COLUMNS に戻る＝加盟店のリボンを出さないだけ）
const SALON_COLUMNS_WITH_POINTS = `${SALON_COLUMNS}, points_member, crm_until`;
// ★ 第1718便: 店舗カードの予約ボタン行（電話・LINE・ネット予約）。店舗詳細（salon/[id]/page.tsx）が anon で読んでいる列と同じ。
//   読めないときは WITH_POINTS に戻る＝ボタン行を出さないだけで一覧は落ちない。
const SALON_COLUMNS_WITH_CTA = `${SALON_COLUMNS_WITH_POINTS}, phone, line_url, booking_enabled, booking_courses`;
// ★ 第2129便: Aプラン／Bプラン（plan_tier）。読めないときは1つ前に戻る＝全店Aプラン扱い。
const SALON_COLUMNS_WITH_TIER = `${SALON_COLUMNS_WITH_CTA}, plan_tier`;

function mapSalonRow(row: Record<string, unknown>): Salon {
  return {
    id:          row.id as number,
    name:        (row.name as string) ?? '',
    rating:      (row.rating as number) ?? 0,
    reviewCount: (row.review_count as number) ?? 0,
    tags:        (row.tags as string[]) ?? [],
    // カード料金＝コースメニューの最安（時間付きコースの price 最小）。
    // 算出不可（時間付きコース0件）のときは従来の price カラムにフォールバック（現状踏襲・破綻防止）。
    price:       cheapestCoursePrice(row.courses) || ((row.price as string) ?? ''),
    area:        (row.area as string) ?? '',
    area2:       (row.area2 as string) ?? '',
    hours:       (row.hours as string) ?? '',
    description: (row.description as string) ?? '',
    catchphrase: (row.catchphrase as string) ?? '',
    showOnTop:    (row.show_on_top as boolean) ?? true,
    dispatchType: (row.dispatch_type as 'none' | 'available' | 'only') ?? 'none',
    cardBoost:    (row.card_boost as boolean) ?? false,
    bumpedAt:     (row.bumped_at as string | null) ?? null,
    listingPlan:  (row.listing_plan as 'standard' | 'free') ?? 'standard',
    planTier:     row.plan_tier === 'B' ? 'B' : 'A',
    pointsMember: row.points_member === true && typeof row.crm_until === 'string' && row.crm_until.slice(0, 10) >= getCalendarDateJST(),
    phone:    typeof row.phone === 'string' && row.phone.trim() !== '' ? row.phone.trim() : null,
    lineUrl:  typeof row.line_url === 'string' && row.line_url.trim() !== '' && row.line_url.trim() !== '#' ? row.line_url.trim() : null,
    bookable: isSalonBookable(row.booking_enabled, row.booking_courses),
  };
}

/**
 * サロン一覧を取得する単一の取得ロジック。
 * - opts.ids 未指定: 全件（一覧／地域ページ）。
 * - opts.ids 指定: その ID 群のみ（保存ページ）。空配列なら即 []。
 * - opts.showOnTopOnly: show_on_top = true のみ（トップページ用）。
 * server / browser どちらの Supabase クライアントでも呼べる。
 */
export async function fetchSalons(
  supabase: SupabaseClient,
  opts?: { ids?: number[]; showOnTopOnly?: boolean }
): Promise<Salon[]> {
  const ids = opts?.ids;
  if (ids && ids.length === 0) return [];
  // 非表示サロンは公開一覧から除外（RLSに加え明示フィルタで多重防御。
  // オーナー本人がログイン中に公開一覧を見た場合も、公開側では出さない）。
  const build = (cols: string) => {
    let q = supabase.from('salons').select(cols);
    if (ids) q = q.in('id', ids);
    if (opts?.showOnTopOnly) q = q.eq('show_on_top', true);
    q = q.eq('is_hidden', false);
    // 無料掲載枠（listing_plan='free'）は standard の一覧に混ぜない（第368便）。TOP・地域・保存・
    // カードのシャッフルはすべて standard だけ。無料掲載店は fetchFreeListings で別に取る。
    // ★ BASE フォールバック側にも同じ絞り込みが入る＝列が無い環境では落ちるが、§0 で先に列を作るので問題ない。
    q = q.eq('listing_plan', 'standard');
    return q;
  };
  // card_boost 列を含めて取得。マイグレーション未適用の環境では列が無くクエリが失敗するため、
  // その場合は BASE 列（card_boost なし）で再取得してフォールバックする（サイトを落とさない）。
  let res = await build(SALON_COLUMNS_WITH_TIER);
  if (res.error) res = await build(SALON_COLUMNS_WITH_CTA);
  if (res.error) res = await build(SALON_COLUMNS_WITH_POINTS);
  if (res.error) res = await build(SALON_COLUMNS);
  if (res.error) res = await build(SALON_COLUMNS_BASE);
  return (res.data ?? []).map(row => mapSalonRow(row as unknown as Record<string, unknown>));
}

// ── 上位表示（bump） ─────────────────────────────────────────
// オーナーが /mypage の「上位表示」ボタンを押した店を、TOP・地域ページの店舗カード一覧の先頭に出す。
// 効果は「今朝6時（日本時間）以降に押した店」だけ。毎朝6時に全店リセットされ通常の並びに戻る。

/** 直近の「日本時間 朝6時」のエポックms。この時刻以降に bump した店だけが上位表示の対象。 */
export function bumpBoundaryMs(nowMs: number = Date.now()): number {
  const HOUR = 3_600_000;
  const DAY = 86_400_000;
  // JST（UTC+9）に直して6時間戻し、日の頭に丸めてから戻す＝直近の JST 6:00。
  const shifted = nowMs + 9 * HOUR - 6 * HOUR;
  return Math.floor(shifted / DAY) * DAY - 9 * HOUR + 6 * HOUR;
}

/**
 * bump 中の店（今朝6時以降に押した店）を「押した時刻の新しい順」で先頭に並べ替える。
 * 引数にはシャッフル済み配列を渡す想定（bump 対象外の店の並びはそのまま保つ・入力は破壊しない）。
 * 後から押した店が1位、前に押した店が2位…という本家型の並び。
 * ★★ 第2129便（2026-12-17・カッキーさん）: 並べるのは【プランごと】。Aプランの全店のあとに、Bプランの全店。
 *   Bプランの店が上位表示を押しても、Bプランの中で先頭になるだけ（押していないAプランの店より上には出ない）。
 */
export function withBumpedFirst(salons: Salon[]): Salon[] {
  const boundary = bumpBoundaryMs();
  const isActive = (s: Salon) => !!s.bumpedAt && Date.parse(s.bumpedAt) >= boundary;
  const rank = (group: Salon[]) => [
    ...group.filter(isActive).sort((a, b) => Date.parse(b.bumpedAt!) - Date.parse(a.bumpedAt!)),
    ...group.filter((s) => !isActive(s)),
  ];
  return [...rank(salons.filter((s) => s.planTier !== 'B')), ...rank(salons.filter((s) => s.planTier === 'B'))];
}

// ── 無料掲載枠（listing_plan='free'）─────────────────────────────
// TOP 最下部の簡易カード用。standard の一覧（fetchSalons）とは別に取る（混ぜない）。
// ★ hours・area2 を追加（有料カードと同じ形にするため・第369便）。catchphrase はカードに出さないが残す。
// ★ 第1398便: dispatchType を追加（エリアページで「このエリアの店か」を salonInArea で決めるため。カードには出さない）。
export type FreeListing = { id: number; name: string; area: string; area2: string; hours: string; catchphrase: string; dispatchType: string };

/**
 * 無料掲載枠（listing_plan='free'・公開）を登録順で返す。
 * - 既定: トップ表示ON（show_on_top=true）だけ。TOP 最下部の簡易カード用（第368便）。
 * - opts.includeNotOnTop: show_on_top を見ない。エリアページ用（第1398便）。
 *   ★ 有料店も、TOP は show_on_top=true だけ・エリアページは全部（fetchSalons の showOnTopOnly）。それと同じ分け方。
 */
export async function fetchFreeListings(supabase: SupabaseClient, opts?: { includeNotOnTop?: boolean }): Promise<FreeListing[]> {
  let q = supabase
    .from('salons')
    .select('id, name, area, area2, hours, catchphrase, dispatch_type')
    .eq('listing_plan', 'free')
    .eq('is_hidden', false);
  if (!opts?.includeNotOnTop) q = q.eq('show_on_top', true);
  const { data } = await q.order('id', { ascending: true });
  return (data ?? []).map((r) => ({
    id: r.id as number,
    name: (r.name as string) ?? '',
    area: (r.area as string) ?? '',
    area2: (r.area2 as string) ?? '',
    hours: (r.hours as string) ?? '',
    catchphrase: (r.catchphrase as string) ?? '',
    dispatchType: (r.dispatch_type as string | null) ?? 'none',
  }));
}
