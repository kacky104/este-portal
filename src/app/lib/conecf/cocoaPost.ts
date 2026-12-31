import { Resend } from 'resend';
import { createServiceClient } from '@/app/lib/supabase/service';
import { COCOA_TEMPLATES_MAX, pickCocoaTemplate, cocoaMailBody, type CocoaTemplate } from '@/lib/conecfCocoa';
import { dayKeyJST } from '@/lib/announceAuto';
import { getCalendarDateJST } from '@/lib/dutyStatus';
import { isConecfStopped } from '@/lib/setPlan';
import { readOpsStop } from '@/app/lib/opsStopServer';

// ココア店長ブログの1店ぶんのメール投稿（第404便・1f 応用）。★ サーバー専用（'use server' ではない）。
// ★ ココアは駅ちかと同じ ranking-deli 系。★ 写メ日記転送（forwardDiary）と同じ Resend で、件名＝タイトル・本文＝本文・添付＝写真1枚。
// ★ 呼ぶ場所：/api/admin/conecf-cocoa（1日1回・全店）／画面の「いま1回投稿」（1店）。

type Svc = ReturnType<typeof createServiceClient>;
const FROM = 'フクエス <diary@send.fukues.com>';
const MAX_IMG_BYTES = 8 * 1024 * 1024;

export type CocoaPostResult = {
  salonId: number;
  posted: boolean;
  templateId?: number;
  title?: string;
  error?: string;
  skipped?: string;
};

function toTemplate(r: Record<string, unknown>): CocoaTemplate {
  return {
    id: Number(r.id), title: String(r.title ?? ''), body: String(r.body ?? ''),
    imageUrl: (r.image_url as string | null) ?? null, isActive: r.is_active !== false,
    sortOrder: Number(r.sort_order ?? 0), lastPostedAt: (r.last_posted_at as string | null) ?? null,
  };
}

async function attachmentOf(imageUrl: string | null): Promise<Array<{ filename: string; content: string }>> {
  if (!imageUrl || !/^https:\/\//.test(imageUrl)) return [];
  try {
    const res = await fetch(imageUrl);
    if (!res.ok) return [];
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_IMG_BYTES) return [];
    const ext = (imageUrl.split('.').pop() || 'jpg').split('?')[0].slice(0, 4);
    return [{ filename: `photo.${ext}`, content: buf.toString('base64') }];
  } catch { return []; }
}

/**
 * ★ 1店に1本投稿する。
 * @param apply false なら送らず「出す予定のもの」を返す（試し）
 * @param markAuto true なら自動投稿として last_auto_day を更新（1日1回の判定に使う）
 */
/**
 * ★ 第474便（カッキーさん）: ココアは駅ちかと同じID/PWの求人サイト。★ 駅ちかのID・PASSが登録されていて
 *   一時停止していない店だけ投稿する（★ 解除・一時停止したら投稿も止まる）。★ 投稿そのものはメールなので鍵は使わない。
 */
export async function hasEkichikaLogin(svc: Svc, salonId: number): Promise<boolean> {
  const { data } = await svc.from('salon_media_credentials').select('is_enabled, password_enc')
    .eq('salon_id', salonId).eq('provider', 'ekichika');
  return (data ?? []).some((c) => c.is_enabled !== false && Boolean(c.password_enc));
}

export async function postCocoaForSalon(svc: Svc, salonId: number, apply: boolean, markAuto: boolean, now = new Date()): Promise<CocoaPostResult> {
  const { data: salon } = await svc.from('salons').select('id, is_hidden, conecf_enabled_at, crm_until').eq('id', salonId).maybeSingle();
  if (!salon || salon.is_hidden) return { salonId, posted: false, skipped: 'salon-hidden' };
  if (!salon.conecf_enabled_at) return { salonId, posted: false, skipped: 'conecf-not-enabled' };
  // ★ 第1243便: セット（コネックエフ＋フクエスCRM）を OFF にした店は投稿しない（手動・自動とも。設定は触らない）
  if (isConecfStopped({ conecfEnabledAt: salon.conecf_enabled_at as string | null, crmUntil: (salon as { crm_until?: string | null }).crm_until ?? null }, getCalendarDateJST())) {
    return { salonId, posted: false, skipped: 'set-plan-off' };
  }
  // ★ 第2218便: 運営が利用を止めている店も投稿しない（手動・自動とも。読めないときは止めない）
  if (await readOpsStop(svc, salonId)) return { salonId, posted: false, skipped: 'ops-stop' };
  // ★ 第474便: 駅ちかのID・PASSが無い（解除・一時停止）なら投稿しない
  if (!(await hasEkichikaLogin(svc, salonId))) return { salonId, posted: false, skipped: 'no-ekichika-login' };

  const { data: st } = await svc.from('conecf_cocoa_settings').select('*').eq('salon_id', salonId).maybeSingle();
  const to = (st?.post_email as string | null)?.trim() ?? '';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return { salonId, posted: false, skipped: 'no-address' };

  const { data: temps } = await svc.from('conecf_cocoa_templates').select('*').eq('salon_id', salonId).eq('is_active', true);
  const pick = pickCocoaTemplate((temps ?? []).map(toTemplate));
  if (!pick) return { salonId, posted: false, skipped: 'no-template' };
  if (!pick.title.trim() && !pick.body.trim()) return { salonId, posted: false, skipped: 'empty' };

  if (!apply) return { salonId, posted: false, templateId: pick.id, title: pick.title, skipped: 'dry-run' };

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { salonId, posted: false, error: 'RESEND_API_KEY 未設定' };
  const resend = new Resend(apiKey);
  const attachments = await attachmentOf(pick.imageUrl);
  const { error } = await resend.emails.send({
    from: FROM, to,
    subject: pick.title.trim() || '店長ブログ',
    // ★ 第1318便: 改行を <br> にして送る（ココアは本文を HTML として表示するので、ただの改行はつながって見える）
    text: cocoaMailBody(pick.body ?? ''),
    ...(attachments.length ? { attachments } : {}),
  });

  const nowIso = now.toISOString();
  if (error) {
    await svc.from('conecf_cocoa_settings').upsert({ salon_id: salonId, last_result: 'failed:' + error.message.slice(0, 120), updated_at: nowIso }, { onConflict: 'salon_id' });
    return { salonId, posted: false, templateId: pick.id, title: pick.title, error: error.message };
  }
  await svc.from('conecf_cocoa_templates').update({ last_posted_at: nowIso, updated_at: nowIso }).eq('id', pick.id);
  const patch: Record<string, unknown> = { salon_id: salonId, last_posted_at: nowIso, last_result: 'sent', updated_at: nowIso };
  if (markAuto) patch.last_auto_day = dayKeyJST(now);
  await svc.from('conecf_cocoa_settings').upsert(patch, { onConflict: 'salon_id' });
  return { salonId, posted: true, templateId: pick.id, title: pick.title };
}

export { COCOA_TEMPLATES_MAX };

// ── ★★ 第1833便: A・B・C の3アカウント（conecf_cocoa_accounts）──
export type CocoaAccountPostResult = CocoaPostResult & { slot: number };

/**
 * ★ 1アカウントに1本投稿する。templateId があればそれ（休み中・無ければ順番に）、無ければ順番に（最後に投稿したのが古いもの）。
 * @param dueAt 自動の周が受け持った予定時刻（★ 送る前に書く＝二重に送らない）。手動は null
 */
export async function postCocoaForAccount(svc: Svc, salonId: number, slot: number, templateId: number | null, apply: boolean, dueAt: string | null, now = new Date()): Promise<CocoaAccountPostResult> {
  const base = { salonId, slot };
  const { data: salon } = await svc.from('salons').select('id, is_hidden, conecf_enabled_at, crm_until').eq('id', salonId).maybeSingle();
  if (!salon || salon.is_hidden) return { ...base, posted: false, skipped: 'salon-hidden' };
  if (!salon.conecf_enabled_at) return { ...base, posted: false, skipped: 'conecf-not-enabled' };
  if (isConecfStopped({ conecfEnabledAt: salon.conecf_enabled_at as string | null, crmUntil: (salon as { crm_until?: string | null }).crm_until ?? null }, getCalendarDateJST())) {
    return { ...base, posted: false, skipped: 'set-plan-off' };
  }
  if (await readOpsStop(svc, salonId)) return { ...base, posted: false, skipped: 'ops-stop' }; // ★ 第2218便
  if (!(await hasEkichikaLogin(svc, salonId))) return { ...base, posted: false, skipped: 'no-ekichika-login' };

  const { data: acc } = await svc.from('conecf_cocoa_accounts').select('post_email').eq('salon_id', salonId).eq('slot', slot).maybeSingle();
  const to = (acc?.post_email as string | null)?.trim() ?? '';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return { ...base, posted: false, skipped: 'no-address' };

  const { data: temps } = await svc.from('conecf_cocoa_templates').select('*').eq('salon_id', salonId).eq('is_active', true);
  const list = (temps ?? []).map(toTemplate);
  const pick = (templateId !== null ? list.find((t) => t.id === templateId) : undefined) ?? pickCocoaTemplate(list);
  if (!pick) return { ...base, posted: false, skipped: 'no-template' };
  if (!pick.title.trim() && !pick.body.trim()) return { ...base, posted: false, skipped: 'empty' };
  if (!apply) return { ...base, posted: false, templateId: pick.id, title: pick.title, skipped: 'dry-run' };

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { ...base, posted: false, error: 'RESEND_API_KEY 未設定' };
  const nowIso = now.toISOString();
  // ★ 自動の周は、送る前に「受け持った予定時刻」を書く（10分後の周がもう一度送らないように）
  if (dueAt) {
    const { error: mErr } = await svc.from('conecf_cocoa_accounts').update({ last_due_at: dueAt, updated_at: nowIso }).eq('salon_id', salonId).eq('slot', slot);
    if (mErr) return { ...base, posted: false, error: '印を書けなかった: ' + mErr.message };
  }
  const resend = new Resend(apiKey);
  const attachments = await attachmentOf(pick.imageUrl);
  const { error } = await resend.emails.send({
    from: FROM, to,
    subject: pick.title.trim() || '店長ブログ',
    text: cocoaMailBody(pick.body ?? ''),
    ...(attachments.length ? { attachments } : {}),
  });
  if (error) {
    await svc.from('conecf_cocoa_accounts').update({ last_result: 'failed:' + error.message.slice(0, 120), updated_at: nowIso }).eq('salon_id', salonId).eq('slot', slot);
    return { ...base, posted: false, templateId: pick.id, title: pick.title, error: error.message };
  }
  await svc.from('conecf_cocoa_templates').update({ last_posted_at: nowIso, updated_at: nowIso }).eq('id', pick.id);
  await svc.from('conecf_cocoa_accounts').update({ last_posted_at: nowIso, last_result: 'sent: ' + pick.title.slice(0, 60), updated_at: nowIso }).eq('salon_id', salonId).eq('slot', slot);
  return { ...base, posted: true, templateId: pick.id, title: pick.title };
}
