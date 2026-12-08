import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { createServiceClient } from '@/app/lib/supabase/service';
import { forwardDiary } from '@/app/lib/diary/forwardDiary';
import { getLinkedXProfileForTherapist } from '@/app/lib/xLink';

// ★★ 第2108便（2026-12-09・カッキーさん）: 写メ日記の予約投稿の見回り（オイルクエスト様のご要望）。
//   POST /api/admin/diary-scheduled  (Authorization: Bearer <CRON_SECRET>)  body: { "apply": true }
//   ・VPS の crontab で5分ごとに呼ぶ。apply が無いときは試し打ち（何を投稿するかを返すだけ）。
//   ・diary_drafts のうち scheduled_at を過ぎたものを、今の「投稿する」と同じ扱いで投稿する:
//       diary_posts に入れる → 各サイトへ転送（forwardDiary）→ 選んでいれば fukuX にも → 下書きを消す → 公開ページを更新
//   ・★ 二重に投稿しない: 始める前に posting_started_at を書く（書けた行だけ投稿する）。
//     途中で落ちたら 15分後にもう一度だけ拾う（そのとき diary_posts に同じ内容が入っていないかを確かめてから）。
//   ・失敗したら last_error に理由を書いて残す（店舗様・セラピストの下書き一覧に出る）。予約は消さない。

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const BATCH = 20;
const STUCK_MIN = 15;

type Row = {
  id: string; therapist_id: number; salon_id: number; title: string | null; content: string | null; images: string[] | null;
  scheduled_at: string; x_crosspost: boolean; x_no_replies: boolean; posting_started_at: string | null;
};

export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ ok: false, error: 'CRON_SECRET is not set' }, { status: 500 });
  if (req.headers.get('authorization') !== `Bearer ${secret}`)
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  let body: { apply?: unknown } = {};
  try { body = (await req.json()) as typeof body; } catch { /* body なしでも動く（試し打ち） */ }
  const apply = body.apply === true;

  const svc = createServiceClient();
  const now = new Date();
  const stuckBefore = new Date(now.getTime() - STUCK_MIN * 60 * 1000).toISOString();
  const { data, error } = await svc.from('diary_drafts')
    .select('id, therapist_id, salon_id, title, content, images, scheduled_at, x_crosspost, x_no_replies, posting_started_at')
    .not('scheduled_at', 'is', null)
    .lte('scheduled_at', now.toISOString())
    .or(`posting_started_at.is.null,posting_started_at.lt."${stuckBefore}"`)
    .order('scheduled_at', { ascending: true })
    .limit(BATCH);
  if (error) return NextResponse.json({ ok: false, error: '予約を読めなかった: ' + error.message }, { status: 500 });
  const rows = (data ?? []) as Row[];
  if (!apply) return NextResponse.json({ ok: true, apply: false, due: rows.map((r) => ({ id: r.id, therapistId: r.therapist_id, scheduledAt: r.scheduled_at })) });

  const results: Array<{ id: string; ok: boolean; note: string }> = [];
  const touchedSalons = new Set<number>();
  for (const r of rows) {
    // ★ 始める前に印を書く（書けた行だけ投稿する＝同じ予約を2つの見回りが同時に投稿しない）
    const claim = svc.from('diary_drafts').update({ posting_started_at: now.toISOString() }).eq('id', r.id);
    const { data: got } = await (r.posting_started_at ? claim.eq('posting_started_at', r.posting_started_at) : claim.is('posting_started_at', null)).select('id');
    if (!got || got.length === 0) { results.push({ id: r.id, ok: false, note: 'ほかの見回りが投稿中' }); continue; }

    const title = (r.title ?? '').trim();
    const content = (r.content ?? '').trim();
    const images = (r.images ?? []).filter((u) => typeof u === 'string' && u !== '');
    const fail = async (why: string) => {
      await svc.from('diary_drafts').update({ last_error: why.slice(0, 200), posting_started_at: null, scheduled_at: null }).eq('id', r.id);
      results.push({ id: r.id, ok: false, note: why });
    };
    if (!title && !content && images.length === 0) { await fail('中身が空だったため投稿しませんでした'); continue; }

    // ★ 途中で落ちた予約を拾い直したとき: すでに同じ日記が入っていれば、入れ直さない
    let diaryId: string | null = null;
    if (r.posting_started_at) {
      let q = svc.from('diary_posts').select('id').eq('therapist_id', r.therapist_id).gte('created_at', r.posting_started_at);
      q = title ? q.eq('title', title) : content ? q.eq('content', content) : q.contains('images', images);
      const { data: dup } = await q.limit(1);
      if (dup && dup.length > 0) diaryId = String(dup[0].id);
    }
    if (!diaryId) {
      const { data: posted, error: pErr } = await svc.from('diary_posts').insert({
        therapist_id: r.therapist_id, salon_id: r.salon_id, images, title: title || null, content: content || null,
      }).select('id').single();
      if (pErr || !posted) { await fail('投稿できませんでした（' + (pErr?.message ?? '不明') + '）。予約をやめて、下書きに戻しました'); continue; }
      diaryId = String(posted.id);
    }

    // ★ 各サイトへの転送（今の「投稿する」と同じ）。★ 失敗しても投稿は成立（記録は diary_forward_log に残り、再送の見回りが拾う）
    let fwd = '';
    try {
      const f = await forwardDiary(diaryId, true) as { 宛先?: Array<{ status?: string }> };
      const sent = (f?.宛先 ?? []).filter((x) => x.status === 'sent').length;
      fwd = sent > 0 ? `他媒体へ ${sent} 件` : '';
    } catch (e) {
      console.error('[diary-scheduled] 転送に失敗', diaryId, e instanceof Error ? e.message : 'unknown');
    }

    // ★ fukuX にも（予約のときに選んでいて、いまも連携しているときだけ）
    let xNote = '';
    if (r.x_crosspost) {
      try {
        const { data: t } = await svc.from('therapists').select('user_id').eq('id', r.therapist_id).maybeSingle();
        const linked = await getLinkedXProfileForTherapist((t?.user_id as string | null) ?? null);
        const xBody = title && content ? `${title}\n\n${content}` : (title || content);
        if (linked && (xBody.length > 0 || images.length > 0)) {
          const { error: xErr } = await svc.from('x_posts').insert({
            author_profile_id: linked.profileId, body: xBody || null, images: images.slice(0, 1), replies_disabled: r.x_no_replies,
          });
          xNote = xErr ? 'fukuX は失敗' : 'fukuX にも';
          if (xErr) console.error('[diary-scheduled] fukuX 同時投稿に失敗', r.id, xErr.message);
        } else {
          xNote = 'fukuX は連携していないため投稿せず';
        }
      } catch (e) {
        console.error('[diary-scheduled] fukuX の確認に失敗', r.id, e instanceof Error ? e.message : 'unknown');
      }
    }

    // ★ 投稿できたので下書き（予約）を消す。★ 画像は投稿で使うので残す
    await svc.from('diary_drafts').delete().eq('id', r.id);
    touchedSalons.add(Number(r.salon_id));
    results.push({ id: r.id, ok: true, note: ['投稿', fwd, xNote].filter(Boolean).join('・') });
  }

  // ★ 公開ページ（サロン・セラピストの日記）を更新
  if (touchedSalons.size > 0) {
    revalidatePath('/salon/[id]', 'layout');
    revalidatePath('/therapist/[id]', 'layout');
    revalidatePath('/hp/[slug]', 'layout');
  }
  return NextResponse.json({ ok: true, apply: true, posted: results.filter((x) => x.ok).length, results });
}
