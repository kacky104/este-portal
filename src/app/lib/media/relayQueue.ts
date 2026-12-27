// 中継ジョブの出し入れ（第38便・論点② C-2「引き取り型」）。
//
// ★★★ このファイルはサーバー専用。service_role で media_relay_jobs を触る。
//   クライアントから import しないこと（禁則180 と同じ扱い）。
//
//   [Vercel] enqueueRelayJob() でジョブを1件積む
//      ↓ VPS が /api/relay/lease を叩く（外向き）
//   [VPS]    宛先を allowlist で検査 → 駅ちかへ投げる
//      ↓ VPS が /api/relay/result を叩く（外向き）
//   [Vercel] completeRelayJob() で結果を封じ、★ 次のジョブを積む（状態遷移）
//
// ★ 状態遷移そのもの（login → read → write → verify）は第3弾の本体。
//   このファイルは【運び方】だけを持ち、何を運ぶかは知らない。

import { createServiceClient } from '@/app/lib/supabase/service';
import { RELAY_PRIORITY_PURPOSES } from '@/lib/relayPriority';
import { recordMediaAudit } from '@/app/lib/media/mediaAudit';
import {
  buildRelayRequest,
  sealRequest,
  openRequest,
  sealResponse,
  sealContext,
  type RelayRequest,
  type RelayResponse,
} from '@/lib/relayJob';
import type { RelayMultipart } from '@/lib/relayMultipart';
import { noResponseAction, reLeaseAction, isStuckSweepMinute } from '@/lib/relayRetry';
import { WAIT_STATUS, WAIT_SETTLE_SECONDS, WAIT_SCAN_LIMIT, enqueueDecision, planWaiting, type WaitingRow } from '@/lib/relayWait';

/** 何回まで投げ直すか。★ 相手のアカウントが凍る形の事故を避けるため、少なくしてある（§17-1）。 */
export const MAX_ATTEMPTS = 3;

/** 掴んだまま落ちた VPS を待つ時間。過ぎたら別の周が拾い直してよい。 */
export const DEFAULT_LEASE_SECONDS = 120;

export type RelayPurpose =
  | 'login'
  | 'read_work'
  | 'read_girls'   // ★ 媒体側の名簿を読む（第50便）。読むだけ
  | 'read_sokuhime' // ★ 駅ちかの即ヒメ設定画面を読む（第213便）。読むだけ
  | 'sokuhime_check' | 'sokuhime_set' | 'sokuhime_del'   // ★ 即ヒメを押す／消す（第214便）
  | 'read_maillist' // ★ 投稿用メールアドレス一覧を読む（第53便）。読むだけ
  // ★★★ 駅ちかから1人削除する（第228便）。★ 取り返しがつかない唯一の段
  | 'girl_delete'
  // ★★ 駅ちかにセラピストを1人 登録する（第234便）。★ girl_create だけが相手に人を増やす
  | 'girl_create_form'
  | 'girl_create'
  // ★★ 突き返された先を読む（第234便の修正5）。★ 読むだけ
  | 'girl_create_msg'
  // ★★★ 駅ちかの女の子プロフィール更新（第415便）。★ girl_edit だけが書き換える
  | 'girl_edit_form'
  | 'girl_edit'
  // ★ 駅ちかの新着情報の段（第155便）。★ 段名で分けているので既存の段に触らない
  //   ★★ article_save だけが相手を書き換える。★ 5枠のうち【1枠だけ】
  | 'article_list'
  // ★ 新着情報の画像（第162便）
  | 'article_image'
  | 'article_crop'
  | 'article_read'
  | 'article_save'
  | 'article_verify'
  // ★ 写メ日記の段（第94便）。読むだけ
  | 'read_diary_list'
  | 'read_diary_detail'
  | 'write_work'
  | 'verify_work'
  // ★ エステラブの段（第78便）。★ 駅ちかの段名と分けている
  | 'esulove_login'
  | 'esulove_therapists'
  // ★ 写真の段（第107便）。★ upload_photo だけがファイル付き
  | 'read_photo_page'
  | 'upload_photo'
  | 'crop_photo'
  // ★★ 第421便: コネックエフの写真に合わせて1枠消す（読み直して照合）
  | 'delete_photo'
  // ★ エステ魂の段（第109便）。★ 駅ちか・エステラブの段名と分けている
  | 'esutama_login_page'
  | 'esutama_login'
  | 'esutama_roster'
  // ★★ エステ魂のセラピスト設定（第229便）。★ 出勤名簿とは別の画面
  //   ★ esutama_cast_hide だけが相手を書き換える。★ 1人だけ・非表示にする側だけ
  | 'esutama_cast_list'
  | 'esutama_cast_hide'
  | 'esutama_cast_delete' | 'zenkoku_del_list' | 'zenkoku_girl_delete'
  | 'zenkoku_create_list' | 'zenkoku_create_form' | 'zenkoku_create_save' | 'zenkoku_create_find' | 'zenkoku_create_detail' | 'zenkoku_create_photo'
  | 'zenkoku_photo_read' | 'zenkoku_photo_upload' | 'zenkoku_photo_delete' | 'zenkoku_photo_verify' | 'zenkoku_profile_save'  // ★ 第2064便・第2066便
  // ★★ セラピストの新規登録（第232便）。★ esutama_cast_create だけが相手に人を増やす
  | 'esutama_cast_form'
  | 'esutama_cast_create'
  // ★★ エステ魂へ写真を送る（第243便）。★ esutama_photo_save だけが相手の設定を書き換える
  | 'esutama_photo_form'
  | 'esutama_photo_tmp'
  | 'esutama_photo_save'
  // ★★ エステ魂のプロフィール更新（第430便）。★ esutama_edit_save だけが書き換える
  | 'esutama_edit_form'
  | 'esutama_edit_save'
  | 'esutama_work_read'
  | 'esutama_work_save'
  | 'esutama_work_verify'
  // ★ エステ魂の写メ日記（第130便）。★ 代理ログインを通るので段が多い
  //   ★★ esutama_diary_end は【必ず通る】。★ 本人のセッションを残さないため
  | 'esutama_therapist_list'
  | 'esutama_diary_token'
  | 'esutama_diary_proxy'
  | 'esutama_diary_page'
  | 'esutama_diary_post'
  | 'esutama_diary_end'
  // ★ 第2036便: 写メNote の前の同じ内容を消す（esutama_note_delete だけが消す・送り直さない）
  | 'esutama_note_list'
  | 'esutama_note_edit'
  | 'esutama_note_delete'
  | 'esutama_note_verify'
  // ★ 即セラ（第143便）。★ 代理ログインを通るので段が多い
  //   ★★ esutama_sokusera_end は【必ず通る】。★ 本人のセッションを残さないため
  | 'esutama_sokusera_token'
  | 'esutama_sokusera_proxy'
  | 'esutama_sokusera_page'
  | 'esutama_sokusera_start'
  | 'esutama_sokusera_verify'
  | 'esutama_sokusera_end'
  // ★ 第1305便: 駅ちかの上位表示。★ bump_set だけが相手の回数を減らす（送り直さない・lib/relayRetry.ts）
  | 'read_bump'
  | 'bump_set'
  // ★ 第1314便: エステ魂の集客ワンクリックアピール。★ esutama_appeal_set だけが相手の回数を減らす（送り直さない）
  | 'esutama_appeal_read'
  | 'esutama_appeal_set'
  | 'esutama_appeal_verify'
  // ★ 第1799便: エステ魂【オプション】。★ esutama_opt_set だけが相手の回数を減らす（送り直さない）
  | 'esutama_opt_read'
  | 'esutama_opt_set'
  | 'esutama_opt_verify'
  // ★ 第1811便: エステ魂【オプション】の投稿。★ esutama_post_set だけが相手に1件増やす（送り直さない）
  | 'esutama_post_read'
  | 'esutama_post_set'
  | 'esutama_post_verify'
  | 'esutama_post_img_up'
  | 'esutama_post_img_crop'
  // ★ 第1557便: セラピストの並び順。★ girls_sort / esutama_sort_save だけが相手の並びを書き換える（送り直さない）
  | 'girls_sort'
  | 'esutama_sort_read'
  | 'esutama_sort_save'
  // ★ 第2026便: 全国エステランキングの並び順。★ zenkoku_sort_save だけが相手の並びを書き換える（送り直さない）
  | 'zenkoku_sort_read' | 'zenkoku_sort_save'
  // ★ 第1769便: 全国エステランキング。★ zenkoku_day_save だけが相手を書き換える
  | 'zenkoku_login_page' | 'zenkoku_login' | 'zenkoku_roster' | 'zenkoku_day_read' | 'zenkoku_day_save' | 'zenkoku_day_verify'
  // ★ 第2174便: 公式HP（すぐるくん）。読むだけ（ログインと、セラピスト一覧）
  | 'suguru_login_page' | 'suguru_login' | 'suguru_roster' | 'suguru_sch_read' | 'suguru_cell_save' | 'suguru_sch_verify'
  | 'suguru_test_read' | 'suguru_test_set' | 'suguru_test_verify' | 'suguru_test_clear' | 'suguru_test_final'
  | 'zenkoku_wait_read' | 'zenkoku_wait_set'
  | 'zenkoku_news_read' | 'zenkoku_news_set' | 'zenkoku_news_verify' | 'zenkoku_rec_read' | 'zenkoku_rec_set' | 'zenkoku_rec_verify'
  | 'ekimovie_form' | 'ekimovie_list' | 'ekimovie_delete' | 'ekimovie_post' | 'ekimovie_verify'
  | 'ekimag_form' | 'ekimag_post' | 'ekimag_verify'
  | 'cocomov_admin' | 'cocomov_login' | 'cocomov_list' | 'cocomov_copy' | 'cocomov_post' | 'cocomov_verify' | 'cocomov_delete'
  | 'ekirank_read' | 'ekirank_set' | 'ekirank_verify'
  // ★ 第1903便: バニラ。★ vanilla_blog_post / vanilla_blog_delete だけが相手を書き換える（送り直さない）
  | 'vanilla_login' | 'vanilla_top' | 'vanilla_blog_form' | 'vanilla_blog_confirm' | 'vanilla_blog_post' | 'vanilla_blog_list' | 'vanilla_blog_delete'
  // ★ 第2073便: はじめての風俗アルバイト。★ job109_boost_push だけが相手を書き換える（送り直さない）
  | 'job109_login' | 'job109_boost_read' | 'job109_boost_push' | 'job109_boost_verify'
  | 'selftest';

export type LeasedJob = {
  id: string;
  purpose: string;
  attempts: number;
  request: RelayRequest;
};

type JobRow = {
  id: string;
  purpose: string;
  attempts: number;
  request_enc: string;
  status: string;
};

/**
 * ジョブを1件積む。
 * ★ 同じ (salon_id, provider, slot) で走っているジョブがあると、
 *   部分ユニーク索引に弾かれる。これは異常ではなく【順序を守れている】ということなので、
 *   例外にせず 'busy' を返す。
 *
 * ★★★ 第1296便: whenBusy: 'wait' を渡すと、断らずに【順番待ち】（status='waiting'）で入れる。
 *   ★ 順番待ちの行は、走っているジョブを1件に限る索引に数えない。引き取りのついでに、枠が空いたら繰り上げる（promoteWaitingRelayJobs）。
 *   ★ 待てるのは同じ店・サイト・枠で3件まで・15分まで（lib/relayWait.ts）。超えたら今までどおり 'busy'。
 *   ★ 入れるのは【流れの最初の段】（ログイン。文脈に Cookie がまだ無い）だけにすること。途中の段を待たせない。
 *   ★ SQL（追加SQL_第1296便）が未適用だと 'waiting' は check 制約に弾かれる → 今までどおり 'busy' を返す。
 */
export async function enqueueRelayJob(params: {
  salonId: number;
  provider: string;
  slot: number;
  purpose: RelayPurpose;
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
  /**
   * 段と段のあいだで持ち回す状態（src/lib/relayFlow.ts の RelayFlowContext）。
   * ★ セッション Cookie が入るので、request_enc と同じく暗号化して入れる。
   * ★ 単発のジョブ（selftest）には無い。無いジョブは「フローに属していない」という意味になる。
   */
  context?: unknown;
  /** ★ ファイル付き POST（第106便）。★ 検査は buildRelayRequest → assertRelayMultipart */
  multipart?: RelayMultipart;
  /** ★ 第1247便: この時刻（ISO）まで中継は引き取らない（店舗ごとの時刻のずらし）。省略＝すぐ */
  notBefore?: string | null;
  /** ★ 第1296便: 走っているジョブがあるとき、断らずに順番待ちで入れる。省略＝今までどおり断る */
  whenBusy?: 'wait';
  /**
   * ★ 第2053便: 自動の周から始める流れ（cron の1段目）。同じ店・サイト・枠に順番待ちがあるときは、
   *   枠が空いていても割り込まずに断る（順番待ちが先に始まる）。★ 流れの2段目以降には付けない
   */
  yieldToWaiting?: boolean;
}): Promise<{ ok: true; jobId: string; waiting?: boolean } | { ok: false; reason: 'busy'; detail: string }> {
  // ★ 積む前に検査する。DBに入ってから弾くのでは、消し忘れた行が残る
  const request = buildRelayRequest({
    method: params.method,
    url: params.url,
    ...(params.headers ? { headers: params.headers } : {}),
    ...(params.body !== undefined ? { body: params.body } : {}),
    ...(params.multipart !== undefined ? { multipart: params.multipart } : {}),
  });

  const supabase = createServiceClient();
  const jobId = crypto.randomUUID();

  const row = (status: string) => ({
    id: jobId,
    salon_id: params.salonId,
    provider: params.provider,
    slot: params.slot,
    purpose: params.purpose,
    status,
    request_enc: sealRequest(request, jobId),
    ...(params.context === undefined ? {} : { context_enc: sealContext(params.context, jobId) }),
    // ★ 第1247便: 付けないときは列に触れない（列が無い＝SQL 未適用でも今までどおり積める）
    ...(params.notBefore ? { not_before: params.notBefore } : {}),
  });
  const busy = {
    ok: false as const,
    reason: 'busy' as const,
    detail:
      '同じ店舗・媒体・枠で走っているジョブがあるため積まなかった' +
      '（read→変更→write→再read の順序を守るための仕掛け。異常ではない）',
  };

  // ★★★ 第1296便: 順番待ちを頼まれたときだけ、先に待っている件数を見る（押した順を守る・3件まで）。
  //   ★ 頼まれていない流れ（自動の周・読み取り）は、ここで DB を読まない＝今までと同じ動き。
  //   ★ 読めなかったときは 0 件として進む（数えられないことを理由に、操作を断らない）。
  const wantWait = params.whenBusy === 'wait';
  const yieldToWaiting = !wantWait && params.yieldToWaiting === true;
  let waitingCount = 0;
  if (wantWait || yieldToWaiting) {
    const { count, error: wErr } = await supabase
      .from('media_relay_jobs')
      .select('id', { count: 'exact', head: true })
      .eq('salon_id', params.salonId)
      .eq('provider', params.provider)
      .eq('slot', params.slot)
      .eq('status', WAIT_STATUS);
    if (wErr) console.error('[relay] 順番待ちの件数を読めなかった（0件として進む）', wErr.message);
    else waitingCount = count ?? 0;
  }

  let decision = enqueueDecision({ wantWait, slotBusy: false, waitingCount, yieldToWaiting });
  if (decision === 'queue') {
    const { error } = await supabase.from('media_relay_jobs').insert(row('queued'));
    if (!error) return { ok: true, jobId };
    // 23505 = unique_violation（media_relay_jobs_one_active）
    if (error.code !== '23505') throw new Error('ジョブを積めなかった: ' + error.message);
    decision = enqueueDecision({ wantWait, slotBusy: true, waitingCount, yieldToWaiting });
  }
  if (decision === 'wait') {
    // ★ 同じ id で入れ直してよい（上の insert は入っていない）。暗号文は id に紐づいているので、id を変えない
    const { error } = await supabase.from('media_relay_jobs').insert(row(WAIT_STATUS));
    if (!error) return { ok: true, jobId, waiting: true };
    // 23514 = check_violation（追加SQL_第1296便が未適用）。★ 今までどおり断る。ほかの失敗も、操作を落とさず断る側に倒す（黙らない）
    if (error.code === '23514') console.error('[relay] status に waiting を入れられない（追加SQL_第1296便を実行してください）。今までどおり断る');
    else console.error('[relay] 順番待ちで入れられなかった（今までどおり断る）', error.code, error.message);
  }
  return busy;
}

/**
 * ★★★ 第1296便: 順番待ちの行を片づける。引き取り（leaseRelayJob）のついでに毎回呼ぶ。
 *   1. 15分を過ぎたものは、始めずに取りやめる（'expired'）→ 記録に残す。
 *      ★ 繰り上げより先にやる。中継が止まっていた間の操作を、動き出したあとで送らない。
 *   2. 店・サイト・枠ごとにいちばん古い1件を、枠が空いていれば 'queued' に繰り上げる。
 *      ★ 「空いているか」の最後の番は DB の索引（media_relay_jobs_one_active）。まだ動いていれば 23505 で弾かれる＝取り合いにならない。
 *      ★ その前に1回読んで確かめるのは、弾かれるのが分かっている更新を毎回投げないため（と、段と段のすき間を避けるため）。
 * ★ 相手サイトへは行かない。順番待ちが無いときは、DB への問い合わせが1回増えるだけ。
 */
export async function promoteWaitingRelayJobs(): Promise<{ waiting: number; expired: number; promoted: number }> {
  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from('media_relay_jobs')
    .select('id, salon_id, provider, slot, created_at')
    .eq('status', WAIT_STATUS)
    .order('created_at', { ascending: true })
    .limit(WAIT_SCAN_LIMIT);
  if (error) throw new Error('順番待ちを読めなかった: ' + error.message);
  const rows: WaitingRow[] = (data ?? []).map((r) => ({
    id: String(r.id),
    salonId: Number(r.salon_id),
    provider: String(r.provider),
    slot: Number(r.slot),
    createdAt: String(r.created_at),
  }));
  if (rows.length === 0) return { waiting: 0, expired: 0, promoted: 0 };

  const plan = planWaiting(rows, Date.now());
  let expired = 0;
  let promoted = 0;

  for (const r of plan.expire) {
    const { data: closed, error: exErr } = await supabase
      .from('media_relay_jobs')
      .update({
        status: 'expired',
        // ★ 平文の秘密を入れない（error 欄の約束）。何が起きたかだけ書く
        error: '順番待ちのまま上限の時間を過ぎたので、始めずに取りやめた',
        updated_at: new Date().toISOString(),
      })
      .eq('id', r.id)
      .eq('status', WAIT_STATUS)   // ★ 読んでから更新までの間に繰り上がっていたら触らない
      .select('id, context_enc')
      .maybeSingle();
    if (exErr) { console.error('[relay] 順番待ちを取りやめられなかった', r.id, exErr.message); continue; }
    if (!closed) continue;
    expired++;
    // ★ 何の操作だったか（文脈）を知っているのは relayFlow。記録はそちらで書く（★ import が動的な理由は completeRelayJob と同じ）
    try {
      const { recordWaitExpired } = await import('./relayFlow');
      await recordWaitExpired({
        jobId: r.id, salonId: r.salonId, provider: r.provider, slot: r.slot,
        contextEnc: (closed.context_enc as string | null) ?? null,
      });
    } catch (e) {
      console.error('[relay] 順番待ちの取りやめを記録できなかった', r.id, e instanceof Error ? e.message : 'unknown');
    }
  }

  for (const r of plan.promote) {
    // ★ 走っているジョブがある／直前のジョブが閉じたばかり（次の段を積んでいる最中かもしれない）なら、今回は繰り上げない
    const settleISO = new Date(Date.now() - WAIT_SETTLE_SECONDS * 1000).toISOString();
    const { data: active, error: aErr } = await supabase
      .from('media_relay_jobs')
      .select('id')
      .eq('salon_id', r.salonId)
      .eq('provider', r.provider)
      .eq('slot', r.slot)
      .or('status.in.(queued,leased),and(status.eq.done,updated_at.gt.' + settleISO + ')')
      .limit(1);
    if (aErr) { console.error('[relay] 順番待ちの前の様子を読めなかった（今回は繰り上げない）', r.id, aErr.message); continue; }
    if ((active ?? []).length > 0) continue;

    const { data: up, error: upErr } = await supabase
      .from('media_relay_jobs')
      .update({ status: 'queued', updated_at: new Date().toISOString() })
      .eq('id', r.id)
      .eq('status', WAIT_STATUS)
      .select('id')
      .maybeSingle();
    if (upErr) {
      // 23505 = 読んでから更新までの間に、別の流れが枠を取った。★ 異常ではない。次の引き取りでもう一度試す
      if (upErr.code !== '23505') console.error('[relay] 順番待ちを繰り上げられなかった', r.id, upErr.message);
      continue;
    }
    if (up) promoted++;
  }

  return { waiting: rows.length, expired, promoted };
}

/**
 * VPS が1件引き取る。
 * ★ attempts を版番号にした compare-and-swap で掴む（第37便の再送と同じ作法）。
 *   周が重なっても2つのVPSが同じジョブを投げない。
 * ★ leased のまま leased_until を過ぎたものも対象に戻す（落ちたVPSの取りこぼし回収）。
 */
export async function leaseRelayJob(
  leaseSeconds: number = DEFAULT_LEASE_SECONDS,
): Promise<{ job: LeasedJob | null; note: string }> {
  const supabase = createServiceClient();
  const nowISO = new Date().toISOString();

  // ★★★ 第1278便 ③: 「片づけ忘れ」の掃除を、引き取りのついでにやる（5分に1回）。
  //   ★ これまでは6時間ごとの周（/api/admin/relay-purge）だけ。その間、居座ったジョブの店・サイトは何も送れなかった。
  //   ★ 相手サイトへは行かない。DB への問い合わせが1回増えるだけ。失敗しても引き取りは止めない。
  if (isStuckSweepMinute(Date.now())) {
    try {
      await expireStuckRelayJobs({ apply: true });
    } catch (e) {
      console.error('[relay] 引き取りのついでの掃除に失敗（引き取りは続ける）', e instanceof Error ? e.message : 'unknown');
    }
  }

  // ★★★ 第1296便: 順番待ちの片づけ（取りやめ・繰り上げ）。★ 引く前にやる＝繰り上げたジョブを、この引き取りでそのまま渡せる。
  //   ★ 失敗しても引き取りは止めない（全店・全サイトの送信がここを通る）。
  try {
    await promoteWaitingRelayJobs();
  } catch (e) {
    console.error('[relay] 順番待ちの片づけに失敗（引き取りは続ける）', e instanceof Error ? e.message : 'unknown');
  }

  for (let tries = 0; tries < 8; tries++) {
    // ★ 第1247便: 「この時刻まで引き取らない」（店舗ごとの時刻のずらし・not_before）。null＝すぐ。
    //   ★★ 列が無い（SQL 未適用）と引けなくなり【中継が全部止まる】ので、その条件だけ外してもう一度引く（console.error は出す）。
    // ★★ 第2110便（案C）: 出勤をサイトへ送る段（読む・保存・確かめる）を先に引き取る（lib/relayPriority.ts）。無ければ今までどおり古い順
    const pick = (withNotBefore: boolean, priority = false) => {
      let q = supabase
        .from('media_relay_jobs')
        .select('id, purpose, attempts, request_enc, status')
        .or('status.eq.queued,and(status.eq.leased,leased_until.lt.' + nowISO + ')');
      if (withNotBefore) q = q.or('not_before.is.null,not_before.lte.' + nowISO);
      if (priority) q = q.in('purpose', [...RELAY_PRIORITY_PURPOSES]);
      return q.lt('attempts', MAX_ATTEMPTS).order('created_at', { ascending: true }).limit(1);
    };
    let { data, error } = await pick(true, true);
    if (error || (data ?? []).length === 0) ({ data, error } = await pick(true));
    if (error && /not_before/.test(error.message ?? '')) {
      console.error('[relay] not_before の列が無いため、ずらしを無視して引く（追加SQL_第1247便を実行してください）:', error.message);
      ({ data, error } = await pick(false));
    }

    if (error) throw new Error('ジョブを引けなかった: ' + error.message);
    const row = (data ?? [])[0] as JobRow | undefined;
    if (!row) return { job: null, note: '対象件数:0（積まれているジョブが無い）' };

    // ★★★ 第1278便 ④: 掴んだまま戻らなかった【書き換える段】は、もう一度渡さない。
    //   ★ status が 'leased' のままここへ来る＝結果の報告が来ないまま期限が切れた（送った直後に VPS が落ちた、など）。
    //     もう一度渡すと、出勤の保存・登録・写メ日記の投稿を二度送ることになる。
    //   ★ 読むだけの段とログインは、今までどおり渡す（lib/relayRetry.ts）。
    if (row.status === 'leased' && reLeaseAction(row.purpose) === 'stop_write') {
      const { data: closed, error: clErr } = await supabase
        .from('media_relay_jobs')
        .update({
          status: 'failed',
          leased_until: null,
          error: '結果の報告が来ないまま期限が切れた。相手を書き換える段なので送り直さずに打ち切った',
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id)
        .eq('status', 'leased')
        .eq('attempts', row.attempts)   // ★ 読んでから更新までの間に閉じられていたら触らない
        .select('id, salon_id, provider, slot')
        .maybeSingle();
      if (clErr) throw new Error('ジョブを打ち切れなかった: ' + clErr.message);
      if (closed) {
        await recordMediaAudit({
          salonId: closed.salon_id as number,
          provider: closed.provider as string,
          slot: closed.slot as number,
          event: 'relay_expired',
          outcome: 'stopped',
          detail: { purpose: row.purpose, attempts: row.attempts, reason: 'no_report_write' },
          jobId: row.id,
        });
      }
      continue;   // 次の候補へ
    }

    // ★ 第1840便: 動画を送る段は長くかかる（VPS が動画を取り、駅ちかへ最大256MBを送る・relay.sh の上限は300秒）。
    //   ★ 期限が先に切れると「報告が来ないまま期限切れ（書き換える段なので打ち切り）」になるので、この段だけ長く持たせる
    const effLease = row.purpose === 'ekimovie_post' ? Math.max(leaseSeconds, 600) : leaseSeconds;
    const until = new Date(Date.now() + effLease * 1000).toISOString();
    const { data: updated, error: upErr } = await supabase
      .from('media_relay_jobs')
      .update({
        status: 'leased',
        attempts: row.attempts + 1,
        leased_at: new Date().toISOString(),
        leased_until: until,
        updated_at: new Date().toISOString(),
      })
      .eq('id', row.id)
      .eq('attempts', row.attempts) // ★ ここが compare-and-swap
      .select('id')
      .maybeSingle();

    if (upErr) throw new Error('ジョブを掴めなかった: ' + upErr.message);
    if (!updated) continue; // 他の周に先を越された。次の候補へ

    return {
      job: {
        id: row.id,
        purpose: row.purpose,
        attempts: row.attempts + 1,
        // ★ openRequest は復号したあと、もう一度 allowlist を通す
        request: openRequest(row.request_enc, row.id),
      },
      note: '引き取った',
    };
  }
  return { job: null, note: '取り合いが続いたので今回は諦めた（次の周で拾う）' };
}

/**
 * VPS から結果を受け取って閉じる。
 * ★ 中身は封をして（暗号化して）から入れる。http_status と bytes だけ平文で置き、
 *   復号せずに様子が見られるようにする。
 */
export async function completeRelayJob(params: {
  jobId: string;
  response?: RelayResponse;
  error?: string;
  /**
   * ★ 第1278便: 相手サイトから返事が無かった（VPS の curl が時間切れ・接続できない＝status 0）。
   *   読むだけの段は積み直す（3回まで）。書き換える段は1回で打ち切る（lib/relayRetry.ts）。
   */
  noResponse?: boolean;
}): Promise<{ ok: boolean; note: string }> {
  const supabase = createServiceClient();

  const { data: row, error: selErr } = await supabase
    .from('media_relay_jobs')
    // ★ 監査ログに「誰の・どの枠の・何の処理か」を残すので、ここで一緒に読む
    // ★ 第41便: フローを進めるので context_enc も読む
    .select('id, status, attempts, salon_id, provider, slot, purpose, context_enc')
    .eq('id', params.jobId)
    .maybeSingle();

  if (selErr) throw new Error('ジョブを読めなかった: ' + selErr.message);
  if (!row) return { ok: false, note: '知らない jobId' };
  if (row.status !== 'leased') {
    // ★ 二重報告。黙って上書きすると、後から来た古い結果で新しい状態を壊す
    return { ok: false, note: '掴まれていないジョブへの結果報告（status=' + row.status + '）。無視した' };
  }

  // ★★★ 第1278便 ①②: 返事が無かった。★ ここで必ず閉じる（これまでは受け口が 400 で断り、「送っている途中」のまま残っていた）。
  if (params.noResponse === true) {
    const action = noResponseAction({ purpose: String(row.purpose), attempts: Number(row.attempts), maxAttempts: MAX_ATTEMPTS });
    const patch = {
      status: action === 'retry' ? 'queued' : 'failed',
      error: action === 'stop_write'
        ? '相手サイトから返事が無かった。相手を書き換える段なので送り直さずに打ち切った'
        : '相手サイトから返事が無かった',
      leased_until: null,
      updated_at: new Date().toISOString(),
    };
    // ★ 投げ直すときは1分あける（返事をしない相手へ、同じ周の中で立て続けに3回投げない）。
    //   ★ not_before の列が無い環境（SQL 未適用）では、その指定を外してもう一度（★ 閉じられないのがいちばん困る）。
    const close = (withNotBefore: boolean) => supabase
      .from('media_relay_jobs')
      .update(withNotBefore ? { ...patch, not_before: new Date(Date.now() + 60 * 1000).toISOString() } : patch)
      .eq('id', params.jobId)
      .eq('status', 'leased');
    let { error: nrErr } = await close(action === 'retry');
    if (nrErr && action === 'retry' && /not_before/.test(nrErr.message ?? '')) ({ error: nrErr } = await close(false));
    if (nrErr) throw new Error('返事の無かったジョブを閉じられなかった: ' + nrErr.message);
    if (action !== 'retry') {
      await recordMediaAudit({
        salonId: row.salon_id as number,
        provider: row.provider as string,
        slot: row.slot as number,
        // ★ 書き換える段は「届いたかどうか分からない」（relay_expired の文）。読むだけの段は「接続に続けて失敗」（relay_gave_up の文）
        event: action === 'stop_write' ? 'relay_expired' : 'relay_gave_up',
        outcome: 'stopped',
        detail: { purpose: row.purpose as string, attempts: row.attempts, reason: 'no_response' },
        jobId: params.jobId,
      });
    }
    return {
      ok: true,
      note: action === 'retry' ? '返事が無かった。次の周で投げ直す（読むだけの段）'
        : action === 'give_up' ? '返事が無いまま3回になったので諦めた'
        : '返事が無かった。書き換える段なので送り直さずに打ち切った',
    };
  }

  if (params.error) {
    const giveUp = row.attempts >= MAX_ATTEMPTS;
    await supabase
      .from('media_relay_jobs')
      .update({
        status: giveUp ? 'failed' : 'queued', // ★ 上限までは積み直す
        error: params.error.slice(0, 500),
        leased_until: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', params.jobId);

    // ★★ 監査に残すのは【終端だけ】。投げ直しの途中経過は業務のできごとではない。
    //   毎回書くと、店舗の画面が「失敗しました」で埋まって、本当に止まった行が読めなくなる。
    if (giveUp) {
      // ★ 宛先の検査で弾かれたものは、回数の問題ではないので別の名前で残す
      const rejected = params.error.includes('allowlist');
      await recordMediaAudit({
        salonId: row.salon_id as number,
        provider: row.provider as string,
        slot: row.slot as number,
        event: rejected ? 'relay_rejected' : 'relay_gave_up',
        outcome: 'stopped',
        detail: { purpose: row.purpose as string, attempts: row.attempts },
        jobId: params.jobId,
      });
    }

    return { ok: true, note: giveUp ? '3回失敗したので諦めた' : '失敗。次の周で投げ直す' };
  }

  const res = params.response;
  if (!res) return { ok: false, note: '結果も失敗理由も無い報告' };

  // ★★★ 第2194便（2026-12-28・Supabase のディスクが 8GB → 12GB に広がった件）: 終わった行に、大きな中身を残さない。
  //   それまで: 返事（response_enc・出勤ページは 2MB 超）を必ず保存し、中身を消すのは VPS の crontab（6時間おきの relay-purge）まかせだった。
  //   その crontab が 11/15 0:40 を最後に止まり、31万件ぶん・約5.4GB（7割が response_enc）がたまった。1日 約135MB ずつ増えていた。
  //   ・返事は、この場で（下の advanceRelayFlow で）処理する。保存したものを読むのは疎通確認（/api/admin/relay-selftest）だけ
  //     → 疎通確認の行だけ今までどおり保存する。ほかの行は【最初から保存しない】。
  //   ・送る中身（request_enc）と持ち回り（context_enc）は、終わったあとは使わない → ここで空にする（context は上で読んだ row の分を使う）。
  //   ・時刻・状態・http_status・bytes・error は今までどおり残る（調査に使うのはこちら）。
  //   ★ 消し忘れの見張りは DB の中の定期の仕事（追加SQL_第2194便・pg_cron）。VPS の crontab には頼らない。
  const keepResponse = row.purpose === 'selftest';
  const doneAt = new Date().toISOString();
  await supabase
    .from('media_relay_jobs')
    .update({
      status: 'done',
      ...(keepResponse
        ? { response_enc: sealResponse(res, params.jobId) }
        : { response_enc: null, request_enc: '(purged)', context_enc: null, purged_at: doneAt }),
      http_status: res.status,
      bytes: res.bodyPacked.length,
      error: null,
      leased_until: null,
      updated_at: doneAt,
    })
    .eq('id', params.jobId);

  // ★★ 成功した「往復」を、成功した「ログイン」と混同しない。
  //   302 が返ったことと、ログインできたことは別の話。応答を解釈するのは
  //   advanceRelayFlow の仕事なので、login / read_work / write_work / verify_work の
  //   監査ログは【そちらで書く】。ここで書くと「送ったつもり」の監査ログになる。
  //   ★ 疎通確認だけは、解釈の余地なく「疎通を試した」と言えるので残す。
  if (row.purpose === 'selftest') {
    await recordMediaAudit({
      salonId: row.salon_id as number,
      provider: row.provider as string,
      slot: row.slot as number,
      event: 'selftest',
      outcome: 'ok',
      detail: { httpStatus: res.status, bytes: res.bodyPacked.length },
      jobId: params.jobId,
    });
  }

  // ★★★ ここが状態遷移の場所（第3弾の本体）。第41便で advanceRelayFlow を繋いだ。
  //   login の応答を見て read_work を積む／読めたらログイン成功として監査に残す、を向こうでやる。
  //
  // ★★ import が動的なのは【循環を静的に作らないため】。
  //   relayFlow は enqueueRelayJob（このファイル）を使う。ここから relayFlow を
  //   static import すると相互参照になる。★ ここを普通の import に直さないこと。
  //
  // ★★ フローが進まなくても、結果を受け取ったこと自体は成功として返す。
  //   ここで例外を投げると VPS が「結果を渡せなかった」と見なして投げ直し、
  //   同じ応答をもう一度処理することになる（＝二重に進む）。
  let flowNote = '';
  if (row.context_enc) {
    try {
      const { advanceRelayFlow } = await import('./relayFlow');
      const r = await advanceRelayFlow({
        jobId: params.jobId,
        salonId: row.salon_id as number,
        provider: row.provider as string,
        slot: row.slot as number,
        purpose: row.purpose as string,
        contextEnc: row.context_enc as string,
        response: res,
      });
      flowNote = ' / ' + r.note;
    } catch (e) {
      // ★ 黙らない。フローが進まなかったことは Vercel のログに必ず残す
      console.error('[relay] advanceRelayFlow が落ちた', params.jobId, (e as Error).message);
      flowNote = ' / ★ 次の段へ進めなかった（ログを見ること）';
    }
  }

  return { ok: true, note: '結果を受け取った' + flowNote };
}

/**
 * ★★★ 掴まれたまま上限に達したジョブを 'expired' に落とす。
 *
 *   VPS が lease した直後に落ちると、その行は status='leased' のまま残る。
 *   attempts < MAX_ATTEMPTS のうちは leaseRelayJob() が leased_until 超過分として
 *   拾い直すが、**3回目で落ちた行は誰も拾わない**:
 *     ・lease は attempts < MAX_ATTEMPTS で絞っているので拾わない
 *     ・result は VPS からしか来ないので閉じられない
 *   → status in ('queued','leased') の部分ユニーク索引に残り続け、
 *     **その (salon_id, provider, slot) は以後ずっと enqueue が busy になる。**
 *     出勤の書き込みが「静かに始まらない」形で止まる（第37便 §2 と同じ形）。
 *
 * ★ leased_until を過ぎてさらに猶予を置いてから落とす。遅れて届いた result で
 *   completeRelayJob() が閉じられる可能性を、こちらから潰さないため。
 * ★ 落とすだけで、投げ直しはしない。3回失敗しているものを自動で再開すると、
 *   §2「ログインに CAPTCHA が無い＝失敗が安く見える」の事故に近づく。人が見る。
 */
export const STUCK_GRACE_MINUTES = 10;

export async function expireStuckRelayJobs(
  opts: { apply?: boolean; graceMinutes?: number } = {},
): Promise<{ expired: number; ids: string[] }> {
  const supabase = createServiceClient();
  const grace = opts.graceMinutes ?? STUCK_GRACE_MINUTES;
  const cutoff = new Date(Date.now() - grace * 60 * 1000).toISOString();

  const { data: rows, error: selErr } = await supabase
    .from('media_relay_jobs')
    // ★ 監査ログに「どの店舗の・どの枠が」打ち切られたかを残すので一緒に読む
    .select('id, salon_id, provider, slot, purpose')
    .eq('status', 'leased')
    .lt('leased_until', cutoff)
    .gte('attempts', MAX_ATTEMPTS);

  if (selErr) throw new Error('居座ったジョブを読めなかった: ' + selErr.message);
  const ids = (rows ?? []).map((r) => r.id as string);
  if (ids.length === 0 || opts.apply !== true) return { expired: 0, ids };

  const { data, error } = await supabase
    .from('media_relay_jobs')
    .update({
      status: 'expired',
      leased_until: null,
      // ★ 平文の秘密を入れない（error 欄の約束）。何が起きたかだけ書く
      error: 'VPSが掴んだまま戻らず、上限回数に達していたので打ち切った（掃除の周）',
      updated_at: new Date().toISOString(),
    })
    .in('id', ids)
    .eq('status', 'leased') // ★ 読んでから更新までの間に閉じられていたら触らない
    .select('id');

  if (error) throw new Error('居座ったジョブを打ち切れなかった: ' + error.message);

  // ★★ 実際に打ち切れた行だけ記録する。読んだ時点の ids ではない
  //   （読んでから更新までの間に閉じられた行は触っていないので、監査にも書かない）。
  const byId = new Map((rows ?? []).map((r) => [r.id as string, r]));
  for (const r of data ?? []) {
    const src = byId.get(r.id as string);
    if (!src) continue;
    await recordMediaAudit({
      salonId: src.salon_id as number,
      provider: src.provider as string,
      slot: src.slot as number,
      event: 'relay_expired',
      outcome: 'stopped',
      // ★ 第1275便: どの段で切れたかも残す（relay_gave_up と同じ）。「出勤をサイトへ」に出すかどうかを決める材料（lib/workProblem.ts）
      detail: { graceMinutes: grace, purpose: String((src as { purpose?: unknown }).purpose ?? '') },
      jobId: r.id as string,
    });
  }

  return { expired: (data ?? []).length, ids };
}

/**
 * 終わったジョブの中身を消す。★ 秘密が残り続ける場所を作らない。
 * メタ（誰の・いつ・どの purpose・httpステータス）は監査のため残す。
 *
 * ★ apply 既定 false（試し打ち）。何件消すつもりかだけ返す。
 *   取り込み・日記の再送と同じ作法（第36便）。
 */
export async function purgeRelayJobs(
  opts: { apply?: boolean; olderThanMinutes?: number } = {},
): Promise<{ purged: number }> {
  const supabase = createServiceClient();
  const olderThanMinutes = opts.olderThanMinutes ?? 60;
  const cutoff = new Date(Date.now() - olderThanMinutes * 60 * 1000).toISOString();

  if (opts.apply !== true) {
    const { count, error } = await supabase
      .from('media_relay_jobs')
      .select('id', { count: 'exact', head: true })
      .is('purged_at', null)
      .in('status', ['done', 'failed', 'expired'])
      .lt('updated_at', cutoff);
    if (error) throw new Error('掃除の下見に失敗: ' + error.message);
    return { purged: count ?? 0 };
  }

  const { data, error } = await supabase
    .from('media_relay_jobs')
    // ★ context_enc にもセッション Cookie が入る（第41便）。一緒に消すこと
    .update({
      request_enc: '(purged)',
      response_enc: null,
      context_enc: null,
      purged_at: new Date().toISOString(),
    })
    .is('purged_at', null)
    .in('status', ['done', 'failed', 'expired'])
    .lt('updated_at', cutoff)
    .select('id');

  if (error) throw new Error('掃除に失敗: ' + error.message);
  return { purged: (data ?? []).length };
}

/**
 * 掃除の周（cron から1日数回）。順番に意味がある。
 *   1. 居座ったジョブを 'expired' に落とす  … 枠が塞がったままにしない
 *   2. 終わったジョブの中身を消す          … 秘密を残さない
 * ★ 1 を先にやることで、この周で expired にしたものが同じ周で掃除の対象にもなる。
 *
 * ★ 併せて「積まれたまま長く動いていないジョブ」の数も返す。
 *   これは触らない（VPS が止まっているだけかもしれない）が、
 *   **枠が塞がっているのに誰も気づかない**のがいちばん困るので、数だけは見えるようにする。
 */
export async function sweepRelayJobs(
  opts: { apply?: boolean; olderThanMinutes?: number; graceMinutes?: number } = {},
): Promise<{
  apply: boolean;
  expired: number;
  expiredIds: string[];
  purged: number;
  stuckQueued: number;
  note: string;
}> {
  const apply = opts.apply === true;
  const expired = await expireStuckRelayJobs({
    apply,
    ...(opts.graceMinutes !== undefined ? { graceMinutes: opts.graceMinutes } : {}),
  });
  const purged = await purgeRelayJobs({
    apply,
    ...(opts.olderThanMinutes !== undefined ? { olderThanMinutes: opts.olderThanMinutes } : {}),
  });

  const supabase = createServiceClient();
  const staleCutoff = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count, error } = await supabase
    .from('media_relay_jobs')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'queued')
    .lt('created_at', staleCutoff);
  if (error) throw new Error('積み残しを数えられなかった: ' + error.message);
  const stuckQueued = count ?? 0;

  const note =
    (apply ? '掃除した' : '試し打ち（何も変えていない）') +
    (stuckQueued > 0
      ? ' ★ 1時間以上積まれたままのジョブが ' + stuckQueued + ' 件ある。VPSの relay.sh が動いているか確かめること'
      : '');

  return { apply, expired: expired.expired, expiredIds: expired.ids, purged: purged.purged, stuckQueued, note };
}
