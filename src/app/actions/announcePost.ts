'use server';

import { createClient } from '@/app/lib/supabase/server';
import { createServiceClient } from '@/app/lib/supabase/service';
import { ADMIN_UUID } from '@/app/lib/admin';
import { staffMayOperate } from '@/app/lib/opsStaff';
import {
  announceFingerprint,
  judgeManualPost,
  manualPostMessage,
  shouldAutoPost,
  autoStateMessage,
  rotationCycleMessage,
  autoPostTimeLabel,
} from '@/lib/announceAuto';
import { applyAnnouncePhoto, listAnnouncePhotoTherapists } from '@/app/lib/announcePhoto';
import { ANNOUNCE_DAILY_LIMIT, announceDailyLimit, announceLimitMessage, announceScheduleFromRow, announceScheduleMessage, type AnnounceScheduleSetting } from '@/lib/announceSchedule';
import { ARTICLE_PHOTO_MAX, normalizeArticlePhotoIds } from '@/lib/articlePhotoPick';

// お知らせの手動配信（第68便・設計メモ 追記37 §191 守り3 / §192）。
//
// ★★★ なぜ画面から直に書かせるのをやめたか
//   「再投稿」は published_at を now() にするだけの操作で、画面から直に書けていた。
//     ・押した回数に上限が無い    → フクエスTOPの1枠を1店が押し続けて占有できる
//     ・押した記録が残らない      → 「その日に手動があったか」が誰にも分からない
//   ★ 後者のほうが重い。自動配信のスキップ判定（§192）が**成り立たなくなる**。
//   → 押す口をここ1つにして、押した事実を salon_announce_state に残す。
//
// ★★ 30分の待ちは【同じ本文を押し直したとき】だけ。新しく書いたものは即出す（§191）。
//   ★ 書いたものが出ないのは、オーナー様から見て「壊れている」。
//
// ★ 判定そのものは src/lib/announceAuto.ts の純粋関数（自己点検あり）。
//   ここは【DBを読んで渡し、結果のとおりに書く】だけ。判断をこのファイルに書かない。
//
// ★ 'use server' ファイルは async 関数以外を export できない（Next のビルド時チェック）。

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

// ★ 第500便（カッキーさん）: お知らせは 1日5回まで（朝6時区切り・★ 自動配信も1回に数える）。
//   数えるのは salon_rank_events の announce_manual / announce_auto（フクエスTOPが動いた回）。
//   ★ 新規（画面から直に INSERT）は DB のトリガ announcements_daily_limit_guard が止める。★ 再投稿はここで止める。
//   ★ 表がまだ無い（SQL 前）・読めないときは null ＝ 止めない（今までどおり動かす）。
// ★★ 第1965便（2026-11-12・カッキーさん）: コネックエフで自動投稿の時刻を設定して ON にした店は、手動と自動を合わせて 1日10回まで。
//   上限の数字と文は src/lib/announceSchedule.ts（announceDailyLimit・announceLimitMessage）。新規の INSERT を止めるトリガも 追加SQL_第1965便 で同じ決まりに。

/** その店が「決めた時刻で自動投稿」の店か（設定が ON・コネックエフに切り替え済み）。★ 表が無い・読めないときは null ＝ 今までどおり */
async function readAnnounceSchedule(svc: ReturnType<typeof createServiceClient>, salonId: number): Promise<AnnounceScheduleSetting | null> {
  const [sch, salon] = await Promise.all([
    svc.from('conecf_announce_schedule').select('enabled, start_min, end_min, interval_min, times').eq('salon_id', salonId).maybeSingle(),
    svc.from('salons').select('conecf_enabled_at').eq('id', salonId).maybeSingle(),
  ]);
  if (sch.error || salon.error || !sch.data || salon.data?.conecf_enabled_at == null) return null;
  const setting = announceScheduleFromRow(sch.data);
  return setting && setting.enabled ? setting : null;
}

/** 朝6時区切りの「今日」のはじまり（ISO）。★ salon_bump の bump_day と同じ切り方 */
function announceDayStartISO(now: Date): string {
  const jst = new Date(now.getTime() + 9 * 3600_000 - 6 * 3600_000); // JST から6時間引いた日付が「今日」
  const ymd = jst.toISOString().slice(0, 10);
  return new Date(`${ymd}T06:00:00+09:00`).toISOString();
}

async function countAnnounceToday(svc: ReturnType<typeof createServiceClient>, salonId: number, now: Date): Promise<number | null> {
  const { count, error } = await svc
    .from('salon_rank_events')
    .select('id', { count: 'exact', head: true })
    .eq('salon_id', salonId)
    .in('kind', ['announce_manual', 'announce_auto'])
    .gte('created_at', announceDayStartISO(now));
  if (error) return null;
  return count ?? 0;
}

/** その店舗を操作してよいか（オーナー本人・運営）。★ mediaCredentials.ts と同型。 */
async function assertSalonOwner(salonId: number): Promise<Result<{ userId: string }>> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: 'ログインが必要です' };

  const svc = createServiceClient();
  const { data: salon } = await svc.from('salons').select('owner_id').eq('id', salonId).maybeSingle();
  if (!salon) return { ok: false, error: '店舗が見つかりません' };

  const isOwner = (salon.owner_id as string | null) === user.id;
  if (!isOwner && user.id !== ADMIN_UUID && !(await staffMayOperate(user.id, salonId, ['conecf', 'mypage']))) return { ok: false, error: 'この店舗の操作権限がありません' };
  return { ok: true, data: { userId: user.id } };
}

/**
 * 手動でお知らせを出す（再投稿・新規追加のあと）。
 *
 * @param kind 'repost' … 同じお知らせをもう一度出す（★ 押し直しなら30分待つ）
 *             'new'    … いま書いたものを出す（★ 待たせない。行の published_at は既に now）
 *
 * 返すもの:
 *   bumped   フクエスTOPの並びが動いたか
 *   waitMinutes 動かなかったとき、あと何分か
 *   message  そのまま画面に出す文（★ 起きたことを必ず言葉にする）
 */
export async function postAnnouncementManually(input: {
  salonId: string | number;
  announcementId: string;
  kind: 'repost' | 'new';
}): Promise<Result<{ bumped: boolean; waitMinutes: number; message: string }>> {
  const salonId = Number(input.salonId);
  if (!Number.isFinite(salonId)) return { ok: false, error: '店舗の指定が不正です' };
  const guard = await assertSalonOwner(salonId);
  if (!guard.ok) return guard;

  const svc = createServiceClient();
  const now = new Date();

  // ★ 出す1本を読む。★ salon_id も条件に入れる（他店のIDを渡されても動かさない）
  const { data: ann, error: annErr } = await svc
    .from('announcements')
    .select('id, title, content, is_published')
    .eq('id', input.announcementId)
    .eq('salon_id', salonId)
    .maybeSingle();
  if (annErr) return { ok: false, error: annErr.message };
  if (!ann) return { ok: false, error: 'お知らせが見つかりません' };
  // ★ 非公開のものは出さない。出しても表に現れないのに「出しました」と言うことになる
  if (ann.is_published !== true) return { ok: false, error: '非公開のお知らせは配信できません' };

  const { data: state, error: stErr } = await svc
    .from('salon_announce_state')
    .select('last_bump_at, last_bump_fingerprint')
    .eq('salon_id', salonId)
    .maybeSingle();
  if (stErr) return { ok: false, error: stErr.message };

  const fingerprint = announceFingerprint(ann.title as string | null, ann.content as string | null);

  // ★★ 新規は必ず出す。行の published_at はもう now なので、判定に掛けない。
  //   （掛けると「30分前に同じ文面を出していた」ときに、書いたばかりのものが出なくなる）
  const judged = input.kind === 'new'
    ? { bumpFukues: true as const, waitMinutes: 0, kind: 'new' as const }
    : judgeManualPost({
        now,
        fingerprint,
        lastFingerprint: (state?.last_bump_fingerprint as string | null) ?? null,
        lastBumpAt: (state?.last_bump_at as string | null) ?? null,
      });

  // ★ 第500便: 1日5回まで。★ 再投稿で並びが動くときだけ見る（止められる回・新規は数え直さない）
  if (judged.bumpFukues && input.kind === 'repost') {
    const used = await countAnnounceToday(svc, salonId, now);
    const limit = announceDailyLimit((await readAnnounceSchedule(svc, salonId)) !== null);
    if (used != null && used >= limit) return { ok: false, error: announceLimitMessage(limit) };
  }

  // ★ 並びを動かすときだけ published_at を進める（トリガは service role を通す）
  if (judged.bumpFukues && input.kind === 'repost') {
    const { error } = await svc
      .from('announcements')
      .update({ published_at: now.toISOString() })
      .eq('id', input.announcementId)
      .eq('salon_id', salonId);
    if (error) return { ok: false, error: error.message };
  }

  // ★★ 押した事実は【動いても動かなくても】残す。
  //   ここが §192「手動があった日は自動をお休みする」の材料。
  //   ★ 押し直しが30分で止められた日も「手動があった日」。止められたことは店舗の意図と関係ない。
  const patch: Record<string, string | number | null> = {
    salon_id: salonId,
    last_manual_at: now.toISOString(),
    updated_at: now.toISOString(),
  };
  if (judged.bumpFukues) {
    patch.last_bump_at = now.toISOString();
    patch.last_bump_fingerprint = fingerprint;
  }
  const { error: upErr } = await svc
    .from('salon_announce_state')
    .upsert(patch, { onConflict: 'salon_id' });
  // ★ 記録に失敗しても、出たものは出た。嘘をつかないため、ここでは失敗にしない。
  //   ただし黙らない（次の周で「手動があった日」を取りこぼす可能性がある）。
  if (upErr) console.error('[announce] 手動配信の記録に失敗:', upErr.message);

  // ★ 第775便: 出したときだけ、画像なしのお知らせに写真の箱から1枚（★ 自分で付けた画像は触らない・失敗しても止めない）
  if (judged.bumpFukues) await applyAnnouncePhoto(svc, salonId, input.announcementId);

  // ★ 第500便: おすすめランキング（1回5点）と 1日5回の材料。★ フクエスTOPが動いた回だけ残す
  if (judged.bumpFukues) {
    const { error: evErr } = await svc.from('salon_rank_events').insert({ salon_id: salonId, kind: 'announce_manual' });
    if (evErr) console.error('[announce] ランキング用の記録に失敗:', evErr.message);
  }

  return {
    ok: true,
    data: {
      bumped: judged.bumpFukues,
      waitMinutes: judged.waitMinutes,
      // ★ 駅ちかへの書き込みはまだ無い（§195 の5）。'none' ＝ その行を出さない。
      //   送っていないのに「送れませんでした」と書かない
      message: manualPostMessage(
        { bumpFukues: judged.bumpFukues, waitMinutes: judged.waitMinutes, sendToEkichika: true, kind: judged.kind },
        'none',
      ),
    },
  };
}

/**
 * 画面に出すための、その店の自動配信の状態。
 *
 * ★★★ 周（/api/admin/announce-auto）と【同じ判定】から文を作る。
 *   画面が「今日は出ます」と言い、周は出さない——が起きうる形にしない。
 *   ★ 材料の集め方まで周と揃える（対象は auto_rotate かつ公開中）。
 */
export async function getAnnounceState(input: { salonId: string | number }): Promise<
  Result<{
    /** この店の自動配信の時刻（IDから割り当て・選べない）。例 '11:37' */
    autoTimeLabel: string | null;
    /** 「自動で回す」に印の付いた、公開中のお知らせの本数 */
    targetCount: number;
    /** そのまま画面に出す1行 */
    message: string;
    /** 「5本あるので、1本が出るのは 5日に1回です」。0本のときは null */
    cycleMessage: string | null;
    /** ★ 第500便: 今日あと何回お知らせを出せるか（朝6時区切り・自動も含む）。読めないときは null */
    remainingToday: number | null;
    /** ★ 第1965便: 1日の上限（ふつうは5・決めた時刻で自動投稿の店は10） */
    dailyLimit: number;
    /** ★ 第1965便: 決めた時刻（タイマー更新／時刻指定更新）で自動投稿している店か */
    scheduled: boolean;
  }>
> {
  const salonId = Number(input.salonId);
  if (!Number.isFinite(salonId)) return { ok: false, error: '店舗の指定が不正です' };
  const guard = await assertSalonOwner(salonId);
  if (!guard.ok) return guard;

  const svc = createServiceClient();

  // ★ 周と同じ条件で数える（auto_rotate かつ公開中）
  const { count, error: cntErr } = await svc
    .from('announcements')
    .select('id', { count: 'exact', head: true })
    .eq('salon_id', salonId)
    .eq('auto_rotate', true)
    .eq('is_published', true);

  const { data: state, error: stErr } = await svc
    .from('salon_announce_state')
    .select('last_auto_day, rotation_index, last_manual_at')
    .eq('salon_id', salonId)
    .maybeSingle();

  // ★★ 読めなかったときは null を渡す。0件と混ぜない（作法3-5）。
  //   shouldAutoPost が 'unknown' を返し、画面は「読み取れていません」と言う
  const targetCount = cntErr || stErr ? null : (count ?? 0);

  const judged = shouldAutoPost({
    now: new Date(),
    salonId,
    autoTargetCount: targetCount,
    lastAutoDay: (state?.last_auto_day as string | null) ?? null,
    lastManualAt: (state?.last_manual_at as string | null) ?? null,
    rotationIndex: (state?.rotation_index as number | null) ?? null,
  });

  const timeLabel = autoPostTimeLabel(salonId);
  const usedToday = await countAnnounceToday(svc, salonId, new Date());
  // ★ 第1965便: 決めた時刻で出す店は、1行もその設定から作る（周と同じ設定を読む）
  const schedule = await readAnnounceSchedule(svc, salonId);
  if (schedule) {
    const limit = announceDailyLimit(true);
    return {
      ok: true,
      data: {
        autoTimeLabel: null,
        targetCount: targetCount ?? 0,
        message: announceScheduleMessage(schedule, targetCount),
        cycleMessage: null,
        remainingToday: usedToday == null ? null : Math.max(0, limit - usedToday),
        dailyLimit: limit,
        scheduled: true,
      },
    };
  }
  return {
    ok: true,
    data: {
      autoTimeLabel: timeLabel,
      targetCount: targetCount ?? 0,
      // ★ 本数も渡す（★ 画面の2行目を畳んだので、この1行が本数を持つ・2026-09-06）
      message: autoStateMessage(judged, timeLabel, targetCount),
      // ★ 本数の上限は決めていない。代わりに周期を数字で出す（第70便）
      cycleMessage: targetCount === null ? null : rotationCycleMessage(targetCount),
      remainingToday: usedToday == null ? null : Math.max(0, ANNOUNCE_DAILY_LIMIT - usedToday),
      dailyLimit: ANNOUNCE_DAILY_LIMIT,
      scheduled: false,
    },
  };
}

/**
 * ★★ 第775便: お知らせの【写真の箱】を読む（コネックエフのお知らせ画面）。
 *   ★ available=false … SQL（20260924_announce_photo_pool.sql）の前。★ 画面は節を出さない
 */
export async function getAnnouncePhotoBoard(input: { salonId: string | number }): Promise<
  Result<{ available: boolean; photoIds: number[]; therapists: Array<{ id: number; name: string; photoUrl: string }> }>
> {
  const salonId = Number(input.salonId);
  if (!Number.isFinite(salonId)) return { ok: false, error: '店舗の指定が不正です' };
  const guard = await assertSalonOwner(salonId);
  if (!guard.ok) return guard;
  const svc = createServiceClient();
  const therapists = await listAnnouncePhotoTherapists(svc, salonId);
  const { data: st, error } = await svc
    .from('salon_announce_state').select('photo_therapist_ids')
    .eq('salon_id', salonId).maybeSingle();
  if (error) return { ok: true, data: { available: false, photoIds: [], therapists } };
  // ★ 写真が消された方は落として返す（★ 選べない人を選んでいるように見せない）
  const photoIds = normalizeArticlePhotoIds(st?.photo_therapist_ids ?? []).filter((id) => therapists.some((t) => t.id === id));
  return { ok: true, data: { available: true, photoIds, therapists } };
}

/**
 * ★★ 第775便: お知らせの【写真の箱】を保存する。★ salon_announce_state はサーバ側しか書けない表
 *   ★ 他店の方・写真の無い方は入れない。★ 上限（10枚）を超えたら切らずに断る。★ 入れ替えたら直前の1枚は忘れる
 */
export async function saveAnnouncePhotoPool(input: { salonId: string | number; therapistIds: number[] }): Promise<Result<{ photoIds: number[] }>> {
  const salonId = Number(input.salonId);
  if (!Number.isFinite(salonId)) return { ok: false, error: '店舗の指定が不正です' };
  const guard = await assertSalonOwner(salonId);
  if (!guard.ok) return guard;
  const raw = Array.isArray(input.therapistIds) ? input.therapistIds : [];
  const want = normalizeArticlePhotoIds(raw);
  if (raw.length > ARTICLE_PHOTO_MAX || want.length > ARTICLE_PHOTO_MAX) return { ok: false, error: '写真は' + ARTICLE_PHOTO_MAX + '枚までです' };
  const svc = createServiceClient();
  const therapists = await listAnnouncePhotoTherapists(svc, salonId);
  if (want.some((id) => !therapists.some((t) => t.id === id))) {
    return { ok: false, error: '選べない写真が混ざっています。画面を開き直してもう一度お選びください' };
  }
  const { error } = await svc.from('salon_announce_state').upsert(
    { salon_id: salonId, photo_therapist_ids: want, last_photo_therapist_id: null, updated_at: new Date().toISOString() },
    { onConflict: 'salon_id' },
  );
  if (error) return { ok: false, error: '写真を保存できませんでした。時間をおいてお試しください' };
  return { ok: true, data: { photoIds: want } };
}

/**
 * ★★ 第911便（2026-09-27・カッキーさん）: ランダム表示にして【保存】したら、その場で写真の箱から1枚入れる。
 *   ★ 今までは出したとき（自動・再投稿・新規）にしか入らず、画像を外して保存すると次に出すまで画像なしだった。
 *   ★ 対象は【公開中】で【画像なし】のお知らせだけ（★ 自分の画像・前回のランダム写真は触らない）。
 *   ★ 投稿ではない＝1日5回の数・ランキング・並び順には触らない。
 *   返す reason: 'applied' 入れた／'empty_pool' 箱が空（写真を選んでいない）／'skip' 対象外
 */
export async function applyAnnouncePhotoOnSave(input: { salonId: string | number; announcementId: string }): Promise<
  Result<{ reason: 'applied' | 'empty_pool' | 'skip'; imageUrl: string | null }>
> {
  const salonId = Number(input.salonId);
  if (!Number.isFinite(salonId)) return { ok: false, error: '店舗の指定が不正です' };
  const guard = await assertSalonOwner(salonId);
  if (!guard.ok) return guard;
  const svc = createServiceClient();
  const { data: ann } = await svc
    .from('announcements').select('id, image_url, is_published')
    .eq('id', input.announcementId).eq('salon_id', salonId).maybeSingle();
  if (!ann || ann.is_published !== true || ann.image_url) return { ok: true, data: { reason: 'skip', imageUrl: (ann?.image_url as string | null) ?? null } };
  const { changed } = await applyAnnouncePhoto(svc, salonId, input.announcementId);
  if (!changed) return { ok: true, data: { reason: 'empty_pool', imageUrl: null } };
  const { data: after } = await svc.from('announcements').select('image_url').eq('id', input.announcementId).maybeSingle();
  return { ok: true, data: { reason: 'applied', imageUrl: (after?.image_url as string | null) ?? null } };
}
