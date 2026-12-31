import { createPublicClient } from '@/app/lib/supabase/public';
import { getBusinessDateJST } from '@/lib/dutyStatus';
import { isNewFaceActive } from '@/lib/newFace';
import { sanitizeBadges } from '@/lib/therapistBadges';
import type { TherapistItem } from '@/app/components/TherapistScroller';
import { THERAPIST_CARD_COLUMNS } from '@/lib/therapistColumns';
import { fillTherapistImages } from '@/app/lib/therapistPlaceholder';
import { readAllRows, readInChunks } from '@/lib/readAllRows';

type PublicClient = ReturnType<typeof createPublicClient>;

// 新人セラピスト（NEW判定＝is_new_face=true かつ new_face_since が60日以内。src/lib/newFace.ts の既存定義を再利用）を
// new_face_since 昇順＝「NEWの残り日数が少ない（終了が近い）順」で取得し、TherapistScroller の Card がそのまま使える TherapistItem[] に組み立てる。
// - 公開ページ専用（createPublicClient＝anon）。cookie を触らないので呼び出し元の ISR（revalidate）が有効。
// - salons!inner(is_hidden=false) で非表示サロン所属は除外（TherapistScroller と同条件）。
// - 出勤状況バッジ用に本日 therapist_schedules も取得（サロンカード＝ShuffledSalons と同水準の鮮度）。
// - limit 指定時は残り日数が少ない順で上位のみ（トップの横スクロールは35件程度、一覧ページは無指定＝全件）。
export async function fetchNewFaceTherapists(
  supabase: PublicClient,
  limit?: number,
): Promise<TherapistItem[]> {
  // ★ 第2253便: 1,000件を超えても最後まで読む（新人が全国で 1,000人を超えると、「終了が近い順」の並びが正しくなくなるところだった）
  const { data: therapistData } = await readAllRows((lo, hi) => supabase
    .from('therapists')
    .select(THERAPIST_CARD_COLUMNS)
    .eq('salons.is_hidden', false)
    // ★ 非公開（is_active=false）は出さない（第216便の方針）。★ 本人ページは404なので、出すとリンク切れになる。
    //   ★ 退店にした方に is_new_face が残っていると、ここだけ出続ける。
    .eq('is_active', true)
    .eq('is_new_face', true)
    .order('id').range(lo, hi));

  // 60日ウィンドウで絞り（既存の isNewFaceActive と同一判定）、new_face_since 昇順に並べる
  // ＝ NEW付与が古い順＝「NEWマークの残り日数が少ない（終了が近い）順」。もうすぐ新人でなくなる子を先に見せる。
  const active = (therapistData ?? [])
    .filter((t) => isNewFaceActive(true, t.new_face_since as string | null))
    .sort((a, b) => {
      const ta = a.new_face_since ? new Date(a.new_face_since as string).getTime() : 0;
      const tb = b.new_face_since ? new Date(b.new_face_since as string).getTime() : 0;
      return ta - tb;
    });

  const limited = typeof limit === 'number' ? active.slice(0, limit) : active;
  if (limited.length === 0) return [];

  const salonIds = [...new Set(limited.map((t) => t.salon_id as number).filter(Boolean))];
  let salonMap: Record<number, string> = {};
  if (salonIds.length > 0) {
    const { data: salonData } = await supabase.from('salons').select('id, name').in('id', salonIds);
    salonMap = Object.fromEntries((salonData ?? []).map((s) => [s.id as number, (s.name as string) ?? '']));
  }

  const ids = limited.map((t) => t.id);
  const today = getBusinessDateJST();
  let schedRows: Array<{ therapist_id: unknown; is_active: unknown; start_time: unknown; end_time: unknown }> = [];
  if (ids.length > 0) {
    const { data } = await readInChunks(ids, (chunk, lo, hi) => supabase
      .from('therapist_schedules')
      .select('therapist_id, is_active, start_time, end_time')
      .in('therapist_id', chunk)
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

  // ★ 既定画像（第217便）。★ 本人 → 店舗 → 運営。
  return fillTherapistImages(supabase, limited.map((t) => ({
    id: String(t.id),
    name: (t.name as string) ?? '',
    salonId: t.salon_id as number,
    salonName: salonMap[t.salon_id as number] ?? '',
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
  })), {
    salonId: (x) => x.salonId,
    image: (x) => x.profileImageUrl,
    set: (x, url) => ({ ...x, profileImageUrl: url }),
  });
}
