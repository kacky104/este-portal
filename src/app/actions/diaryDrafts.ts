'use server';

import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { ADMIN_UUID } from '@/app/lib/admin';

// ★★ 第2106便（2026-12-09・カッキーさん）: 写メ日記の下書き（オイルクエスト様のご要望）。
//   ・セラピスト本人の写メ日記（/cast の CastDiary）と、お店のマイページの「写メ日記」タブの両方から使う。
//   ・下書きは diary_drafts にだけ入る（SQL: 追加SQL_第2106便_写メ日記の下書き）。★ diary_posts（公開・各サイトへの送信・fukuX）には触らない。
//   ・表は service_role 専用（RLS 有効・ポリシー無し）。★ ここで「本人」か「そのお店（オーナー）」かを確かめてから触る。
//   ・同じセラピストの下書きは、本人とお店の両方から見えて、どちらからでも続きを書ける。
//   ・投稿したら、その下書きは consumeDiaryDraft で消す（画像は投稿で使うので消さない）。
//     投稿せずに消すときは deleteDiaryDraft（投稿に使っていない画像だけ Storage からも消す）。

export type DiaryDraft = {
  id: string;
  title: string;
  content: string;
  images: string[];
  updatedAt: string;
};

type Fail = { ok: false; error: string };
const NO_LOGIN: Fail = { ok: false, error: 'ログインが切れています。ページを開き直すか、ログインし直してください。' };
const NOT_YOURS: Fail = { ok: false, error: 'このセラピストの下書きは扱えません' };
/** 1人あたりの下書きの上限（★ 溜まりすぎないように） */
const DRAFT_MAX = 20;
const DIARY_BUCKET = 'diary-images';

type Svc = ReturnType<typeof createServiceClient>;

/** ★ 呼んだ人が、そのセラピスト本人か、そのお店のオーナー（または運営）かを確かめる */
async function authorize(therapistIdRaw: string | number): Promise<{ ok: true; svc: Svc; therapistId: number; salonId: number; userId: string } | Fail> {
  const therapistId = Number(therapistIdRaw);
  if (!Number.isFinite(therapistId) || therapistId <= 0) return NOT_YOURS;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NO_LOGIN;
  const svc = createServiceClient();
  const { data: t } = await svc.from('therapists').select('id, salon_id, user_id').eq('id', therapistId).maybeSingle();
  if (!t) return NOT_YOURS;
  const salonId = Number(t.salon_id);
  if (t.user_id === user.id || user.id === ADMIN_UUID) return { ok: true, svc, therapistId, salonId, userId: user.id };
  const { data: s } = await svc.from('salons').select('owner_id').eq('id', salonId).maybeSingle();
  if (s && s.owner_id === user.id) return { ok: true, svc, therapistId, salonId, userId: user.id };
  return NOT_YOURS;
}

function toDraft(r: Record<string, unknown>): DiaryDraft {
  return {
    id: String(r.id),
    title: String(r.title ?? ''),
    content: String(r.content ?? ''),
    images: Array.isArray(r.images) ? (r.images as unknown[]).filter((x): x is string => typeof x === 'string' && x !== '') : [],
    updatedAt: String(r.updated_at ?? ''),
  };
}

/** ★ 下書きの一覧（新しい順） */
export async function listDiaryDrafts(therapistId: string | number): Promise<{ ok: true; drafts: DiaryDraft[] } | Fail> {
  const a = await authorize(therapistId);
  if (!a.ok) return a;
  const { data, error } = await a.svc.from('diary_drafts')
    .select('id, title, content, images, updated_at')
    .eq('therapist_id', a.therapistId)
    .order('updated_at', { ascending: false })
    .limit(DRAFT_MAX);
  if (error) return { ok: false, error: '下書きを読み込めませんでした。時間をおいてお試しください' };
  return { ok: true, drafts: (data ?? []).map((r) => toDraft(r as Record<string, unknown>)) };
}

/** ★ 下書きを保存（id があれば上書き・無ければ新しく作る） */
export async function saveDiaryDraft(input: {
  id?: string | null; therapistId: string | number; title: string; content: string; images: string[];
}): Promise<{ ok: true; draft: DiaryDraft } | Fail> {
  const a = await authorize(input.therapistId);
  if (!a.ok) return a;
  const title = String(input.title ?? '');
  const content = String(input.content ?? '');
  const images = (input.images ?? []).filter((u) => typeof u === 'string' && u !== '').slice(0, 10);
  if (!title.trim() && !content.trim() && images.length === 0) return { ok: false, error: '画像・タイトル・本文のどれかを入れてから保存してください' };
  const now = new Date().toISOString();
  if (input.id) {
    const { data, error } = await a.svc.from('diary_drafts')
      .update({ title, content, images, updated_at: now })
      .eq('id', input.id).eq('therapist_id', a.therapistId)
      .select('id, title, content, images, updated_at').maybeSingle();
    if (error) return { ok: false, error: '下書きを保存できませんでした。時間をおいてお試しください' };
    // ★ 片方の画面で消されていたら、新しく作り直す（書いた内容を失わない）
    if (data) return { ok: true, draft: toDraft(data as Record<string, unknown>) };
  }
  const { count } = await a.svc.from('diary_drafts').select('id', { count: 'exact', head: true }).eq('therapist_id', a.therapistId);
  if ((count ?? 0) >= DRAFT_MAX) return { ok: false, error: `下書きは${DRAFT_MAX}件までです。使わない下書きを消してから保存してください` };
  const { data, error } = await a.svc.from('diary_drafts')
    .insert({ therapist_id: a.therapistId, salon_id: a.salonId, title, content, images, created_by: a.userId, updated_at: now })
    .select('id, title, content, images, updated_at').single();
  if (error || !data) return { ok: false, error: '下書きを保存できませんでした。時間をおいてお試しください' };
  return { ok: true, draft: toDraft(data as Record<string, unknown>) };
}

/** ★ 投稿したあとに呼ぶ（下書きの行だけ消す・画像は投稿で使っているので残す）。★ 失敗しても投稿は成立済み */
export async function consumeDiaryDraft(id: string, therapistId: string | number): Promise<{ ok: true } | Fail> {
  const a = await authorize(therapistId);
  if (!a.ok) return a;
  const { error } = await a.svc.from('diary_drafts').delete().eq('id', id).eq('therapist_id', a.therapistId);
  if (error) return { ok: false, error: '下書きを片付けられませんでした' };
  return { ok: true };
}

/** ★ 投稿せずに下書きを消す。★ 画像は「このセラピストの置き場の中」で「どの投稿にも使っていない」ものだけ消す */
export async function deleteDiaryDraft(id: string, therapistId: string | number): Promise<{ ok: true } | Fail> {
  const a = await authorize(therapistId);
  if (!a.ok) return a;
  const { data: row } = await a.svc.from('diary_drafts').select('images').eq('id', id).eq('therapist_id', a.therapistId).maybeSingle();
  const { error } = await a.svc.from('diary_drafts').delete().eq('id', id).eq('therapist_id', a.therapistId);
  if (error) return { ok: false, error: '下書きを消せませんでした。時間をおいてお試しください' };
  const images = row && Array.isArray(row.images) ? (row.images as string[]) : [];
  if (images.length > 0) {
    try {
      const { data: used } = await a.svc.from('diary_posts').select('images').eq('therapist_id', a.therapistId).overlaps('images', images);
      const inUse = new Set((used ?? []).flatMap((p) => (Array.isArray(p.images) ? (p.images as string[]) : [])));
      const prefix = String(a.therapistId) + '/';
      const paths = images
        .filter((u) => !inUse.has(u))
        .map((u) => { const i = u.indexOf('/' + DIARY_BUCKET + '/'); return i >= 0 ? u.slice(i + DIARY_BUCKET.length + 2).split('?')[0] : ''; })
        .filter((p) => p.startsWith(prefix) && !p.includes('..'));
      if (paths.length > 0) await a.svc.storage.from(DIARY_BUCKET).remove(paths);
    } catch { /* ★ 画像が残るだけ。下書きは消えている */ }
  }
  return { ok: true };
}
