'use server';

import { createServiceClient } from '@/app/lib/supabase/service';
import { resolveStaffXShop } from '@/app/lib/xStaff';
import { normalizeLinkUrl } from '@/app/x/xLink';

// 運営スタッフが、お店のフクエックスの設定を代わりに保存する（第2153便・2026-12-20・カッキーさん）。
// ★ 判定は lib/xStaff.ts（毎回サーバーで見る）。書けるのは下の項目だけ＝ID・種別・認証・所属・セラピスト用の項目は送られても捨てる。

type Fail = { ok: false; error: string };
const DENIED = '操作できる時間が過ぎています。店舗一覧から入り直してください。';
const EXT_OK = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);
const SHOP_FIELDS = new Set(['display_name', 'bio', 'avatar_url', 'header_url', 'link_url', 'dm_disabled', 'address', 'showcase_images']);

const failOf = (reason: 'denied' | 'none' | 'error'): Fail => ({
  ok: false,
  error: reason === 'denied' ? DENIED : reason === 'none' ? 'お店のフクエックスのアカウントが見つかりませんでした。' : '読み込めませんでした。時間をおいて、もう一度お試しください。',
});

/** マイページの入口を出すか（お店のアカウントがあるか） */
export async function hasStaffXShop(salonId: number): Promise<boolean> {
  return (await resolveStaffXShop(salonId)).ok;
}

/** 画像の置き場所。お店の持ち主のフォルダに入れる（お店が自分で入れたときと同じ場所） */
export async function createStaffXImageUploadUrl(salonId: number, ext: string, prefix?: 'header'): Promise<{ ok: true; signedUrl: string; publicUrl: string } | Fail> {
  const e = String(ext || 'jpg').toLowerCase();
  if (!EXT_OK.has(e)) return { ok: false, error: 'この形式の画像には対応していません' };
  const r = await resolveStaffXShop(salonId);
  if (!r.ok) return failOf(r.reason);
  const bucket = createServiceClient().storage.from('x-images');
  const rand = Math.random().toString(36).slice(2, 8);
  const path = `${r.shop.ownerId}/${prefix === 'header' ? 'header-' : ''}${Date.now()}-${rand}.${e}`;
  const { data, error } = await bucket.createSignedUploadUrl(path);
  if (error || !data?.signedUrl) {
    console.error('[xStaff] 画像のアップロード先を作れなかった', salonId, error?.message);
    return { ok: false, error: '画像を送る準備ができませんでした。ページを開き直してから、もう一度選んでください。' };
  }
  return { ok: true, signedUrl: data.signedUrl, publicUrl: bucket.getPublicUrl(path).data.publicUrl };
}

export async function updateStaffXShopProfile(salonId: number, patch: Record<string, unknown>): Promise<{ ok: true } | Fail> {
  const r = await resolveStaffXShop(salonId);
  if (!r.ok) return failOf(r.reason);
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch ?? {})) if (SHOP_FIELDS.has(k)) clean[k] = v;
  if (Object.keys(clean).length === 0) return { ok: true };
  if ('display_name' in clean) {
    const name = String(clean.display_name ?? '').trim();
    if (name.length < 1 || name.length > 30) return { ok: false, error: 'アカウント名は1〜30文字で入力してください' };
    clean.display_name = name;
  }
  if ('bio' in clean) clean.bio = String(clean.bio ?? '').trim(); // null は受け付けない列（第1193便）
  if ('dm_disabled' in clean) clean.dm_disabled = clean.dm_disabled === true;
  if ('link_url' in clean) {
    const { url, error } = normalizeLinkUrl(String(clean.link_url ?? ''));
    if (error) return { ok: false, error };
    clean.link_url = url;
  }
  const { data, error } = await createServiceClient()
    .from('x_profiles').update(clean)
    .eq('id', r.shop.profile.id).eq('auth_user_id', r.shop.ownerId).eq('kind', 'shop')
    .select('id');
  if (error || !data || data.length === 0) {
    console.error('[xStaff] プロフィールを保存できなかった', salonId, error?.code, error?.message);
    const jp = /[ぁ-んァ-ン一-龥]/.test(error?.message ?? '') ? String(error?.message) : '';
    return { ok: false, error: jp || '保存できませんでした。ページを開き直してから、もう一度お試しください。' };
  }
  return { ok: true };
}
