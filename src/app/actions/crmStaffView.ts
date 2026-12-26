'use server';

import { assertCrm } from '@/app/lib/crm/server/core';
import { CRM_ORIGIN } from '@/lib/crmHost';

// フクエスCRM「スタッフ用ページ（部屋の空き状況）」の専用アドレス（第2183便・2026-12-23・アロマメイ様のご要望）。
// ★ 使えるアドレスは、店ごとにいつも1つ（crm_staff_views・追加SQL_第2183便）。
//   get＝今のアドレスを見る（無ければ作らない）／issue＝作る・作り直す（前のアドレスは開けなくなる）／stop＝止める（行を消す）
//   ★ 第2190便: names_on／names_off＝そのページに女子の名前を出す・出さない（show_names・既定は出さない。追加SQL_第2190便）
// ★ 出せるのは CRM を使える自店だけ（assertCrm）。
// ★ 表がまだ無い（SQL 前）ときは ready:false（設定の画面に「準備中」と出す。CRM のほかの画面には影響しない）。

type LinkResult =
  | { ok: true; ready: boolean; url: string | null; createdAt: string | null; showNames: boolean }
  | { ok: false; error: string };

const missing = (code: string | null | undefined) => code === '42P01' || code === 'PGRST205';
const urlOf = (token: string) => `${CRM_ORIGIN}/crm/rooms/${token}`;

export async function crmStaffViewLink(salonId: number, action: 'get' | 'issue' | 'stop' | 'names_on' | 'names_off'): Promise<LinkResult> {
  const auth = await assertCrm(salonId);
  if (!auth.ok) return auth;
  const svc = auth.svc;

  if (action === 'stop') {
    const { error } = await svc.from('crm_staff_views').delete().eq('salon_id', salonId);
    if (error) return missing(error.code) ? { ok: true, ready: false, url: null, createdAt: null, showNames: false } : { ok: false, error: '止められませんでした。時間をおいてお試しください' };
    return { ok: true, ready: true, url: null, createdAt: null, showNames: false };
  }

  if (action === 'names_on' || action === 'names_off') {
    // ★ 行（専用アドレス）があるお店だけ変えられる。列がまだ無い（SQL 前）ときは、変えられないことを伝える
    const { data: up, error } = await svc.from('crm_staff_views').update({ show_names: action === 'names_on' }).eq('salon_id', salonId).select('salon_id');
    if (error) return { ok: false, error: 'この設定は準備中です。もうしばらくお待ちください' };
    if ((up ?? []).length === 0) return { ok: false, error: '先に「スタッフ用ページを作る」を押してください' };
  }

  if (action === 'issue') {
    // ★ 作り直しても「女子の名前を出す」の設定は残る（upsert は salon_id・token・created_at だけを書く）
    const token = (await import('node:crypto')).randomBytes(18).toString('base64url');
    const createdAt = new Date().toISOString();
    const { error } = await svc.from('crm_staff_views').upsert({ salon_id: salonId, token, created_at: createdAt }, { onConflict: 'salon_id' });
    if (error) return missing(error.code) ? { ok: true, ready: false, url: null, createdAt: null, showNames: false } : { ok: false, error: '作れませんでした。時間をおいてお試しください' };
  }

  // ★ 第2190便: 列の名前を並べずに読む（show_names の列がまだ無い＝SQL 前でも読める）
  const { data, error } = await svc.from('crm_staff_views').select('*').eq('salon_id', salonId).maybeSingle();
  if (error) return missing(error.code) ? { ok: true, ready: false, url: null, createdAt: null, showNames: false } : { ok: false, error: '読めませんでした。時間をおいてお試しください' };
  if (!data) return { ok: true, ready: true, url: null, createdAt: null, showNames: false };
  return { ok: true, ready: true, url: urlOf(String(data.token)), createdAt: String(data.created_at), showNames: (data as { show_names?: unknown }).show_names === true };
}
