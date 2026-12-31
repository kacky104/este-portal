import type { SupabaseClient } from '@supabase/supabase-js';
import { fillTherapistImages } from '@/app/lib/therapistPlaceholder';

// 写メ日記フィードの取得・整形を server/client で共有する（表示内容を完全に一致させるため唯一のソース）。

// salons!inner で結合：非表示サロン（anon RLSで不可視）の投稿をフィードから除外する。
export const DIARY_SELECT =
  'id, images, title, content, created_at, salon_id, therapist_id, therapists(name, profile_image_url), salons!inner(name, theme)';

export type DiaryEntry = {
  id: string;
  image: string | null;
  title: string | null;
  content: string | null;
  createdAt: string;
  salonId: string;
  therapistId: string;
  therapistName: string;
  therapistImage: string | null;
  salonName: string;
  themeKey: string | null;
};

type TRel = { name: string | null; profile_image_url: string | null };
type SRel = { name: string | null; theme: string | null };
type Row = {
  id: number | string; images: string[] | null; title: string | null; content: string | null;
  created_at: string; salon_id: number | string; therapist_id: number | string;
  therapists: TRel | TRel[] | null;
  salons: SRel | SRel[] | null;
};

export function mapDiaryRows(rows: unknown): DiaryEntry[] {
  return ((rows ?? []) as Row[]).map((r) => {
    const t = Array.isArray(r.therapists) ? r.therapists[0] : r.therapists;
    const s = Array.isArray(r.salons) ? r.salons[0] : r.salons;
    return {
      id: String(r.id),
      image: (r.images ?? [])[0] ?? null,
      title: r.title ?? null,
      content: r.content ?? null,
      createdAt: r.created_at,
      salonId: String(r.salon_id),
      therapistId: String(r.therapist_id),
      therapistName: t?.name ?? '',
      therapistImage: t?.profile_image_url ?? null,
      salonName: s?.name ?? '',
      themeKey: s?.theme ?? null,
    };
  });
}

// ★ 第2207便（2026-12-30）: 開いた日記の前後だけを読む（全件は読まない）。
//   これまでは店の日記を全件（本文込み）読んでいて、1,000件で切れ、画像も全部読み込んでいた。
//   ★ 並びは新しい順。「さらに見る」で DIARY_MORE 件ずつ足す。
export const DIARY_NEWER = 5;   // 開いた日記より新しい側（最初に出す数）
export const DIARY_OLDER = 15;  // 開いた日記より古い側（最初に出す数）
export const DIARY_MORE = 20;   // 「さらに見る」1回ぶん
const TIE_SLACK = 10;           // 同じ時刻の日記が重なったときの余裕（重なりは既知の id で外す）

export type DiaryScope = { fromSalon: boolean; salonId: number | string; therapistId: number | string };
export type DiaryWindow = { list: DiaryEntry[]; hasNewer: boolean; hasOlder: boolean };

/**
 * cursorIso の日記から dir の向きへ limit 件（known にある id は外す）。返す並びは新しい順。
 * ★ 読めなかったときは throw（空と区別する。呼ぶ側で知らせる）。
 */
export async function fetchDiaryPage(
  supabase: SupabaseClient,
  scope: DiaryScope,
  dir: 'newer' | 'older',
  cursorIso: string,
  known: ReadonlySet<string>,
  limit: number,
): Promise<{ list: DiaryEntry[]; hasMore: boolean }> {
  // salons!inner＋is_hidden=false で、非表示サロンの投稿をフィードから除外する（多重防御）。
  // ★ 第2219便: 無料掲載の店（契約が終わって無料枠へ移した店を含む）の写メ日記も出さない
  const base = supabase.from('diary_posts').select(DIARY_SELECT).eq('salons.is_hidden', false).eq('salons.listing_plan', 'standard');
  const scoped = scope.fromSalon ? base.eq('salon_id', scope.salonId) : base.eq('therapist_id', scope.therapistId);
  const asc = dir === 'newer';
  const ranged = asc ? scoped.gte('created_at', cursorIso) : scoped.lte('created_at', cursorIso);
  const { data, error } = await ranged
    .order('created_at', { ascending: asc }).order('id', { ascending: asc })
    .limit(limit + 1 + TIE_SLACK);
  if (error) throw new Error(error.message);
  const fresh = mapDiaryRows(data).filter((e) => !known.has(e.id));
  const hasMore = fresh.length > limit;
  const cut = fresh.slice(0, limit);
  if (asc) cut.reverse();
  // ★ 既定画像（第217便）: 日記の横に出るセラピストの顔。★ 本人 → 店舗 → 運営。
  const list = await fillTherapistImages(supabase, cut, {
    salonId: (e) => e.salonId,
    image: (e) => e.therapistImage,
    set: (e, url) => ({ ...e, therapistImage: url }),
  });
  return { list, hasMore };
}

/** 開いた日記（currentId・その作成時刻 currentIso）の前後。from=salon は同じサロンの全セラピスト、それ以外は同じセラピスト。 */
export async function fetchDiaryWindow(
  supabase: SupabaseClient,
  scope: DiaryScope,
  currentId: string,
  currentIso: string,
): Promise<DiaryWindow> {
  // 古い側は開いた日記そのものを含む（lte）ので +1。新しい側は開いた日記を known で外す。
  const older = await fetchDiaryPage(supabase, scope, 'older', currentIso, new Set(), DIARY_OLDER + 1);
  const known = new Set(older.list.map((e) => e.id));
  known.add(String(currentId));
  const newer = await fetchDiaryPage(supabase, scope, 'newer', currentIso, known, DIARY_NEWER);
  return { list: [...newer.list, ...older.list], hasNewer: newer.hasMore, hasOlder: older.hasMore };
}
