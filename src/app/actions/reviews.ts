'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { ADMIN_UUID } from '@/app/lib/admin';
import { canModerate } from '@/app/lib/opsStaff';
import { syncSalonRating } from '@/app/lib/reviews';
import { grantFirstReviewPoints } from '@/app/lib/points/server';
import { REVIEW_BODY_MIN, reviewBodyLength } from '@/lib/points';
import { notifyAdmin } from '@/app/lib/notifyAdmin';

// 口コミ（therapist_reviews）の Server Actions。
//
// ★ 認可・クライアント使い分け（厳守）
// - 投稿（submitReview）は service_role を絶対に使わない。server/cookie 版 createClient で
//   セッション付き insert（RLS が効く）。status は送らず DB default 'pending'。
// - 承認/却下/非公開/公開に戻すは assertModerator（モデレーター許可リスト）、完全な削除は assertAdmin（運営本人だけ・第2154便）を通ってから createServiceClient を使う。

// /therapist/[id] の ISR キャッシュを即時更新。
// ★★ 第33便で修正（禁則227）: 実URL指定は効かない。/therapist/[id] は generateStaticParams が
// 空配列のランタイムISRで、第25便の実測どおり 'page'・'layout'・型無しのいずれでも効かなかった。
// ルート雛形＋'layout' に統一する（ingest・AI紹介文と同じ書き方）。
function revalidateTherapist(): void {
  revalidatePath('/therapist/[id]', 'layout');
}

// /salon/[id] の ISR キャッシュを即時更新（店舗集計の反映用）。
// ★★ 第33便で修正（禁則227）: 同上。実URLをやめてルート雛形＋'layout'。
function revalidateSalon(): void {
  revalidatePath('/salon/[id]', 'layout');
}

// ログインユーザーが管理者本人かをサーバー側で検証。通過しなければ throw し、
// 以降の service_role 操作には絶対に到達させない。
// ★ 第2154便: 口コミの完全な削除（deleteReview）で使う。
async function assertAdmin(): Promise<string> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error('ログインが必要です');
  if (user.id !== ADMIN_UUID) throw new Error('管理者権限がありません');
  return user.id;
}

// ログインユーザーがモデレーター許可リストに含まれるかをサーバー側で検証。
// 通過しなければ throw し、以降の service_role 操作には絶対に到達させない。
async function assertModerator(): Promise<string> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error('ログインが必要です');
  if (!(await canModerate(user.id, 'reviews'))) throw new Error('審査権限がありません');
  return user.id;
}

// rating が 0.5刻みで 0.5〜5.0 か。
function isValidRating(r: number): boolean {
  return Number.isFinite(r) && r >= 0.5 && r <= 5.0 && Math.round(r * 2) === r * 2;
}

// 'YYYY-MM-DD' として妥当か（実在日かつ書式一致）。
function isValidDateString(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00+09:00');
  if (Number.isNaN(d.getTime())) return false;
  // 正規化して入力と一致するか（例: 2026-02-31 を弾く）。JSTで判定。
  const norm = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(d);
  return norm === s;
}

// JST の今日（'YYYY-MM-DD'）。
function todayJST(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(new Date());
}

type SubmitInput = {
  salonId: number;
  therapistId: number | null; // 店舗宛て（無料掲載枠・第368便）は null。
  ratingService: number;
  ratingTechnique: number;
  ratingReception: number;
  visitedOn: string; // 'YYYY-MM-DD'
  body: string;
};

// 口コミを投稿（会員本人・authenticated クライアントで insert）。
// 未ログイン/バリデーションNG/改ざんは throw（クライアント側で誘導・検証済みだが二重防御）。
export async function submitReview(input: SubmitInput): Promise<void> {
  const { salonId, therapistId, ratingService, ratingTechnique, ratingReception, visitedOn, body } =
    input;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error('口コミの投稿にはログインが必要です');

  // 入力バリデーション。★ 店舗宛て（無料掲載枠・第368便）は therapistId=null を許す。
  if (!Number.isFinite(salonId)) {
    throw new Error('対象が不正です');
  }
  if (therapistId !== null && !Number.isFinite(therapistId)) {
    throw new Error('対象が不正です');
  }
  if (!isValidRating(ratingService) || !isValidRating(ratingTechnique) || !isValidRating(ratingReception)) {
    throw new Error('評価は各項目とも0.5〜5.0の0.5刻みで選んでください');
  }
  const text = (body ?? '').trim();
  // ★ 第1450便: 本文は50文字以上（1文字だけでポイントを取るのを防ぐ・画面を通さずに送られても止める）
  if (reviewBodyLength(text) < REVIEW_BODY_MIN || text.length > 2000) {
    throw new Error(`本文は${REVIEW_BODY_MIN}〜2000文字で入力してください`);
  }
  if (!isValidDateString(visitedOn)) {
    throw new Error('来店日が正しくありません');
  }
  if (visitedOn > todayJST()) {
    throw new Error('来店日は今日以前の日付を選んでください');
  }

  if (therapistId === null) {
    // 店舗宛て（無料掲載枠）：listing_plan='free' の公開店だけ受け付ける（サーバー検証）。
    // 本契約店（standard）や非表示店への店舗宛て投稿は弾く。
    const { data: sal, error: salErr } = await supabase
      .from('salons')
      .select('listing_plan, is_hidden')
      .eq('id', salonId)
      .maybeSingle();
    if (salErr || !sal) throw new Error('対象が不正です');
    if (sal.listing_plan !== 'free' || sal.is_hidden) throw new Error('対象が不正です');
  } else {
    // セラピスト宛て（従来）：therapistId が salonId に属し、かつ is_active=true かをサーバー側で検証（フォーム改ざん対策）。
    // service_role ではなく通常クライアントの読みでよい（公開情報）。
    const { data: th, error: thErr } = await supabase
      .from('therapists')
      .select('salon_id, is_active')
      .eq('id', therapistId)
      .maybeSingle();
    if (thErr || !th) throw new Error('対象のセラピストが見つかりません');
    if ((th.salon_id as number) !== salonId || !(th.is_active as boolean)) {
      throw new Error('対象のセラピストが正しくありません');
    }
  }

  // 連投ガード（2026-07-12）：従来は同一セラピストへ pending を無制限に連投でき、
  // 審査キューを洪水させられた。job_applications・createBooking の tel ガードと同方針。
  // RLS の SELECT ポリシーに依存せず確実に数えるため、ガードの読みだけ service_role で行う
  // （user.id は auth.getUser() 由来のサーバー検証済みの値のみ使用）。
  const guardSvc = createServiceClient();

  // (a) 同一 user × 同一対象の pending が既にあれば重複として拒否。
  //     店舗宛ては salon_id＋therapist_id NULL で数える（第368便）。
  let dupQuery = guardSvc
    .from('therapist_reviews')
    .select('id')
    .eq('user_id', user.id)
    .eq('status', 'pending');
  dupQuery = therapistId === null
    ? dupQuery.eq('salon_id', salonId).is('therapist_id', null)
    : dupQuery.eq('therapist_id', therapistId);
  const { data: dupRows, error: dupErr } = await dupQuery.limit(1);
  if (dupErr) console.error('submitReview: duplicate check failed:', dupErr.message);
  if (dupRows && dupRows.length > 0) {
    throw new Error(
      therapistId === null
        ? 'この店舗への口コミは審査中です。承認をお待ちください'
        : 'このセラピストへの口コミは審査中です。承認をお待ちください',
    );
  }

  // (b) 同一 user の全投稿は24時間で3件まで（承認済み・却下も投稿実績として数える）。
  const reviewCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: recentRows, error: recentErr } = await guardSvc
    .from('therapist_reviews')
    .select('id')
    .eq('user_id', user.id)
    .gte('created_at', reviewCutoff)
    .limit(3);
  if (recentErr) console.error('submitReview: rate limit check failed:', recentErr.message);
  if (recentRows && recentRows.length >= 3) {
    throw new Error('口コミの投稿は24時間に3件までです。時間をおいて再度お試しください');
  }

  // 同じ authenticated クライアントで insert（service_role 不使用）。
  // user_id はログインユーザーの id、status は送らず DB default 'pending' に任せる。
  const { error } = await supabase.from('therapist_reviews').insert({
    therapist_id: therapistId,
    salon_id: therapistId === null ? salonId : null,
    user_id: user.id,
    rating_service: ratingService,
    rating_technique: ratingTechnique,
    rating_reception: ratingReception,
    visited_on: visitedOn,
    body: text,
  });
  if (error) throw new Error(error.message);

  // ★ 第2074便（カッキーさん）: 口コミが届いたら運営へメールで知らせる（審査待ちに気づけるように）。
  //   ★ 名前を引くのは service_role（読むだけ）。失敗しても投稿は成功のまま（notifyAdmin は例外を投げない）
  try {
    const { data: sal } = await guardSvc.from('salons').select('name').eq('id', salonId).maybeSingle();
    let thName = '';
    if (therapistId !== null) {
      const { data: th } = await guardSvc.from('therapists').select('name').eq('id', therapistId).maybeSingle();
      thName = String(th?.name ?? '');
    }
    const salonName = String(sal?.name ?? `店舗ID ${salonId}`);
    const target = therapistId === null ? `${salonName}（店舗宛て）` : `${salonName}／${thName || `セラピストID ${therapistId}`}`;
    const avg = Math.round(((ratingService + ratingTechnique + ratingReception) / 3) * 10) / 10;
    await notifyAdmin(`【フクエス】口コミが投稿されました（${target}）`, [
      `対象: ${target}`,
      `評価: 接客 ${ratingService}／技術 ${ratingTechnique}／受付 ${ratingReception}（平均 ${avg}）`,
      `来店日: ${visitedOn}`,
      `投稿者: ${user.email ?? '(メール不明)'}`,
      '',
      '─── 本文 ───',
      text,
      '',
      '審査（承認・却下）: https://fukues.com/moderation',
    ]);
  } catch (e) {
    console.error('submitReview: 運営への通知で落ちた（投稿は済んでいる）', e instanceof Error ? e.message : 'unknown');
  }

  // 承認前は公開ページに出ないが、整合のため両ページを revalidate。
  revalidateTherapist();
  revalidateSalon();
}

// therapist_id から salon_id を引く（service_role）。見つからなければ null。
async function getSalonIdOfTherapist(
  svc: ReturnType<typeof createServiceClient>,
  therapistId: number,
): Promise<number | null> {
  const { data } = await svc.from('therapists').select('salon_id').eq('id', therapistId).maybeSingle();
  return data ? ((data.salon_id as number | null) ?? null) : null;
}

// 承認：assertAdmin 通過後に service_role で status='approved' / reviewed_at=now()。
// 承認で公開ページ・店舗集計が変わるため、therapist と salon の両方を revalidate。
export async function approveReview(reviewId: string): Promise<void> {
  await assertModerator();
  const svc = createServiceClient();

  const { data: row, error: selErr } = await svc
    .from('therapist_reviews')
    .select('therapist_id, salon_id, user_id')
    .eq('id', reviewId)
    .single();
  if (selErr || !row) throw new Error('対象の口コミが見つかりません');

  const { error } = await svc
    .from('therapist_reviews')
    .update({ status: 'approved', reviewed_at: new Date().toISOString() })
    .eq('id', reviewId);
  if (error) throw new Error(error.message);

  // ★ 第1450便: はじめての口コミのポイント（キャンペーン・1人1回）。失敗しても承認は止めない
  await grantFirstReviewPoints(svc, (row.user_id as string | null) ?? null, reviewId);

  // salons のキャッシュ列を最新化してから revalidate（同期後の値を反映させるため）。
  // 店舗宛て（第368便）は row.salon_id、セラピスト宛ては therapist_id から店舗を引く。
  const salonId = row.therapist_id != null
    ? await getSalonIdOfTherapist(svc, row.therapist_id as number)
    : ((row.salon_id as number | null) ?? null);
  if (salonId != null) await syncSalonRating(salonId);
  revalidateTherapist();
  revalidateSalon();
}

// 却下：assertAdmin 通過後に service_role で status='rejected' / reviewed_at=now()。
export async function rejectReview(reviewId: string): Promise<void> {
  await assertModerator();
  const svc = createServiceClient();

  const { data: row } = await svc
    .from('therapist_reviews')
    .select('therapist_id, salon_id')
    .eq('id', reviewId)
    .single();

  const { error } = await svc
    .from('therapist_reviews')
    .update({ status: 'rejected', reviewed_at: new Date().toISOString() })
    .eq('id', reviewId);
  if (error) throw new Error(error.message);

  if (row) {
    const salonId = row.therapist_id != null
      ? await getSalonIdOfTherapist(svc, row.therapist_id as number)
      : ((row.salon_id as number | null) ?? null);
    if (salonId != null) await syncSalonRating(salonId);
    revalidateTherapist();
    revalidateSalon();
  }
}

// ★ 第2154便（カッキーさん）: 公開中の口コミを「非公開にする」／「公開に戻す」。データは残す（status は却下と同じ 'rejected'）。
//   ★ reviewed_at は変えない。変えると、キャンペーン前に承認された会員へ「はじめての口コミのポイント」が付いてしまう（grantFirstReviewPoints の判定）。
//   ★ 今の状態を条件に入れて、2回押し・別の画面で変わっていたときは何もしない。
async function switchReviewPublic(reviewId: string, toPublic: boolean): Promise<void> {
  await assertModerator();
  const svc = createServiceClient();
  const { data: row, error } = await svc
    .from('therapist_reviews')
    .update({ status: toPublic ? 'approved' : 'rejected' })
    .eq('id', reviewId)
    .eq('status', toPublic ? 'rejected' : 'approved')
    .select('therapist_id, salon_id, user_id')
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new Error('すでに変更されています。画面を更新してください。');
  // 審査で却下したものをあとから公開したときは、承認と同じ（1人1回・条件は向こうで見る）
  if (toPublic) await grantFirstReviewPoints(svc, (row.user_id as string | null) ?? null, reviewId);
  const salonId = row.therapist_id != null
    ? await getSalonIdOfTherapist(svc, row.therapist_id as number)
    : ((row.salon_id as number | null) ?? null);
  if (salonId != null) await syncSalonRating(salonId);
  revalidateTherapist();
  revalidateSalon();
}

export async function hideReview(reviewId: string): Promise<void> {
  await switchReviewPublic(reviewId, false);
}

export async function restoreReview(reviewId: string): Promise<void> {
  await switchReviewPublic(reviewId, true);
}

// 完全な削除：運営本人だけ（第2154便でスタッフは不可に）。service_role で該当行を取得（therapist_id を控える）→ delete → revalidate。
// 削除で店舗集計も変わるため salon も revalidate。
export async function deleteReview(reviewId: string): Promise<void> {
  await assertAdmin();
  const svc = createServiceClient();

  const { data: row } = await svc
    .from('therapist_reviews')
    .select('therapist_id, salon_id')
    .eq('id', reviewId)
    .single();

  const { error } = await svc.from('therapist_reviews').delete().eq('id', reviewId);
  if (error) throw new Error(error.message);

  if (row) {
    const salonId = row.therapist_id != null
      ? await getSalonIdOfTherapist(svc, row.therapist_id as number)
      : ((row.salon_id as number | null) ?? null);
    if (salonId != null) await syncSalonRating(salonId);
    revalidateTherapist();
    revalidateSalon();
  }
}
