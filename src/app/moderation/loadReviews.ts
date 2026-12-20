import { createServiceClient } from '@/app/lib/supabase/service';
import type { PendingReviewView, ApprovedReviewView } from './ReviewModeration';

// 口コミ審査の一覧を読む（第2149便で moderation/page.tsx から切り出した・中身は同じ。/staff と共用）。
// ★★ service_role で読む。呼ぶ前に必ず権限を確かめること（/moderation は layout、/staff は page と layout）。
// 未承認（status='pending'）は RLS 上 admin 本人でも見えないため、取得は service_role で行う。
// pending 行の user_id → profiles.nickname、therapist_id → therapists.name を
// それぞれ別クエリで引いて JS 側でマッピングする（FK 埋め込みは使わない）。
export async function loadModerationReviews(): Promise<{ views: PendingReviewView[]; approvedViews: ApprovedReviewView[]; hiddenViews: ApprovedReviewView[] }> {
  const svc = createServiceClient();

  const { data: rows } = await svc
    .from('therapist_reviews')
    .select('id, therapist_id, salon_id, user_id, rating_service, rating_technique, rating_reception, visited_on, body, created_at')
    .eq('status', 'pending')
    .order('created_at', { ascending: false });

  const pending = rows ?? [];

  // 承認済み（公開中）も取得（誤承認の削除導線用）。
  // 承認済みは削除されない限り増え続けるため、サーバー取得は直近200件に限定する（2026-07-12）。
  // それより古い口コミの削除が必要になったら DB 直接操作 or 検索機能の追加で対応。
  const { data: approvedRows } = await svc
    .from('therapist_reviews')
    .select('id, therapist_id, salon_id, user_id, rating_service, rating_technique, rating_reception, visited_on, body, created_at')
    .eq('status', 'approved')
    .order('created_at', { ascending: false })
    .limit(200);
  const approved = approvedRows ?? [];

  // ★ 第2154便: 非公開（公開をやめたもの・審査で却下したもの）。戻せるように出す。こちらも直近200件
  const { data: hiddenRows } = await svc
    .from('therapist_reviews')
    .select('id, therapist_id, salon_id, user_id, rating_service, rating_technique, rating_reception, visited_on, body, created_at')
    .eq('status', 'rejected')
    .order('created_at', { ascending: false })
    .limit(200);
  const hiddenReviews = hiddenRows ?? [];

  // nickname / therapist 名は pending・approved 両方の id をまとめて1回ずつ引く（クエリ回数は増やさない）。
  const allRows = [...pending, ...approved, ...hiddenReviews];

  // 投稿者 nickname を別クエリで解決（無ければ「ゲスト」）。
  // 退会済み会員の口コミは user_id が NULL のため、引く対象から外す（2026-08-03）。
  const userIds = [...new Set(allRows.map((r) => r.user_id as string | null))].filter(
    (id): id is string => !!id,
  );
  const nameMap = new Map<string, string>();
  if (userIds.length > 0) {
    const { data: profiles } = await svc.from('profiles').select('id, nickname').in('id', userIds);
    (profiles ?? []).forEach((p) => {
      const nn = (p.nickname as string | null)?.trim();
      if (nn) nameMap.set(p.id as string, nn);
    });
  }

  // 対象セラピスト名・所属サロンを別クエリで解決（therapists は1回で名前＋salon_idを取得）。
  // ★ 店舗宛て（therapist_id NULL・第368便）は除いて集める。
  const therapistIds = [...new Set(allRows.map((r) => r.therapist_id as number | null))].filter(
    (x): x is number => x != null,
  );
  const therapistMap = new Map<number, string>();
  const therapistSalonMap = new Map<number, number>(); // therapist_id → salon_id
  if (therapistIds.length > 0) {
    const { data: ths } = await svc.from('therapists').select('id, name, salon_id').in('id', therapistIds);
    (ths ?? []).forEach((t) => {
      therapistMap.set(t.id as number, (t.name as string) ?? '');
      const sid = t.salon_id as number | null;
      if (sid != null) therapistSalonMap.set(t.id as number, sid);
    });
  }

  // 対象サロン名を別クエリで解決（salon_id 群をまとめて1回引く）。
  // ★ 「セラピスト経由の salon_id」と「行の salon_id（店舗宛て・第368便）」の和集合。
  const rowSalonIds = allRows
    .map((r) => r.salon_id as number | null)
    .filter((x): x is number => x != null);
  const salonIds = [...new Set([...therapistSalonMap.values(), ...rowSalonIds])];
  const salonNameMap = new Map<number, string>();
  if (salonIds.length > 0) {
    const { data: salons } = await svc.from('salons').select('id, name').in('id', salonIds);
    (salons ?? []).forEach((s) => salonNameMap.set(s.id as number, (s.name as string) ?? ''));
  }

  // pending / approved を共通の表示用形（PendingReviewView と同形）に変換。
  // 総合（overall）は保存せず3軸から計算（小数1位）。
  const toView = (r: (typeof allRows)[number]): PendingReviewView => {
    const s = Number(r.rating_service);
    const t = Number(r.rating_technique);
    const rc = Number(r.rating_reception);
    return {
      reviewId: String(r.id),
      ratingService: s,
      ratingTechnique: t,
      ratingReception: rc,
      overall: Math.round(((s + t + rc) / 3) * 10) / 10,
      visitedOn: String(r.visited_on),
      body: (r.body as string) ?? '',
      nickname: (r.user_id ? nameMap.get(r.user_id as string) : undefined) ?? 'ゲスト',
      // 店舗宛て（therapist_id NULL・第368便）はセラピスト名の代わりに固定文言、店名は行の salon_id から。
      therapistName: r.therapist_id == null
        ? '店舗宛て（セラピスト指定なし）'
        : (therapistMap.get(r.therapist_id as number) ?? `セラピスト#${r.therapist_id}`),
      salonName: r.therapist_id == null
        ? (salonNameMap.get(r.salon_id as number) ?? '')
        : (salonNameMap.get(therapistSalonMap.get(r.therapist_id as number) ?? -1) ?? ''),
      createdAt: String(r.created_at),
    };
  };

  const views: PendingReviewView[] = pending.map(toView);
  const approvedViews: ApprovedReviewView[] = approved.map(toView);
  const hiddenViews: ApprovedReviewView[] = hiddenReviews.map(toView);
  return { views, approvedViews, hiddenViews };
}
