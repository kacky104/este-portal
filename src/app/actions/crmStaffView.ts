'use server';

import { assertCrm } from '@/app/lib/crm/server/core';
import { CRM_ORIGIN } from '@/lib/crmHost';

// フクエスCRM「スタッフ用ページ（部屋の空き状況）」の専用アドレス（第2183便・2026-12-23・アロマメイ様のご要望）。
// ★ 使えるアドレスは、店ごとにいつも1つ（crm_staff_views・追加SQL_第2183便）。
//   get＝今のアドレスを見る（無ければ作らない）／issue＝作る・作り直す（前のアドレスは開けなくなる）／stop＝止める（行を消す）
// ★ 出せるのは CRM を使える自店だけ（assertCrm）。
// ★ 表がまだ無い（SQL 前）ときは ready:false（設定の画面に「準備中」と出す。CRM のほかの画面には影響しない）。

type LinkResult =
  | { ok: true; ready: boolean; url: string | null; createdAt: string | null }
  | { ok: false; error: string };

const missing = (code: string | null | undefined) => code === '42P01' || code === 'PGRST205';
const urlOf = (token: string) => `${CRM_ORIGIN}/crm/rooms/${token}`;

export async function crmStaffViewLink(salonId: number, action: 'get' | 'issue' | 'stop'): Promise<LinkResult> {
  const auth = await assertCrm(salonId);
  if (!auth.ok) return auth;
  const svc = auth.svc;

  if (action === 'stop') {
    const { error } = await svc.from('crm_staff_views').delete().eq('salon_id', salonId);
    if (error) return missing(error.code) ? { ok: true, ready: false, url: null, createdAt: null } : { ok: false, error: '止められませんでした。時間をおいてお試しください' };
    return { ok: true, ready: true, url: null, createdAt: null };
  }

  if (action === 'issue') {
    const token = (await import('node:crypto')).randomBytes(18).toString('base64url');
    const createdAt = new Date().toISOString();
    const { error } = await svc.from('crm_staff_views').upsert({ salon_id: salonId, token, created_at: createdAt }, { onConflict: 'salon_id' });
    if (error) return missing(error.code) ? { ok: true, ready: false, url: null, createdAt: null } : { ok: false, error: '作れませんでした。時間をおいてお試しください' };
    return { ok: true, ready: true, url: urlOf(token), createdAt };
  }

  const { data, error } = await svc.from('crm_staff_views').select('token, created_at').eq('salon_id', salonId).maybeSingle();
  if (error) return missing(error.code) ? { ok: true, ready: false, url: null, createdAt: null } : { ok: false, error: '読めませんでした。時間をおいてお試しください' };
  if (!data) return { ok: true, ready: true, url: null, createdAt: null };
  return { ok: true, ready: true, url: urlOf(String(data.token)), createdAt: String(data.created_at) };
}
