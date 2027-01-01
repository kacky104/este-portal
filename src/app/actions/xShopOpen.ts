'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/app/lib/supabase/server';
import { ADMIN_UUID } from '@/app/lib/admin';
import { resolveShopXTarget, syncShopXUrl } from '@/app/lib/xShopOpen';
import { autoVerifyMyShop } from '@/app/x/xAffiliation';

// ★★ 第2290便（2027-01-02・カッキーさん）: お店のフクエックス（店舗アカウント）を「開設する」ボタンで作る。決まりは lib/xShopOpen.ts。
// ★ 'use server' のファイルなので、async 関数だけを export する。

const REASON: Record<string, string> = {
  login: 'ログインが切れました。もう一度ログインしてください。',
  denied: 'このお店のフクエックスは開設できません（お店のオーナー様か、運営だけが開設できます）。',
  no_salon: 'お店の情報が見つかりませんでした。マイページを開き直してください。',
  error: '読み込めませんでした。時間をおいて、もう一度お試しください。',
  free_plan: 'フクエックスの店舗アカウントは、有料プランのお店が開設できます。',
  hidden: 'このお店は掲載が始まっていないため、まだ開設できません。',
  stopped: '現在、このお店ではフクエックスを開設できません。運営事務局へお問い合わせください。',
  other_kind: 'このログインには、すでに別の種類のフクエックスのアカウントがあります。運営事務局へお問い合わせください。',
  frozen: 'このお店のフクエックスのアカウントは、現在ご利用いただけません。運営事務局へお問い合わせください。',
};

export async function openShopX(staffSalonId?: number | null): Promise<
  | { ok: true; handle: string; already: boolean; urlSaved: boolean }
  | { ok: false; error: string }
> {
  const t = await resolveShopXTarget(staffSalonId ?? null);
  if (!t.ok) return { ok: false, error: REASON[t.reason] };
  if (t.state === 'opened' && t.handle) {
    // すでに開設済み（2回押し・別のタブ）：店舗情報の URL だけそろえて、成功として返す
    const urlSaved = await syncShopXUrl(t.svc, t.ownerId, t.handle);
    return { ok: true, handle: t.handle, already: true, urlSaved };
  }
  if (t.state !== 'can') return { ok: false, error: REASON[t.state] };

  const displayName = t.salonName.trim().slice(0, 30) || 'お店';
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789'; // 見間違えやすい l・o・0・1 は使わない（/cast のワンタップ開設と同じ）
  let handle = '';
  let profileId: string | null = null;
  for (let i = 0; i < 6 && !profileId; i++) {
    let h = 'fx_';
    for (let j = 0; j < 6; j++) h += chars[Math.floor(Math.random() * chars.length)];
    const { data: row, error } = await t.svc
      .from('x_profiles')
      .insert({ auth_user_id: t.ownerId, kind: 'shop', handle: h, display_name: displayName, bio: '', avatar_url: null })
      .select('id')
      .maybeSingle();
    if (error) {
      const msg = error.message ?? '';
      const unique = error.code === '23505' || /duplicate|unique/i.test(msg);
      if (unique && /handle/i.test(msg)) continue; // ID が重なった → 付け直す
      if (unique) {
        // 同時に押された：できているアカウントを返す
        const again = await resolveShopXTarget(staffSalonId ?? null);
        if (again.ok && again.state === 'opened' && again.handle) {
          const urlSaved = await syncShopXUrl(again.svc, again.ownerId, again.handle);
          return { ok: true, handle: again.handle, already: true, urlSaved };
        }
      }
      console.error('[xShopOpen] お店のアカウントを作れなかった', t.salonId, error.code, msg, error.details, error.hint);
      return { ok: false, error: `開設できませんでした。時間をおいて、もう一度お試しください。（エラー番号: ${error.code ?? '不明'}）` };
    }
    handle = h;
    profileId = (row?.id as string | null) ?? null;
    if (!profileId) break;
  }
  if (!handle) return { ok: false, error: 'IDを決められませんでした。もう一度押してください。' };

  // 認証バッジ（掲載中のお店）。is_verified は DB の見張り（trg_x_profiles_guard）があるので、通る人のやり方で付ける。
  //   ・オーナー本人 … x_shop_auto_verify（本人の行だけ・今までと同じ関数）
  //   ・運営本人 … 自分のログインで直接（今までの /x/admin の作成と同じ）
  //   ・運営スタッフ … ここでは付けない。オーナー様が最初にフクエックスを開いたとき、自動で付く（/x の外枠の autoVerifyMyShop）。
  //   付けられなくても開設は成功のまま（バッジはあとから自動で付く）。
  try {
    const own = await createClient();
    if (!t.proxy) await autoVerifyMyShop(own);
    else if (t.actorId === ADMIN_UUID && profileId) {
      const { error: vErr } = await own.from('x_profiles').update({ is_verified: true }).eq('id', profileId);
      if (vErr) console.error('[xShopOpen] 認証バッジを付けられなかった', t.salonId, vErr.message);
    }
  } catch (e) {
    console.error('[xShopOpen] 認証バッジの処理で例外', t.salonId, e);
  }

  const urlSaved = await syncShopXUrl(t.svc, t.ownerId, handle);
  // 店舗ページの「fukuX」のリンクに出るよう、作り直しを頼む（禁則227：実 URL ではなく雛形で）
  try {
    revalidatePath('/salon/[id]', 'layout');
  } catch { /* 頼めなくても、10分の時間切れで出る */ }
  return { ok: true, handle, already: false, urlSaved };
}
