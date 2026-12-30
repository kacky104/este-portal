// 中継フローの実行（第41便）。★ このファイルはサーバー専用（service_role で DB を触る）。
//
//   startRelayFlow()    … フローを始める（login を1件積む）
//   advanceRelayFlow()  … 閉じたジョブの応答を見て、次を積む／監査に残す／止める
//
// ★★★ 判断そのものは src/lib/relayFlow.ts（純粋関数）が持つ。
//   ここは「決まったことを実行する」だけ。DBとネットワークの都合を判断に混ぜない。
//   ★ この分担を崩すと、状態遷移がテストできなくなる。
//
// ★★★ 失敗しても積み直さない。
//   ログイン失敗を投げ直すと相手のアカウントが凍る（設計メモ §17-1）。
//   'stop' が返ったらそこで終わり。人が直すまで再開しない。

import { readAllRows } from '@/lib/readAllRows';
import { STORAGE_CACHE_CONTROL } from '@/app/lib/storage';
import { isRelayVideoUrl } from '@/lib/relayMultipart';
import type { EsutamaCastEditValues } from '@/lib/esutamaCastEdit';
import { createServiceClient } from '@/app/lib/supabase/service';
import { notifyAdmin } from '@/app/lib/notifyAdmin';
import { recordMediaAudit } from '@/app/lib/media/mediaAudit';
import { findMediaSite } from '@/lib/mediaSites';
// ★ 第1287便: 書き込む流れは、コネックエフの文に同意した枠だけ（全フローの入口で見る）
import { writeConsentBlockNote, relayIntentNeedsWriteConsent } from '@/lib/mediaConsent';
import { defaultAuditSummary, targetLabel } from '@/lib/mediaAudit';
import { enqueueRelayJob } from '@/app/lib/media/relayQueue';
// ★ 第1296便: 人が押した削除・プロフィール更新・新規登録は、前の更新が動いていても順番待ちで受け付ける
import { canWaitIntent, waitAcceptedSummary, waitExpiredSummary, WAIT_REASON_ACCEPTED, WAIT_REASON_EXPIRED } from '@/lib/relayWait';
// ★ 第1305便: 駅ちかの上位表示
import type { BumpSetting } from '@/lib/ekichikaBump';
import { markWorkSynced } from '@/app/lib/media/workInputHash';
import { loadSokuseraChecks, recordSokuseraChecks } from '@/app/lib/conecf/sokuseraChecks';
import { stampDiaryListed } from '@/app/lib/media/diaryWatch';
import { openContext, unpackBody, type RelayResponse } from '@/lib/relayJob';
import { decryptSecret } from '@/lib/mediaCredentials';
import {
  advanceFlow,
  buildLoginRequest,
  buildWriteWorkRequest,
  buildReadDiaryListRequest,
  buildReadDiaryDetailRequest,
  newFlowContext,
  type FlowAudit,
  type FlowNextRequest,
  type RelayFlowContext,
  type RelayFlowIntent,
  type DiaryQueueItem,
} from '@/lib/relayFlow';
// ★ 写メ日記（第95便）。★ 判断は純粋関数側にある。ここは決まったことを実行するだけ
import {
  selectDiariesToFetch,
  planDiaryPaging,
  diaryDetailUsable,
  DIARY_MAX_PAGES,
  // ★ 第1140便: 移行期間の取り込み（フクエスで書いた日記の写しを取り込まない）
  DIARY_STATUS_FUKUES_COPY,
  isFukuesWrittenCopy,
  firstFukuesWrittenAt,
  earliestFukuesStart,
  type EkichikaDiaryListPage,
  type EkichikaDiaryDetail,
  type KnownDiary,
} from '@/lib/ekichikaDiaryParse';
import { loadCastIds, rememberCastId, forgetCastId } from '@/lib/mediaCastIds';
// ★ 第408便: コネックエフ「送り先サイト」で送らない人を外す（★ 切り替え前の店は常に空＝全員）
import { loadConecfOff } from '@/app/lib/conecf/targets';
import { addDaysISO, buildWorkPlan, planFingerprint, summarizePlan, type FukuesShift } from '@/lib/workPlan';
import { WORK_DAYS, encodeGirlWork, type WorkPage } from '@/lib/ekichikaWorkParse';
import type { EkichikaGirlsPage } from '@/lib/ekichikaGirlsParse';
import type { EkichikaSokuhimePage } from '@/lib/ekichikaSokuhimeParse';
import type { EkichikaMailListPage } from '@/lib/ekichikaMailListParse';
// ★ エステラブ（第80便）。★ 送るのは次便。ここでは「ログイン → 名簿 → 計画」まで
import { buildEsuloveLoginRequest } from '@/lib/esuloveRequests';
// ★ エステ魂（第109便）
import { buildEsutamaLoginPageRequest, buildEsutamaLoginRequest, buildEsutamaWorkReadRequest } from '@/lib/esutamaRequests';
import type { EsutamaCastCreateValues } from '@/lib/esutamaRequests';
import type { EkichikaGirlCreateValues } from '@/lib/ekichikaGirlCreate';
import type { EkichikaGirlEditValues } from '@/lib/ekichikaGirlEdit';
import { planEsutamaWork, pickEsutamaTargets, shouldHoldEsutamaClears } from '@/lib/esutamaPlan';
import { markAlreadyListedLinked } from '@/lib/mediaLinkPairs';
import { isAutomaticActor, loginBackoff, LOGIN_BACKOFF_MIN, LOGIN_BACKOFF_SITE_MIN } from '@/lib/loginBackoff';
import { loginRejectStreak, decideLoginAutoPause, loginRejectPauseSummary, loginRejectPauseNote, LOGIN_REJECT_PAUSE_STREAK, LOGIN_REJECT_REASON, LOGIN_GUARD_ACTOR } from '@/lib/loginAutoPause';
import { loadLoginPauseFacts } from '@/app/lib/media/loginAutoPause';
import { syncDiarySource } from '@/app/lib/media/diarySourceSync';
import { forwardsImportedDiary, DIARY_IMPORT_FORWARD_MAX_AGE_MS } from '@/lib/diarySource';
import { isSiteGoneAudit } from '@/lib/girlDeleteFinish';
import { finishGirlDelete } from '@/app/lib/conecf/girlDeleteFinish';
import { esutamaWindowDates, esutamaTodayISO, esutamaApprovedFromDiff } from '@/lib/esutamaFlow';
// ★★★ 営業日（朝6時始まり）の正本（第151便）。★ 段の中で暦日を書かない
import { businessDateJSTFrom } from '@/lib/dutyStatus';
import type { EsutamaRosterRow } from '@/lib/esutamaParse';
import type { EsutamaPlanSummary, PhotoSynced } from '@/lib/relayFlow';
import type { PhotoSyncOp } from '@/lib/ekichikaPhoto';
import { planEsuloveWork } from '@/lib/esulovePlan';
// ★ エステ魂の写メ日記（第133便）。★ 判断は純粋関数側。ここは DB から材料を集めて渡すだけ
import {
  planEsutamaDiaries, tallyDiaryPlan, diaryPlanSummary, pickOneToSend, checkSalonDiarySource,
  excludeImportedDiaries, esutamaAccountState,
  type DiaryCandidate,
} from '@/lib/esutamaDiaryPlan';
import { toConsentState } from '@/lib/therapistMediaConsent';
import { shouldDropAutoAudits, AUDIT_SHOP_HIDDEN } from '@/lib/mediaAudit';
import { conecfFlowNote } from '@/app/lib/conecf/contract';
import { dayKeyJST } from '@/lib/announceAuto';
// ★ 失敗を覚えて、やめどきを決める（第137便）
import { decideDiaryRetry, MAX_DIARY_ATTEMPTS } from '@/lib/esutamaDiaryRetry';
// ★ 即セラ（第143便）。★ 判断は純粋関数側
import {
  decideSokuseraTarget, tallySokusera, sokuseraSummary, SOKUSERA_COOLDOWN_MIN,
  pickSokuseraAuto, sokuseraAttemptOutcome, SOKUSERA_REASON_RETRY, SOKUSERA_REASON_UNCONFIRMED,
} from '@/lib/esutamaSokuseraTargets';
import { buildEsutamaSokuseraTokenStep } from '@/lib/esutamaSokuseraFlow';
import { isImasuguLiveRow, isOwnerLiveRow, isCastLiveRow, type ImasuguRow } from '@/lib/imasugu';
import { planSokuhime, sokuhimePlanSummary, SOKUHIME_MAX_PER_ROUND, sokuhimeOwnedSinceISO, sokuhimeIdleCheck, sokuhimeFullWaitCheck, type SokuhimePerson } from '@/lib/ekichikaSokuhimePlan';
import { buildSokuhimeCheckStep, buildSokuhimeDelStep } from '@/lib/relayFlow';
import { buildEsutamaDiaryTokenStep, attachEsutamaDiaryPhotos } from '@/lib/esutamaDiaryFlow';
import {
  ESUTAMA_DIARY_PHOTO_W, ESUTAMA_DIARY_PHOTO_H, ESUTAMA_DIARY_PHOTO_MAX, ESUTAMA_DIARY_PHOTO_QUALITIES,
  ESUTAMA_DIARY_PHOTO_MAX_BYTES, ESUTAMA_DIARY_SOURCE_MAX_BYTES,
  esutamaDiaryPhotoFit, esutamaDiaryCropLoss, esutamaDiaryPhotoDataUrl, pickEsutamaDiaryPhotoUrls,
} from '@/lib/esutamaDiaryPhoto';
import type { EsuloveTherapistRow } from '@/lib/esuloveTherapistParse';
// ★ 第1769便: 全国エステランキング
import { buildZenkokuLoginPageRequest, buildZenkokuLoginRequest } from '@/lib/zenkokuRequests';
import { buildVanillaLoginRequest } from '@/lib/vanillaBlog';
import { buildJob109LoginRequest } from '@/lib/job109Bump';
import { zenkokuFirstDayRequest, ZENKOKU_WINDOW_DAYS, ZENKOKU_WRITE_ENABLED } from '@/lib/zenkokuFlow';
// ★ 第2174便: 公式HP（すぐるくん）。ログイン → セラピスト一覧（読むだけ）
import { buildSuguruLoginPageRequest, buildSuguruLoginRequest } from '@/lib/suguruRequests';
import { SUGURU_NAME, SUGURU_WRITE_ENABLED, suguruScheduleRequest, suguruTestFirstRequest } from '@/lib/suguruFlow';
import { toSuguruRange, SUGURU_OFF, type SuguruLoginForm, type SuguruCast } from '@/lib/suguruParse';
import { normalizeSuguruHost, isSuguruHost } from '@/lib/suguruHosts';
import { toZenkokuRange, type ZenkokuLoginForm, type ZenkokuGirl } from '@/lib/zenkokuParse';
import { normalizeName as normalizeMediaName } from '@/lib/mediaMatch';

/**
 * いまフローを組み立てられる媒体。
 * ★ 増やすときは、下の「最初の段」の分岐も一緒に直すこと。
 * ★ 2026-08-31（第80便）でエステラブを追加。★ ただしエステラブは
 *   【ログイン → 名簿を読む → 送るとこうなるを組み立てる】まで。**まだ送らない。**
 */
// ★ 2026-09-02（第109便）でエステ魂を追加。★ ログイン → 名簿 → 出勤表（人ごと）→ 保存 → 照合。
// ★ 2026-11-07（第1769便）で全国エステランキングを追加。★ ログイン → セラピスト一覧 → 日ごとの出勤（7日）。書き込みは zenkokuFlow.ZENKOKU_WRITE_ENABLED が開けるまで読むだけ
// ★ 2026-11-10（第1903便）でバニラを追加。★ ログイン → 管理画面トップ（接続テスト）／店長ブログの投稿だけ
// ★ 2026-12-02（第2073便）ではじめての風俗アルバイト（job109）を追加。★ ログイン → 上位表示の画面（接続テスト）／上位表示ボタンだけ
const SUPPORTED_PROVIDERS = ['ekichika', 'esulove', 'esutama', 'zenkoku', 'vanilla', 'job109', 'suguru'] as const;   // ★ 第2174便: 公式HP（すぐるくん）

/**
 * 媒体ごとの「最初の段」。
 * ★★ 段の名前を分けているので、判定はここ1か所で済む（第78便 §310）。
 * ★ 知らない媒体はここへ来ない（SUPPORTED_PROVIDERS で弾いてある）。
 */
function firstStep(
  provider: string,
  cred: { shopId: string; loginId: string; password: string },
): { purpose: 'login' | 'esulove_login' | 'esutama_login_page' | 'zenkoku_login_page' | 'vanilla_login' | 'job109_login' | 'suguru_login_page'; method: 'GET' | 'POST'; url: string; headers: Record<string, string>; body: string } {
  if (provider === 'suguru') {
    // ★ 第2174便: 先にログイン画面を GET して隠し値 token と Cookie を拾う。★ 認証情報はまだ使わない
    //   ★ 店舗ID の欄（shop_id）に公式HPのドメインが入っている。表に無いドメインは、呼ぶ前に startRelayFlow が断っている（ここでも組めない）
    const r = buildSuguruLoginPageRequest(normalizeSuguruHost(cred.shopId));
    return { purpose: 'suguru_login_page', method: 'GET', url: r.url, headers: r.headers, body: '' };
  }
  if (provider === 'job109') {
    // ★ 第2073便: はじめての風俗アルバイトのログインはメールアドレスとパスワードだけ（隠し値なし）。いきなり POST する
    const r = buildJob109LoginRequest({ loginId: cred.loginId, password: cred.password });
    return { purpose: 'job109_login', method: 'POST', url: r.url, headers: r.headers, body: r.body };
  }
  if (provider === 'vanilla') {
    // ★ 第1903便: バニラのログインは ID とパスワードだけ（隠し値なし）。いきなり POST する（エステラブと同じ）
    const r = buildVanillaLoginRequest({ loginId: cred.loginId, password: cred.password });
    return { purpose: 'vanilla_login', method: 'POST', url: r.url, headers: r.headers, body: r.body };
  }
  if (provider === 'zenkoku') {
    // ★ 第1769便: 先にログイン画面を GET して隠し値3つと Cookie を拾う。★ 認証情報はまだ使わない
    const r = buildZenkokuLoginPageRequest();
    return { purpose: 'zenkoku_login_page', method: 'GET', url: r.url, headers: r.headers, body: '' };
  }
  if (provider === 'esutama') {
    // ★ エステ魂は先にログイン画面を GET して csrf と Cookie を拾う（第109便）。★ 認証情報はまだ使わない
    const r = buildEsutamaLoginPageRequest();
    return { purpose: 'esutama_login_page', method: 'GET', url: r.url, headers: r.headers, body: '' };
  }
  if (provider === 'esulove') {
    const r = buildEsuloveLoginRequest({ loginId: cred.loginId, password: cred.password });
    return { purpose: 'esulove_login', method: 'POST', url: r.url, headers: r.headers, body: r.body ?? '' };
  }
  const r = buildLoginRequest({ shopId: cred.shopId, loginId: cred.loginId, password: cred.password });
  return { purpose: 'login', method: 'POST', url: r.url, headers: r.headers, body: r.body };
}

export type StartFlowResult =
  // ★ 第1296便: waiting … 順番待ちで受け付けた（前の更新が終わったら自動で始まる。15分で取りやめ）
  | { ok: true; jobId: string; flowId: string; note: string; waiting?: boolean }
  | { ok: false; reason: 'busy' | 'no_credential' | 'disabled' | 'unsupported' | 'login_backoff'; note: string };

/**
 * フローを始める。★ login を1件積むだけ。実際に投げるのは VPS の周。
 *
 * ★★ 認証情報はここで復号する。VPS へは「このリクエストを投げて」という形でしか渡らない
 *   （その中身も暗号化されている）。VPS は最後まで中身を理解しない。
 */
export async function startRelayFlow(params: {
  salonId: number;
  provider: string;
  slot: number;
  intent: RelayFlowIntent;
  /**
   * ★ 人が画面で見て承認した計画の指紋（intent='work_push' のときだけ）。
   *   送る直前に読み直して作った計画と突き合わせ、違ったら送らない。
   */
  approvedFingerprint?: string;
  /** ★ 第1245便: 自動反映（work_auto）の「フクエス側の材料の指紋」。同期できたら記録する（markWorkSynced） */
  autoInputHash?: string;
  /** ★ 第1247便: 最初の段（ログイン）をこの時刻（ISO）まで中継に引き取らせない（店舗ごとの時刻のずらし・lib/relayStagger.ts）。省略＝すぐ */
  notBefore?: string | null;
  /**
   * intent='diary_read' で【初回の遡り】をするときだけ。
   * ★ 渡さなければ通常運転＝一覧の1ページ目だけを見る（§371）。
   * ★★★ ここで**受け取っていないと、呼び出し側が渡しても静かに落ちる**。
   *   ★ 型の上は通ってしまう（余分な項目は素通りする）。★ 受け取り〜文脈に入れるまでを1組にしてある。
   */
  diarySince?: string | null;
  diaryPagesLeft?: number;
  /** ★ 第897便: この時刻より前の日記だけ（途中で「フクエスで書く」にした店の遡り） */
  diaryUntil?: string | null;
  /** ★ 第897便: 自動の遡りの周（入りきったら salons.diary_backfill_* を空に戻す） */
  diaryBackfill?: boolean;
  /**
   * ★ 第1140便: 移行期間の取り込み（salons.diary_mixed_since の値）。★ 入口が 'fukues' の店を回すときだけ渡す。
   * ★★ ここで受け取っていないと、呼び出し側が渡しても静かに落ちる（diarySince と同じ作法）。
   */
  diaryMixedSince?: string | null;
  /**
   * intent='photo_push' のときだけ（第107便）。★ 写真の在処・枠・切り抜きの範囲。
   * ★★ ここで受け取っていないと、呼び出し側が渡しても静かに落ちる（diarySince と同じ作法）。
   */
  photo?: {
    /**
     * ★ 駅ちかの girl_id。★ `photo_push` では必須。
     * ★★★ 【第249便】`girl_create` から続けて送るときは**まだ番号が無い**ので省く。
     *   ★ 中継が【登録後に一覧を読み直して確かめた castId】を入れる（★ 応答から拾った番号ではない）。
     */
    girlId?: string;
    /** ★ 画像の枠（1〜8）。★ probe（読むだけ）のときは要らない */
    slot?: number;
    /** ★ 送る写真。★ probe（読むだけ）のときは要らない */
    file?: { bucket: string; path: string; filename: string; contentType: string; width: number; height: number };
    mainRect?: { x: number; y: number; w: number; h: number };
    thumbRect?: { x: number; y: number; w: number; h: number };
    /**
     * ★★★★★ 【第248便】読むだけ。★ 編集ページを開いて枠の形を記録して終わる。★ 1文字も書かない。
     *   ★ 設計メモ §8 ④（登録直後の子にも同じ画像枠があるか）を、実弾ゼロで測るための道具。
     */
    probe?: boolean;
    /**
     * ★★★★★★ 【第248便】枠1（トップ画像）へ入れてよいという明示。★ 既定は無し（＝今までどおり入れない）。
     *   ★★ 明示しても、通るのは **8枠すべてが空き**のときだけ（★ 中継が読み直して確かめる）。
     */
    top?: boolean;
    /**
     * ★★★★★★ 【第253便】**2枚目以降**（枠2〜5）。★ `slot` / `file` の1枚を送り終えたら、
     *   ここの先頭から順にもう一周する。★ 対応づけは【番号固定】（`profile_images` のN枚目 → 枠N）。
     *   ★★ 渡さなければ今までどおり1枚で終わる（★ 振る舞いは1つも変わらない）。
     */
    queue?: Array<{
      slot: number;
      file: { bucket: string; path: string; filename: string; contentType: string; width: number; height: number };
      mainRect?: { x: number; y: number; w: number; h: number };
      thumbRect?: { x: number; y: number; w: number; h: number };
    }>;
    /**
     * ★★★★★ 【第253便】**複数枚のつもり**という明示（`all=true`）。
     *   ★ これが立っているときだけ「埋まっている枠は飛ばして次へ」になる。
     *   ★★ 単発では今までどおり `slot_occupied` で止める（★ 意味を変えない）。
     */
    multi?: boolean;
  };
  /**
   * intent='diary_push' のときだけ（第133便）。★ **送る相手は1人だけ。**
   * ★★ ここで受け取っていないと、呼び出し側が渡しても静かに落ちる（diarySince と同じ作法）。
   * ★★★ therapistId が入っていなければ、一覧を読んだあと**何も送らずに終わる**。
   *   ★ これが実弾の安全装置。★ 「全員に送る」という状態を作らない。
   */
  diary?: {
    /** フクエス側の therapist_id */
    therapistId: number;
    /** 送る日記（diary_posts.id・uuid）。★ 省略すると【未送信のうち一番新しい1件】 */
    diaryId?: string;
  };
  /**
   * intent='sokusera_push' のときだけ（第143便）。★ ONにする相手は1人だけ。
   * ★ sokusera_auto では渡さない（★ 周の中で1人選ぶ）。
   */
  sokusera?: { therapistId: number };
  /**
   * intent='sokuhime_push' / 'sokuhime_auto' のときだけ（第214便）。
   * ★ apply=false（既定）は試し打ち＝読んで計画を記録するだけ。★ 駅ちかを触らない。
   * ★ therapistId は push（1人だけ試す）のときだけ。auto では周が1人選ぶ。
   */
  sokuhime?: { therapistId?: number; apply?: boolean };
  /**
   * intent='article_*' のときだけ（第155便）。★ 書き換えるのは【1枠だけ】。
   * ★★ ここで受け取っていないと、呼び出し側が渡しても静かに落ちる（diarySince と同じ作法）。
   * ★★★ slot が入っていなければ、ログインのあと**何も書かずに止まる**。★ それが安全装置。
   */
  article?: {
    /** 1〜5（速報NEWS / 新人速報 / 激アツ割引情報 / イベント速報 / 緊急出勤速報） */
    slot: number;
    title: string;
    /** 本文HTML */
    body: string;
    /** 誰の紹介か（駅ちかの girl_id）。★ 省略すると読んだページの選択のまま */
    girlId?: string;
    /**
     * 'keep'（既定・いまの画像のまま） ／ 'girl'（駅ちかの女の子の写真を使う）
     * ／ 'upload'（★ フクエスの写真を送る・第162便。★ file が要る）
     */
    image?: 'keep' | 'girl' | 'upload';
    /**
     * ★★★ フクエスから送る画像の在処（第162便）。★ 画像そのものは通さない（第106便・案B）。
     *   ★ width/height は【実寸】。★ 切り抜きの物差しになるので、決め打ちしない
     */
    file?: {
      bucket: string; path: string; filename: string; contentType: string; width: number; height: number;
      /** ★ 取りに来た口で JPEG へ直してもらう（第165便）。★ 元が PNG のときだけ */
      as?: 'jpeg';
    };
  };
  /**
   * intent='girl_delete' のときだけ（第228便）。★ **消す相手は1人だけ。**
   * ★★ ここで受け取っていないと、呼び出し側が渡しても静かに落ちる（diarySince と同じ作法）。
   * ★★★ castId が入っていなければ、一覧を読んだあと**何も消さずに終わる**。★ それが安全装置。
   */
  girlDelete?: { castId: string };
  /**
   * ★ 第1279便: intent='girl_delete' / 'cast_hide' で、コネックエフの削除（「サイトからも一緒に消す」）から積むときだけ。
   *   流れが終わって、待っているサイトすべてで「消えた」と確かめられたら、本人を消す。
   * ★★ ここで受け取っていないと、呼び出し側が渡しても静かに落ちる（diarySince と同じ作法）。
   */
  deleteAfter?: { therapistId: number; requestedAt: string; waitFor: Array<{ provider: string; slot: number; castId: string }> };
  /**
   * intent='cast_hide' のときだけ（第229便）。★ **非表示にする相手は1人だけ。**
   * ★★ ここで受け取っていないと、呼び出し側が渡しても静かに落ちる（girlDelete と同じ作法）。
   * ★★★ castId が入っていなければ、セラピスト設定を読んだあと**何も押さずに終わる**。
   */
  castHide?: { castId: string };
  /**
   * intent='cast_create' のときだけ（第232便）。★ **相手に人を増やす。**
   * ★★ 送る内容は【呼び出し側が DB から作って渡す】。★ relayFlow は DB を知らない。
   * ★★★ name が空なら、一覧を読んだあと**何も作らずに終わる**。★ それが安全装置。
   */
  castCreate?: {
    therapistId: number;
    values: EsutamaCastCreateValues;
    /**
     * ★★★★★★ 【第267便】登録が通ったら、そのまま写真を1枚送る（★ 駅ちかの第249便と同じ形）。
     *   ★ 在処だけ渡す（第106便・案B）。★ 送る相手の cast_id は**登録後に読み直した番号**を中継が入れる。
     *   ★ 入っていなければ今までどおり登録だけで終わる。
     *   ★★ 枠は渡さない・渡せない（★ エステ魂が空き枠へ詰める・第245便）。
     */
    photo?: { bucket: string; path: string };
    /** ★★ 第431便: 2枚目以降（★ 1枚目のあと、1枚ずつ同じ5段を繰り返す） */
    photoQueue?: Array<{ bucket: string; path: string }>;
    /** ★ 写真を送らないときの理由（★ 記録のためだけ・駅ちかの第250便と同じ） */
    photoSkip?: string;
  };
  /**
   * intent='girl_create' のときだけ（第234便）。★ **相手に人を増やす。**
   * ★★ 送る内容は【呼び出し側が DB から作って渡す】。★★★ name が空なら何も作らずに終わる。
   */
  girlCreate?: {
    therapistId: number;
    values: EkichikaGirlCreateValues;
    /**
     * ★★★★ 送り先の決め方（第235便・設計メモ §17-8）。既定は 'action'。
     *   ★ 'fixed' はこれまでの決め打ち。★ 切り分けのために残してある。
     */
    postTo?: 'action' | 'fixed';
    /** ★★★ `rookie_flg=1` を混ぜるか（既定 true）。★ 疑うときに外せるように口を開けた */
    rookie?: boolean;
    /**
     * ★★★★★ 【第250便】写真を送らないときの理由。★ 記録に残すためだけ。
     *   ★ 既定で写真まで送るようになったので、「入っていない」理由が残らないと追えない。
     */
    photoSkip?: string;
  };
  /**
   * intent='girl_edit' のときだけ（第415便）。★ **駅ちかの女の子1人のプロフィールを更新する。**
   * ★★ apply が true でなければ、編集ページを読んで「何が変わるか」を記録するだけ（★ 1文字も送らない）。
   */
  girlEdit?: { castId: string; name: string; values: EkichikaGirlEditValues; apply: boolean;
    /** ★ 第421便: フクエス側の番号と、合わせる写真の枠（★ 変わった枠だけ） */
    therapistId?: number; photos?: PhotoSyncOp[]; photoSkipped?: string[];
    /** ★ 第420便: まとめて更新の2人目以降 */
    queue?: Array<{ castId: string; name: string; values: EkichikaGirlEditValues; therapistId?: number; photos?: PhotoSyncOp[]; photoSkipped?: string[] }> };
  /**
   * intent='cast_photo' のときだけ（第243便）。★ **エステ魂のセラピストに写真を1枚送る。**
   * ★★ 写真そのものはここを通さない（第106便・案B）。★ 在処だけ渡す。
   * ★★★ castId が入っていなければ、何もせず終わる。★ それが安全装置。
   */
  /**
   * intent='cast_edit' のときだけ（第430便）。★ エステ魂のセラピスト1人（＋まとめての残り）のプロフィールを更新する。
   * ★★ apply が true でなければ、編集ページを読んで「何が変わるか」を記録するだけ。
   */
  castEdit?: { castId: string; name: string; values: EsutamaCastEditValues; apply: boolean; therapistId?: number;
    /** ★ 第434便: 写真を合わせる材料（★ apply のときだけ使われる） */
    photos?: import('@/lib/relayFlow').EsutamaEditPhotos;
    queue?: Array<{ castId: string; name: string; values: EsutamaCastEditValues; therapistId?: number; photos?: import('@/lib/relayFlow').EsutamaEditPhotos }> };
  castPhoto?: {
    /** フクエス側のセラピストID（★ 記録のためだけ） */
    therapistId: number;
    /** エステ魂の cast_id（★ 送る相手） */
    castId: string;
    /** フクエスの Storage の在処 */
    file: { bucket: string; path: string };
    /**
     * ★★★★★★ 【第245便・2026-09-10 実弾3発で確定】枠の指名は **効かない**。
     *   ★ エステ魂は `cast_icon_<枠>-imgupload` の枠番号を見ておらず、**いちばん小さい空き枠へ詰める**。
     *     ★ 枠6を指名した2発が、実際には枠4・枠5に入った。
     *   → ★★ 渡すと流れが **止まる**（`slot_not_supported`）。★ 渡さないこと。
     *   ★ 欄を残しているのは、渡されたときに **止めるため**。★ 消すと黙って通ってしまう。
     */
    photoSlot?: number;
    /**
     * ★★★★★★ 【第245便】差し替えも **できない**（★ 上と同じ理由）。
     *   ★ 埋まった枠を指名しても差し替わらず、空き枠が1つ埋まるだけ。
     *   → ★★ 渡すと流れが **止まる**（`replace_not_supported`）。★ 差し替えは店舗様の画面から。
     */
    replace?: boolean;
  };
  /** 'shop:<auth_user_id>' など。監査ログに残す */
  actor?: string;
  /**
   * ★★★ 第1296便: 同じ店・サイト・枠で前の更新が動いているとき、断らずに【順番待ち】で受け付ける。
   *   ★ 効くのは、人が押した【削除・プロフィール更新・新規登録】だけ（lib/relayWait.ts の WAIT_INTENTS）。
   *   ★ 第1929便: 例外として、駅ちかの上位表示の時刻指定（intent='bump_auto' で bump.setting.times がある）は周からでも待つ。
   *     ほかの流れ・自動の周（actor が cron: / system）は、渡しても今までどおり断る。
   *   ★ 入口の検査（同意・切り替え・停止・「反映しない」）とログインの中身は【押した時点】のまま。繰り上がるときには見直さない
   *     （だから待つのは15分まで）。
   */
  whenBusy?: 'wait';
  /**
   * ★ 第1305便: intent='bump_auto' / 'bump_push' のときだけ（駅ちかの上位表示）。
   *   setting … 自動の設定（bump_auto では必須。読んだ最終更新日で押すかを決め直すのに使う）
   *   force   … 店舗様がコネックエフで押した（bump_push）。間隔は見ない（残り0回なら押さない）
   * ★★ ここで受け取っていないと、呼び出し側が渡しても静かに落ちる（diarySince と同じ作法）。
   */
  bump?: { setting?: BumpSetting; force?: boolean };
  /**
   * ★ 第1799便: エステ魂【オプション】（intent は bump_push / bump_auto・provider='esutama'）。
   *   key … shop_boost / cast_appeal / job_appeal。force … 店舗様がコネックエフで押した（残り0回なら押さない）
   *   ★ 結果は conecf_esutama_options に書く（salon_import_sources の bump_* には書かない）
   */
  esutamaOpt?: { key: string; force?: boolean };
  /**
   * ★ 第1930便: エステ魂の集客ワンクリックアピールを【行ごと】に押す（intent は bump_auto / bump_push・provider='esutama'）。
   *   rows … 押す行（'shop,guest_appeal' など）。★ 結果は conecf_esutama_appeal_rows に書く
   */
  esutamaAppeal?: { rows: string[] };
  /** ★ 第2089便: 時刻指定の回の「済み」の印の控え。順番待ちのまま取りやめになったら、これで元に戻す（rowKey が null＝salon_import_sources の枠／文字＝集客アピールの行） */
  waitUndo?: { rows: Array<{ rowKey: string | null; wrote: string; timesDoneAt: string | null; autoAt: string | null }> };
  /**
   * ★ 第1811便: エステ魂【オプション】の投稿（リアルタイム集客）。intent は bump_push / bump_auto・provider='esutama'。
   *   ★ 結果は conecf_esutama_posts に書く
   */
  esutamaPost?: { key: string; title: string; body: string; force?: boolean; image?: { path: string; index: number }; images?: Array<{ path: string; index: number }> };
  /** ★ 第1941便: エステ魂の写メNote（intent は diary_auto・provider='esutama'）。★ 結果は conecf_esutama_notes に書く */
  esutamaNote?: { index: number; nextIndex: number; therapistId: number; title: string; body: string; categoryId: string; images: string[] };
  /** ★ 第1810便: 全国エステランキングの待機中の周（intent は bump_auto / bump_push）。その営業日の出勤時間に入った方を全員待機中にする */
  zenkokuWait?: { dateISO: string };
  /** ★ 第2177便: 公式HP（すぐるくん）の保存の試し（1マス送って戻す）。★ 運営の操作（actions/conecfSuguru.ts）だけが渡す。provider='suguru'・intent='connect_test' のときだけ */
  suguruCellTest?: boolean;
  /** ★ 第1831便: 全国エステランキングのニュース・おすすめセラピスト（intent は bump_auto / bump_push）。★ 結果は conecf_zenkoku_options に書く */
  /** ★ 第1840便: 駅ちかの動画投稿（intent は bump_auto / bump_push・provider='ekichika'）。videoPath は conecf-videos の置き場（署名付き URL はここで作る） */
  ekichikaMovie?: { index: number; girlName: string; title: string; body: string; deleteSame: boolean; videoPath: string; videoType: string };
  /** ★ 第1844便: 駅ちかのプラチナムマガジン（この時刻の1行） */
  ekichikaMagazine?: { index: number; title: string; body: string };
  /** ★ 第1917便: ココアの店長ブログ「動画の記事」（provider='ekichika'・slot＝駅ちかの枠＝ココアのアカウント）。★ 結果は conecf_cocoa_accounts の movie_* に書く */
  cocoaMovie?: Record<string, never>;
  /** ★ 第1846便: 駅ちかの店舗メイン／ランキングの入れ替え（この1組・終わったら next_index を nextIndex に） */
  ekichikaRankImage?: { index: number; nextIndex: number; main: string; ranking: string };
  /** ★ 第1865便: 全国エステランキングへ1人登録（intent='girl_create'・provider='zenkoku'） */
  zenkokuCreate?: { therapistId: number; values: { nickname: string; age: string; tall: string; bust: string; waist: string; hip: string; cup: string }; photos: Array<{ bucket: string; path: string }> };
  /** ★ 第2064便: 全国エステランキングの写真の差し替え（intent='girl_edit'・provider='zenkoku'） */
  zenkokuPhotos?: { items: Array<{ therapistId: number; gid: string; name: string; photos: Array<{ bucket: string; path: string }>; values?: { age: string; tall: string; bust: string; waist: string; hip: string; cup: string } }> };
  zenkokuOpt?: { key: 'news' | 'recommend'; force?: boolean; item?: { title: string; body: string; image: string | null }; items?: Array<{ name: string }>; nextIndex?: number };
  /** ★ 第1903便: バニラの店長ブログ（intent は bump_auto / bump_push・provider='vanilla'）。★ 結果は conecf_vanilla_blog に書く */
  vanillaBlog?: { item: { title: string; body: string; image: string | null }; index: number; deleteOld: boolean; prevId: string | null; force?: boolean };
  /** ★ 第2073便: はじめての風俗アルバイトの上位表示ボタン（intent は bump_auto / bump_push・provider='job109'）。★ 結果は conecf_job109_bump に書く */
  job109Bump?: { force?: boolean };
  /** ★ 第1557便: intent='sort_push' のとき。コネックエフの並び（上から順の、そのサイトの番号） */
  sort?: { want: string[] };
}): Promise<StartFlowResult> {
  if (!SUPPORTED_PROVIDERS.includes(params.provider as (typeof SUPPORTED_PROVIDERS)[number])) {
    return { ok: false, reason: 'unsupported', note: 'この媒体の自動連携はまだありません' };
  }

  const supabase = createServiceClient();
  const { data: cred, error } = await supabase
    .from('salon_media_credentials')
    .select('shop_id, login_id, password_enc, is_enabled, consent_version')
    .eq('salon_id', params.salonId)
    .eq('provider', params.provider)
    .eq('slot', params.slot)
    .maybeSingle();

  if (error) throw new Error('ログイン情報を読めなかった: ' + error.message);
  if (!cred) return { ok: false, reason: 'no_credential', note: 'ログイン情報が登録されていません' };

  // ★★★ 第1287便（2026-10-07・カッキーさんの OK）: 相手サイトを【書き換える】流れは、コネックエフの文に同意した枠だけ。
  //   ★ ここは手動・自動のすべてのフローの入口。自動の周（出勤・即セラ・写メ日記・新着情報…）は同意を見ていなかった。
  //   ★ フクエスリンクの文（駅ちかの写メ日記を読むだけ）に同意しただけの枠へは書かない。
  //   ★ 読むだけの流れ（写メ日記の取り込み・接続テスト・名簿・試し打ち）はここでは止めない（lib/mediaConsent.ts の RELAY_READ_ONLY_INTENTS）。
  //   ★ 記録（salon_media_audit）は書かない＝「続けて失敗したので自動をやめる」の数に入らない。同意すれば次の周から動く。
  {
    const consentNote = writeConsentBlockNote(
      (cred as { consent_version?: string | null }).consent_version ?? null,
      params.intent,
      findMediaSite(params.provider)?.name ?? 'このサイト',
    );
    if (consentNote) return { ok: false, reason: 'disabled', note: consentNote };
  }

  // ★★ 第1243便（カッキーさん）: セット（コネックエフ＋フクエスCRM）を OFF にした店は、各サイトへのフローを始めない。
  //   ★ ここは手動・自動のすべてのフローの入口＝1か所で止まる。対象はコネックエフに切り替え済みの店だけ（フクエスリンクの店は通る）。
  //   ★ 記録（salon_media_audit）は書かない＝「続けて失敗したので自動をやめる」の数に入らない。ON に戻せば次の周から元どおり。
  //   ★ 走っている途中のフロー（次の段）は止めない（ここを通らない）。読めなかったときは止めない（conecfStopNote）。
  // ★★ 第1291便: 相手サイトを【書き換える】流れは、コネックエフに切り替えた店だけ（第1260便の決まりを、全フローの入口でも見る）。
  //   ★ これまでは「向きを変えるとき」と自動の周だけが見ていた。運営が切り替えを戻した店に向き（フクエスから反映）が残っていると、
  //     手で押した送信は通っていた。★ 読むだけの流れ（フクエスリンクの写メ日記の取り込み・接続テスト）は今までどおり通す。
  //   ★ 書き換える流れかどうかの物差しは、同意（第1287便）と同じ一覧（lib/mediaConsent.ts の RELAY_READ_ONLY_INTENTS）。
  const stopNote = await conecfFlowNote(supabase, params.salonId, { write: relayIntentNeedsWriteConsent(params.intent) });
  if (stopNote) return { ok: false, reason: 'disabled', note: stopNote };

  // ★★ 連携の向きが 'none'（連携しない）の枠では、認証情報を使わない（第45便）。
  //   ★ 行が無いときは止めない。向きがまだ決まっていないだけで、
  //     「連携しない」と決めた状態とは別物（そこを一緒にすると、設定前の店が何もできなくなる）。
  const { data: src } = await supabase
    .from('salon_import_sources')
    .select('link_mode')
    .eq('salon_id', params.salonId)
    .eq('provider', params.provider)
    .eq('slot', params.slot)
    .maybeSingle();
  // ★ 第1774便: 全国エステランキングは、書き込みを開けるまで「フクエスから反映」にできない（第1770便）。
  //   その間だけ、接続テスト（＝7日分を読むだけ・第1773便）は「反映しない」の枠でも通す。★ 送る用事（work_push / work_auto）は今までどおり止める
  //   ★ 第1804便: 書き込みを開けたあとも、接続テスト・試し打ち（読むだけ）は「反映しない」の枠で通す（はじめて送る前に違いを見られるように）
  const zenkokuReadOnlyTest = params.provider === 'zenkoku'
    && (params.intent === 'connect_test' || params.intent === 'work_dryrun');
  // ★ 第2174便: 公式HP（すぐるくん）も同じ。書き込みを開けるまで「フクエスから反映」にできないので、接続テスト（読むだけ）は「反映しない」の枠でも通す
  //   ★ 第2179便: 名簿の読み直し（セラピスト登録状況一覧の列）も読むだけなので通す
  const suguruReadOnlyTest = params.provider === 'suguru' && (params.intent === 'connect_test' || params.intent === 'work_dryrun' || params.intent === 'roster_read');
  if (src && String((src as { link_mode?: string }).link_mode) === 'none' && !zenkokuReadOnlyTest && !suguruReadOnlyTest) {
    // ★ 第198便（2026-09-07）: 文言を今の画面の言葉（「反映しない」・第90便）に揃え、直し方まで書く。
    //   ★ 旧「この枠は「連携しない」に設定されています」は、画面のどこにも無い呼び名だった（カッキーさんが実機で踏んだ）。
    //   ★ 決めごと（none の枠では鍵を使わない・第45便）はそのまま。名簿を読むだけでも入らない。
    const name = findMediaSite(params.provider)?.name ?? 'このサイト';
    return {
      ok: false, reason: 'disabled',
      note: `${name}は「反映しない」にしているため、名簿の読み取りや送信はしません。ホームで${name}を「フクエスから反映」にしてからお試しください`,
    };
  }
  if (cred.is_enabled !== true) {
    // ★ 停止中の連携を、こちらの都合で勝手に動かさない
    return { ok: false, reason: 'disabled', note: 'この連携は停止中です。再開してからお試しください' };
  }

  // ★★★ 第1275便（2026-10-07）: ログインに【3回続けて失敗】しているサイトへは、自動の周は60分あける。
  //   ★ これまで: パスワードが変わると、出勤（30分）・写メ日記の取り込み（15分）・即ヒメ（10分）・即セラ（10分）・
  //     写メ日記の送信（5分）の周が、それぞれログインを試み続けた。止める仕組みがどこにも無かった。
  //   ★ ここは自動・手動すべての流れの入口。自動の周（actor が cron: / system）だけを見送る。
  //     人が押した操作（接続テスト・いますぐ更新する など）は、いつでも通す（直したあとすぐ確かめられるように）。
  //   ★ 永久には止めない。60分たったら1回試す。ID・パスワードを保存し直したら数え直す。判断は lib/loginBackoff.ts。
  //   ★ 記録は書かない（見送るたびに書くと「更新結果」が埋まる）。画面には lib/workProblem.ts が「ログインできていません」を出す。
  //   ★ 読めなかったときは見送らない（記録の読み取りの不調で、送信を止めない）。
  if (isAutomaticActor(params.actor)) {
    const { data: logins, error: lgErr } = await supabase
      .from('salon_media_audit')
      .select('event, outcome, created_at, summary, detail')
      .eq('salon_id', params.salonId).eq('provider', params.provider).eq('slot', params.slot)
      // ★ 第1378便: credential_enabled / disabled / deleted も読む（「ID・パスワードが違う」の数え直しの仕切り）。
      //   loginBackoff は login と credential_saved しか見ないので、見送りの判断は今までどおり。
      .in('event', ['login', 'credential_saved', 'credential_enabled', 'credential_disabled', 'credential_deleted'])
      .order('created_at', { ascending: false })
      .limit(12);   // ★ 第1378便: 5回続いたかを数えるので、窓を 6 → 12 に（相手サイトの不調の行が混ざっても足りるように）
    if (lgErr) {
      console.error('[relay] ログインの記録を読めなかった（見送りの判断をせずに進む）', params.salonId, params.provider, lgErr.message);
    } else {
      // ★★★ 第1378便（2026-10-10・カッキーさん）: 「ID・パスワードが違う」が【5回続いたら】、この枠のログインを一時停止する。
      //   ★ 60分に1回の見送り（下）だけでは止まらず、間違ったログインが1日に20回以上続いていた（オイルクエスト様・駅ちか枠2）。
      //   ★ 数えるのは「ID・パスワードが違う」とはっきり分かる失敗だけ。相手サイトの不調は数えない（判断は lib/loginAutoPause.ts）。
      //   ★★ 5回で止めるのは、登録（または再開）してから1度も通っていない枠だけ（入れ間違い）。前は通っていた枠は、24時間続いたら止める。
      //     相手サイトの側の不調で全店が一斉にログイン画面へ戻されたとき、通っていた店まで止めてしまわないため。
      //   ★ 止めるのは自動の周だけが見つける（人が押した操作は、この block を通らない＝直したあとすぐ確かめられる）。
      //   ★ 店舗様が ID・パスワードを保存し直すと is_enabled=true で書かれて再開する。ホームのいちばん上に赤い帯で出す。
      //   ★ 止めた印は記録に残す（credential_disabled・detail.reason）。店舗様が自分で止めた枠と分けるため。
      const rejectStreak = loginRejectStreak(
        (logins ?? []).map((r) => ({ event: String(r.event), outcome: String(r.outcome), summary: (r.summary as string | null) ?? '', detail: r.detail as unknown })),
      );
      // ★ 5回続いているときだけ、止めるかどうかを決めるための事実を読む（ふだんの周では読まない）。読めなかったら止めない
      const pauseFacts = rejectStreak >= LOGIN_REJECT_PAUSE_STREAK
        ? await loadLoginPauseFacts(supabase, params.salonId, params.provider, params.slot)
        : null;
      const pauseDecision = pauseFacts
        ? decideLoginAutoPause({
            streak: rejectStreak,
            everWorked: pauseFacts.everWorked,
            firstFailAtMs: pauseFacts.firstFailAt ? Date.parse(pauseFacts.firstFailAt) : null,
            nowMs: Date.now(),
          })
        : { pause: false, rule: null };
      if (pauseDecision.pause && pauseDecision.rule) {
        const siteLabel = (findMediaSite(params.provider)?.name ?? 'このサイト') + (params.slot > 1 ? `（枠${params.slot}）` : '');
        // ★ is_enabled=true の行だけを倒す（同じ時刻に2つの周が来ても、記録は1回だけ書く）
        const { data: paused, error: pauseErr } = await supabase
          .from('salon_media_credentials')
          .update({ is_enabled: false, updated_at: new Date().toISOString() })
          .eq('salon_id', params.salonId).eq('provider', params.provider).eq('slot', params.slot)
          .eq('is_enabled', true)
          .select('slot');
        if (pauseErr) {
          // ★ 止められなかったら、今までどおり下の見送り（60分に1回）に任せる
          console.error('[relay] ログインを一時停止にできなかった（見送りの判断へ進む）', params.salonId, params.provider, pauseErr.message);
        } else {
          if ((paused ?? []).length > 0) {
            await recordMediaAudit({
              salonId: params.salonId, provider: params.provider, slot: params.slot,
              event: 'credential_disabled', outcome: 'stopped',
              summary: loginRejectPauseSummary(siteLabel, pauseDecision.rule),
              detail: { reason: LOGIN_REJECT_REASON, rule: pauseDecision.rule, streak: rejectStreak },
              actor: LOGIN_GUARD_ACTOR,
            });
            // ★ 鍵を止めると、駅ちかから読む店は写メ日記を取り込めるかどうかが変わる（setMediaCredentialEnabled と同じ・第205便）
            try { await syncDiarySource(supabase, params.salonId, LOGIN_GUARD_ACTOR); }
            catch (e) { console.error('[relay] 一時停止のあと、写メ日記の取り込み元をそろえられなかった', params.salonId, e instanceof Error ? e.message : e); }
          }
          return { ok: false, reason: 'disabled', note: loginRejectPauseNote(siteLabel) };
        }
      }
      const bo = loginBackoff({
        rows: (logins ?? []).map((r) => ({ event: String(r.event), outcome: String(r.outcome), createdAt: String(r.created_at), reason: r.detail && typeof r.detail === 'object' ? String((r.detail as Record<string, unknown>)['reason'] ?? '') : '' })),
        nowMs: Date.now(),
      });
      if (bo.hold) {
        const name = findMediaSite(params.provider)?.name ?? 'このサイト';
        return {
          ok: false, reason: 'login_backoff',
          note: bo.siteSide
            ? `${name}がメンテナンス中か、つながりにくいため、自動の更新は間をあけています（${LOGIN_BACKOFF_SITE_MIN}分に1回だけ試します）`
            : `${name}へのログインに続けて失敗しているため、自動の更新は間をあけています（${LOGIN_BACKOFF_MIN}分に1回だけ試します）。ID・パスワードをご確認ください`,
        };
      }
    }
  }

  const password = decryptSecret(cred.password_enc as string, {
    salonId: params.salonId,
    provider: params.provider,
    slot: params.slot,
  });

  // ★★ 第2174便: 公式HP（すぐるくん）。いまは接続テスト（ログイン → セラピスト一覧を読む）だけ。ほかの用事は始めない。
  //   ★ お店のドメイン（shop_id）が表（lib/suguruHosts.ts）に無ければ、どこへも投げない。
  let suguruHost = '';
  if (params.provider === 'suguru') {
    // ★ 第2178便: 出勤の用事（試し打ち・送信・自動）も受ける。送る用事は、書き込みを開けてから（SUGURU_WRITE_ENABLED）
    const workIntent = params.intent === 'work_dryrun' || params.intent === 'work_push' || params.intent === 'work_auto';
    // ★ 第2179便: 名簿の読み直し（roster_read）も受ける（ログイン → セラピスト一覧を読んで、写しを残して終わる）
    if (params.intent !== 'connect_test' && params.intent !== 'roster_read' && !workIntent) {
      return { ok: false, reason: 'unsupported', note: SUGURU_NAME + 'で使えるのは、接続の確認・名簿の読み直し・出勤の更新です' };
    }
    if ((params.intent === 'work_push' || params.intent === 'work_auto') && !SUGURU_WRITE_ENABLED) {
      return { ok: false, reason: 'unsupported', note: SUGURU_NAME + 'への出勤の反映は準備中です。できあがるまでお待ちください' };
    }
    suguruHost = normalizeSuguruHost(String(cred.shop_id ?? ''));
    if (!suguruHost || !isSuguruHost(suguruHost)) {
      return { ok: false, reason: 'unsupported', note: 'この公式HPのアドレスは、まだ対応していません。運営事務局までご連絡ください' };
    }
  }

  const login = firstStep(params.provider, {
    shopId: String(cred.shop_id ?? ''),
    loginId: String(cred.login_id ?? ''),
    password,
  });

  // ★ 第1840便: 駅ちかの動画投稿。動画は conecf-videos の署名付き URL（期限1時間）を VPS が直接取る（Vercel を通さない）
  let movieVideoUrl = '';
  if (params.ekichikaMovie) {
    const { data: signed, error: sErr } = await createServiceClient().storage.from('conecf-videos').createSignedUrl(params.ekichikaMovie.videoPath, 3600);
    if (sErr || !signed?.signedUrl || !isRelayVideoUrl(signed.signedUrl)) {
      return { ok: false, reason: 'unsupported', note: '動画の置き場を開けませんでした（' + (sErr?.message ?? '署名付き URL の形が違う') + '）' };
    }
    movieVideoUrl = signed.signedUrl;
  }

  const context: RelayFlowContext = {
    ...(suguruHost ? { suguruHost } : {}),
    ...(suguruHost && params.suguruCellTest === true ? { suguruTest: {} } : {}),
    ...newFlowContext({
      flowId: crypto.randomUUID(),
      intent: params.intent,
      startedAt: new Date().toISOString(),
    }),
    ...(params.approvedFingerprint !== undefined
      ? { approvedFingerprint: params.approvedFingerprint }
      : {}),
    ...(params.autoInputHash ? { autoInputHash: params.autoInputHash } : {}),
    // ★ 初回の遡り（第95便）。★ 渡されたときだけ入れる
    ...(params.diarySince ? { diarySince: params.diarySince } : {}),
    ...(Number.isFinite(params.diaryPagesLeft)
      ? { diaryPagesLeft: Number(params.diaryPagesLeft) }
      : {}),
    // ★ 第897便: 自動の遡り（上限の時刻・終わったら列を空に戻す印）
    ...(params.diaryUntil ? { diaryUntil: params.diaryUntil } : {}),
    ...(params.diaryBackfill ? { diaryBackfill: true } : {}),
    // ★ 第1140便: 移行期間の取り込み。★ 渡されたときだけ入れる
    ...(params.diaryMixedSince ? { diaryMixedSince: params.diaryMixedSince } : {}),
    // ★ 写真の送信（第107便）。★ 渡されたときだけ入れる
    ...(params.photo
      ? {
          ...(params.photo.girlId ? { photoGirlId: params.photo.girlId } : {}),
          ...(Number.isFinite(params.photo.slot) ? { photoSlot: Number(params.photo.slot) } : {}),
          ...(params.photo.file ? { photoFile: params.photo.file } : {}),
          ...(params.photo.mainRect ? { photoMainRect: params.photo.mainRect } : {}),
          ...(params.photo.thumbRect ? { photoThumbRect: params.photo.thumbRect } : {}),
          // ★★★★★ 第248便: 読むだけの段。★ 渡されたときだけ 'probe'（★ 既定は今までどおり 'upload'）
          photoStage: (params.photo.probe === true ? 'probe' : 'upload') as 'probe' | 'upload',
          // ★★★★★★ 第248便: 枠1へ入れてよいという明示。★ 渡されたときだけ入れる
          ...(params.photo.top === true ? { photoTop: true } : {}),
          // ★★★★★★ 第253便: 2枚目以降の列と「複数枚のつもり」の印。★ 渡されたときだけ入れる
          //   ★ 入っていなければ1枚で終わる ＝ 第252便までと同じ振る舞い
          ...(params.photo.queue && params.photo.queue.length > 0 ? { photoQueue: params.photo.queue } : {}),
          ...(params.photo.multi === true ? { photoMulti: true } : {}),
        }
      : {}),
    // ★★★ 削除（第228便）。★ 渡されたときだけ入れる。★ 入っていなければ何も消さない
    ...(params.girlDelete ? { deleteCastId: String(params.girlDelete.castId) } : {}),
    // ★ 第1279便: 削除の続き（各サイトで確かめ終わったら本人を消す）。★ 渡されたときだけ入れる
    ...(params.deleteAfter ? { deleteAfter: params.deleteAfter } : {}),
    ...(params.castHide ? { hideCastId: String(params.castHide.castId) } : {}),
    ...(params.castCreate
      ? {
          createTherapistId: Number(params.castCreate.therapistId),
          createValues: params.castCreate.values,
          // ★★★★★★ 第267便: 登録のあと写真を1枚。★ 渡されたときだけ入れる（★ cast_id は中継が登録後に入れる）
          ...(params.castCreate.photo ? { castPhotoFile: params.castCreate.photo } : {}),
          ...(params.castCreate.photo && params.castCreate.photoQueue && params.castCreate.photoQueue.length > 0 ? { castPhotoQueue: params.castCreate.photoQueue } : {}),
          ...(params.castCreate.photoSkip ? { createPhotoSkip: params.castCreate.photoSkip } : {}),
        }
      : {}),
    // ★★★ エステ魂の写真（第243便）。★ 渡されたときだけ入れる。★ 入っていなければ1枚も送らない
    ...(params.castPhoto
      ? {
          castPhotoCastId: String(params.castPhoto.castId),
          castPhotoTherapistId: Number(params.castPhoto.therapistId),
          castPhotoFile: params.castPhoto.file,
          ...(params.castPhoto.photoSlot ? { castPhotoSlotWanted: Number(params.castPhoto.photoSlot) } : {}),
          ...(params.castPhoto.replace === true ? { castPhotoReplace: true } : {}),
        }
      : {}),
    // ★★★ エステ魂のプロフィール更新（第430便）。★ 渡されたときだけ入れる
    ...(params.castEdit
      ? {
          castEditCastId: String(params.castEdit.castId),
          castEditName: String(params.castEdit.name ?? ''),
          castEditValues: params.castEdit.values,
          ...(params.castEdit.apply === true ? { castEditApply: true } : {}),
          ...(typeof params.castEdit.therapistId === 'number' ? { castEditTherapistId: params.castEdit.therapistId } : {}),
          ...(params.castEdit.queue && params.castEdit.queue.length > 0 ? { castEditQueue: params.castEdit.queue } : {}),
          ...(params.castEdit.photos ? { castEditPhotos: params.castEdit.photos } : {}),
        }
      : {}),
    // ★★★ 駅ちかのプロフィール更新（第415便）。★ 渡されたときだけ入れる
    ...(params.girlEdit
      ? {
          editCastId: String(params.girlEdit.castId),
          editName: String(params.girlEdit.name ?? ''),
          editValues: params.girlEdit.values,
          ...(params.girlEdit.apply === true ? { editApply: true } : {}),
          ...(typeof params.girlEdit.therapistId === 'number' ? { editTherapistId: params.girlEdit.therapistId } : {}),
          ...(params.girlEdit.photos && params.girlEdit.photos.length > 0 ? { editPhotos: params.girlEdit.photos } : {}),
          ...(params.girlEdit.photoSkipped && params.girlEdit.photoSkipped.length > 0 ? { editPhotoSkipped: params.girlEdit.photoSkipped } : {}),
          ...(params.girlEdit.queue && params.girlEdit.queue.length > 0 ? { editQueue: params.girlEdit.queue } : {}),
        }
      : {}),
    ...(params.girlCreate
      ? {
          createTherapistId: Number(params.girlCreate.therapistId),
          createGirlValues: params.girlCreate.values,
          // ★★★★ 送り方（第235便）。★ 渡されたときだけ入れる。★ 既定は流れの側が持つ
          ...(params.girlCreate.postTo ? { createPostTo: params.girlCreate.postTo } : {}),
          ...(params.girlCreate.rookie === false ? { createRookie: false } : {}),
          ...(params.girlCreate.photoSkip ? { createPhotoSkip: params.girlCreate.photoSkip } : {}),
        }
      : {}),
    // ★ 新着情報（第155便）。★ 渡されたときだけ入れる
    ...(params.article
      ? {
          articleSlot: params.article.slot,
          articleTitle: params.article.title,
          articleBody: params.article.body,
          ...(params.article.girlId ? { articleGirlId: params.article.girlId } : {}),
          ...(params.article.image ? { articleImage: params.article.image } : {}),
          // ★ 渡されたときだけ入れる。★ 無いまま 'upload' にすると段の入口で止まる（第162便）
          ...(params.article.file ? { articleFile: params.article.file } : {}),
        }
      : {}),
    // ★ 即セラ（第143便）。★ 渡されたときだけ入れる
    ...(params.sokusera ? { esutamaSokuseraTherapistId: params.sokusera.therapistId } : {}),
    // ★ 今すぐ→即ヒメ（第214便）。★ apply は明示 true のときだけ実弾
    ...(params.sokuhime
      ? {
          sokuhimeApply: params.sokuhime.apply === true,
          ...(params.sokuhime.therapistId ? { sokuhimeTherapistId: params.sokuhime.therapistId } : {}),
          sokuhimeStage: 'plan' as const,
        }
      : {}),
    // ★ 第1305便: 駅ちかの上位表示。★ 渡されたときだけ入れる
    ...(params.bump?.setting ? { bumpSetting: params.bump.setting } : {}),
    ...(params.bump?.force === true ? { bumpForce: true } : {}),
    // ★ 第1930便: 集客ワンクリックアピールの行ごと。★ 渡されたときだけ入れる
    ...(params.esutamaAppeal && params.esutamaAppeal.rows.length > 0 ? { esutamaAppealOnly: [...params.esutamaAppeal.rows] } : {}),
    ...(params.waitUndo && params.waitUndo.rows.length > 0 ? { waitUndo: params.waitUndo } : {}),
    // ★ 第1799便: エステ魂【オプション】。★ 渡されたときだけ入れる
    ...(params.esutamaOpt ? { esutamaOpt: { key: params.esutamaOpt.key, ...(params.esutamaOpt.force === true ? { force: true } : {}) } } : {}),
    ...(params.zenkokuWait ? { zenkokuWait: { dateISO: params.zenkokuWait.dateISO } } : {}),
    // ★ 第1831便: 全国エステランキングのニュース・おすすめ。★ 渡されたときだけ入れる
    // ★ 第1840便: 駅ちかの動画投稿
    ...(params.ekichikaMovie ? { ekichikaMovie: { index: params.ekichikaMovie.index, girlName: params.ekichikaMovie.girlName, title: params.ekichikaMovie.title, body: params.ekichikaMovie.body, deleteSame: params.ekichikaMovie.deleteSame, videoUrl: movieVideoUrl, videoType: params.ekichikaMovie.videoType } } : {}),
    ...(params.ekichikaMagazine ? { ekichikaMagazine: { index: params.ekichikaMagazine.index, title: params.ekichikaMagazine.title, body: params.ekichikaMagazine.body } } : {}),
    ...(params.cocoaMovie ? { cocoaMovie: { slot: params.slot } } : {}),
    ...(params.zenkokuPhotos ? { zenkokuPhotos: { items: params.zenkokuPhotos.items.map((x) => ({ therapistId: x.therapistId, gid: x.gid, name: x.name, photos: x.photos.map((p) => ({ bucket: p.bucket, path: p.path })), ...(x.values ? { values: { ...x.values } } : {}) })), i: 0 } } : {}),
    ...(params.zenkokuCreate ? { zenkokuCreate: { therapistId: params.zenkokuCreate.therapistId, values: params.zenkokuCreate.values, photos: params.zenkokuCreate.photos } } : {}),
    ...(params.ekichikaRankImage ? { ekichikaRankImage: { index: params.ekichikaRankImage.index, nextIndex: params.ekichikaRankImage.nextIndex, main: params.ekichikaRankImage.main, ranking: params.ekichikaRankImage.ranking } } : {}),
    ...(params.zenkokuOpt ? { zenkokuOpt: { key: params.zenkokuOpt.key, ...(params.zenkokuOpt.force === true ? { force: true } : {}), ...(params.zenkokuOpt.item ? { item: { title: params.zenkokuOpt.item.title, body: params.zenkokuOpt.item.body, image: params.zenkokuOpt.item.image ?? null } } : {}), ...(params.zenkokuOpt.items ? { items: params.zenkokuOpt.items.map((x) => ({ name: x.name })) } : {}), nextIndex: Number(params.zenkokuOpt.nextIndex ?? 0) } } : {}),
    // ★ 第1903便: バニラの店長ブログ。★ 渡されたときだけ入れる
    // ★ 第2073便: はじめての風俗アルバイトの上位表示。★ 渡されたときだけ入れる
    ...(params.job109Bump ? { job109Bump: { ...(params.job109Bump.force === true ? { force: true } : {}) } } : {}),
    ...(params.vanillaBlog ? { vanillaBlog: { item: { title: params.vanillaBlog.item.title, body: params.vanillaBlog.item.body, image: params.vanillaBlog.item.image ?? null }, index: Number(params.vanillaBlog.index) || 0, deleteOld: params.vanillaBlog.deleteOld === true, prevId: params.vanillaBlog.prevId ?? null, ...(params.vanillaBlog.force === true ? { force: true } : {}) } } : {}),
    // ★ 第1811便: エステ魂の投稿。★ 渡されたときだけ入れる
    ...(params.esutamaPost ? { esutamaPost: { key: params.esutamaPost.key, title: params.esutamaPost.title, body: params.esutamaPost.body, ...(params.esutamaPost.force === true ? { force: true } : {}), ...(params.esutamaPost.image ? { image: { path: params.esutamaPost.image.path, index: params.esutamaPost.image.index } } : {}), ...(params.esutamaPost.images && params.esutamaPost.images.length > 0 ? { images: params.esutamaPost.images.map((x) => ({ path: x.path, index: x.index })) } : {}) } } : {}),
    // ★ 第1941便: エステ魂の写メNote。★ 渡されたときだけ入れる
    ...(params.esutamaNote ? { esutamaNote: { index: Number(params.esutamaNote.index), nextIndex: Number(params.esutamaNote.nextIndex), therapistId: Number(params.esutamaNote.therapistId), title: String(params.esutamaNote.title), body: String(params.esutamaNote.body), categoryId: String(params.esutamaNote.categoryId), images: params.esutamaNote.images.map(String) } } : {}),
    // ★ 第1557便: セラピストの並び順。★ 渡されたときだけ入れる
    ...(params.sort ? { sortWant: params.sort.want.map(String) } : {}),
    // ★ エステ魂の写メ日記（第133便）。★ 渡されたときだけ入れる
    ...(params.diary
      ? {
          esutamaDiaryTherapistId: params.diary.therapistId,
          ...(params.diary.diaryId ? { esutamaDiaryPostId: params.diary.diaryId } : {}),
        }
      : {}),
  };
  // ★★★ 実弾なのに相手が指定されていないのは、呼び出し側の間違い。★ 黙って始めない
  if (params.intent === 'diary_push' && !params.diary) {
    throw new Error('diary_push には diary（therapistId）が要る');
  }
  if (params.intent === 'sort_push' && !(params.sort && params.sort.want.length > 0)) {
    throw new Error('sort_push には sort.want（並び）が要る');
  }
  if (params.esutamaOpt && params.provider !== 'esutama') {
    throw new Error('esutamaOpt はエステ魂だけ');
  }
  if (params.esutamaNote && (params.provider !== 'esutama' || params.intent !== 'diary_auto')) {
    throw new Error('esutamaNote はエステ魂の diary_auto だけ');
  }
  if (params.esutamaPost && params.provider !== 'esutama') {
    throw new Error('esutamaPost はエステ魂だけ');
  }
  if (params.ekichikaMovie && params.provider !== 'ekichika') {
    throw new Error('ekichikaMovie は駅ちかだけ');
  }
  if (params.ekichikaMagazine && params.provider !== 'ekichika') {
    throw new Error('ekichikaMagazine は駅ちかだけ');
  }
  if (params.cocoaMovie && (params.provider !== 'ekichika' || params.ekichikaMagazine || params.ekichikaMovie || params.ekichikaRankImage)) {
    throw new Error('cocoaMovie は駅ちかだけ・ほかの投稿と別々に送る');
  }
  if (params.zenkokuPhotos && (params.provider !== 'zenkoku' || params.intent !== 'girl_edit')) {
    throw new Error('zenkokuPhotos は全国エステランキングの girl_edit だけ');
  }
  if (params.zenkokuCreate && params.provider !== 'zenkoku') {
    throw new Error('zenkokuCreate は全国エステランキングだけ');
  }
  if (params.ekichikaRankImage && params.provider !== 'ekichika') {
    throw new Error('ekichikaRankImage は駅ちかだけ');
  }
  if (params.ekichikaRankImage && (params.ekichikaMagazine || params.ekichikaMovie)) {
    throw new Error('店舗メイン／ランキングは別々に送る');
  }
  if (params.ekichikaMagazine && params.ekichikaMovie) {
    throw new Error('マガジンと動画は別々に送る');
  }
  if (params.zenkokuOpt && params.provider !== 'zenkoku') {
    throw new Error('zenkokuOpt は全国エステランキングだけ');
  }
  if (params.vanillaBlog && params.provider !== 'vanilla') {
    throw new Error('vanillaBlog はバニラだけ');
  }
  if (params.job109Bump && params.provider !== 'job109') {
    throw new Error('job109Bump ははじめての風俗アルバイトだけ');
  }
  if (params.zenkokuWait && params.provider !== 'zenkoku') {
    throw new Error('zenkokuWait は全国エステランキングだけ');
  }
  if (params.suguruCellTest && (params.provider !== 'suguru' || params.intent !== 'connect_test')) {
    throw new Error('suguruCellTest は公式HP（すぐるくん）の connect_test だけ');
  }
  if (params.intent === 'bump_auto' && !params.bump?.setting && !params.esutamaAppeal && !params.esutamaOpt && !params.esutamaPost && !params.zenkokuWait && !params.zenkokuOpt && !params.vanillaBlog && !params.job109Bump && !params.ekichikaMovie && !params.ekichikaMagazine && !params.ekichikaRankImage && !params.cocoaMovie) {
    throw new Error('bump_auto には bump.setting（時間帯・間隔）が要る');
  }
  if (params.intent === 'sokusera_push' && !params.sokusera) {
    throw new Error('sokusera_push には sokusera（therapistId）が要る');
  }
  if (params.intent === 'sokuhime_push' && !params.sokuhime?.therapistId) {
    throw new Error('sokuhime_push には sokuhime（therapistId）が要る');
  }
  if (params.intent === 'photo_push') {
    // ★ 読むだけ（probe）のときは girl_id だけでよい。★ 送るときは今までどおり枠と写真が要る
    if (!params.photo?.girlId) throw new Error('photo_push には photo（girlId / slot / file）が要る');
    if (params.photo.probe !== true && (!Number.isFinite(params.photo.slot) || !params.photo.file)) {
      throw new Error('photo_push には photo（girlId / slot / file）が要る');
    }
  }

  // ★ 第1929便（2026-11-11・カッキーさん）: 駅ちかの上位表示の【時刻指定】の回だけは、自動の周でも順番待ちにする。
  //   同じ枠で即ヒメ・写メ日記などが走っていると始められず、指定の時刻から5〜10分遅れていた（03:36・04:05 の回）。
  //   ★ 前の流れが終わりしだい始まる。待つのは15分まで（relayWait の決まりのまま）。★ タイマー更新は今までどおり次の周
  const timedBumpWait = params.whenBusy === 'wait' && params.intent === 'bump_auto' && (
    (params.provider === 'ekichika' && Array.isArray(params.bump?.setting?.times) && (params.bump?.setting?.times?.length ?? 0) > 0)
    // ★ 第2053便（オイルクエスト様 11/29 11:11 の回が抜けた）: エステ魂の集客アピールの時刻指定の回も、前の流れが終わりしだい始める
    || (params.provider === 'esutama' && (params.esutamaAppeal?.rows.length ?? 0) > 0));
  // ★★ 第2117便（2026-12-13・オイルクエスト様のエステ魂の出勤が 12/12 2時から30時間止まった）:
  //   エステ魂は写メ日記・リアルタイム集客・アピール・ブースト・写メNote などの自動の流れが5分ごとに枠を取り、
  //   10分ごとの出勤の周（work_auto）が毎回「別の手順がまだ走っていた」で断られ続けた（失敗ではないので誰も気づかない）。
  //   → 出勤の自動の流れは、断らずに順番待ちにする（前の流れが終わりしだい始まる・待つのは15分まで・枠ごとに3件まで）。
  //   ★ 順番待ちがあると、ほかの自動の流れは割り込まない（yieldToWaiting）＝出勤が先に通る。
  //   ★ WAIT_INTENTS（人が押した操作）には入れない（check:relaywait の決まりのまま）。呼び出し側が順番待ちを頼んだときだけ（media-auto-push・workKick）。
  const autoWorkWait = params.whenBusy === 'wait' && params.intent === 'work_auto';
  const willWait = (params.whenBusy === 'wait' && canWaitIntent(params.intent) && !isAutomaticActor(params.actor)) || timedBumpWait || autoWorkWait;
  const r = await enqueueRelayJob({
    salonId: params.salonId,
    provider: params.provider,
    slot: params.slot,
    purpose: login.purpose,
    method: login.method,
    url: login.url,
    headers: login.headers,
    body: login.body,
    context,
    ...(params.notBefore ? { notBefore: params.notBefore } : {}),
    // ★ 第1296便: 順番待ちにしてよいのは、人が押した 削除・プロフィール更新・新規登録 だけ（呼び出し側の頼みを、ここでもう一度ふるいにかける）
    ...(willWait ? { whenBusy: 'wait' as const } : {}),
    // ★ 第2053便: 自動の周から始める流れは、順番待ち（時刻指定の上位表示・集客アピールなど）に割り込まない
    ...(!willWait && isAutomaticActor(params.actor) ? { yieldToWaiting: true } : {}),
  });

  if (r.ok && r.waiting === true) {
    // ★★★ 第1296便: 順番待ちで受け付けた。★ 記録に残す（押してから始まるまで「更新結果」に何も出ない時間を作らない）。
    //   ★ 記録の種類は足さない（flow_stalled のまま・reason で見分ける）。古い画面は summary をそのまま出す。
    await recordMediaAudit({
      salonId: params.salonId,
      provider: params.provider,
      slot: params.slot,
      event: 'flow_stalled',
      outcome: 'ok',   // ★ 断っていない。受け付けて、あとで始める
      summary: waitAcceptedSummary(targetLabel(params.provider, params.slot), params.intent),
      // ★ 第1929便: 上位表示の時刻指定の順番待ちは、店舗様の画面からたたむ（自動の周の中のことなので）
      detail: { reason: WAIT_REASON_ACCEPTED, intent: params.intent, flowId: context.flowId, ...(timedBumpWait || autoWorkWait ? AUDIT_SHOP_HIDDEN : {}) },
      actor: params.actor ?? 'system',
      jobId: r.jobId,
    });
    return {
      ok: true,
      jobId: r.jobId,
      flowId: context.flowId,
      waiting: true,
      note: '受け付けました。' + (findMediaSite(params.provider)?.name ?? 'このサイト') + 'で別の更新が動いているため、終わりしだい順番に始めます',
    };
  }

  if (!r.ok) {
    // ★★★ 第157便: 断られたことを記録に残す。
    //   ★ 口（API）を叩いたときは ok:false が返るので運営には見える。
    //   ★★ しかし**周（cron）から積んだときは誰も見ていない**。★ 残さなければ消える。
    await recordMediaAudit({
      salonId: params.salonId,
      provider: params.provider,
      slot: params.slot,
      event: 'flow_stalled',
      outcome: 'stopped',   // ★ 異常ではない。★ ただし【始まらなかった】ことは言う
      // ★ 行は残す。★ 店舗様の画面からはたたむ（上と同じ理由）
      detail: { reason: 'busy', intent: params.intent, flowId: context.flowId, ...AUDIT_SHOP_HIDDEN },
      actor: params.actor ?? 'system',
    });
    // ★ 第1294便: 店舗様に見える文。内部の説明（r.detail＝「read→変更→write→再read の順序を守るための仕掛け…」）をそのまま出さない
    return { ok: false, reason: 'busy', note: 'いま' + (findMediaSite(params.provider)?.name ?? 'このサイト') + 'で別の更新が動いています。少し待ってから、もう一度お試しください' };
  }
  return {
    ok: true,
    jobId: r.jobId,
    flowId: context.flowId,
    note: '受け付けました。数分お待ちください',   // ★ 第1294便: 「中継役」は内部の言葉なので外した
  };
}

/**
 * ★★ 第2107便（2026-12-09・カッキーさん）: 時刻指定の上位表示・集客アピールの「済み」の印を戻す（第2089便の中身を切り出した）。
 *   ★ 印が【この流れが書いた値のまま】のときだけ戻す（あとの回の印を巻き戻さない）。戻すと、5分ごとの見回りが同じ回をやり直す（時刻から30分まで）。
 *   ★ 使うところ: ①順番待ちのまま取りやめになったとき（recordWaitExpired）
 *                 ②流れの途中で次の段を積めなかったとき（★ 第2107便: オイルクエスト様の集客アピールが1日9回・8回で止まっていた。
 *                   17:07 の回がログイン画面を読んだあと、別の流れに枠を取られて静かに消え、印が「済み」のまま残っていた）
 */
async function undoTimedBumpMarks(
  params: { salonId: number; provider: string; slot: number },
  waitUndo: RelayFlowContext['waitUndo'],
  jobId: string,
): Promise<{ retried: boolean; tooLate: boolean }> {
  let retried = false;
  let tooLate = false;
  if (!waitUndo || !Array.isArray(waitUndo.rows)) return { retried, tooLate };
  const svc = createServiceClient();
  for (const u of waitUndo.rows) {
    if (!u || typeof u.wrote !== 'string' || u.wrote === '') continue;
    const q = u.rowKey === null
      ? svc.from('salon_import_sources').update({ bump_times_done_at: u.timesDoneAt ?? null, bump_auto_at: u.autoAt ?? null })
          .eq('salon_id', params.salonId).eq('provider', params.provider).eq('slot', params.slot).eq('bump_times_done_at', u.wrote).select('salon_id')
      : svc.from('conecf_esutama_appeal_rows').update({ times_done_at: u.timesDoneAt ?? null, auto_at: u.autoAt ?? null })
          .eq('salon_id', params.salonId).eq('row_key', u.rowKey).eq('times_done_at', u.wrote).select('salon_id');
    const { data: back, error: uErr } = await q;
    if (uErr) console.error('[relay] 時刻指定の印を戻せなかった', jobId, uErr.message);
    // ★ 第2090便: やり直すのは、指定の時刻から30分まで（見回りの決まり）。過ぎていたら「もう一度試します」とは書かない
    else if ((back ?? []).length > 0 && Date.now() - Date.parse(u.wrote) < 30 * 60 * 1000) retried = true;
    else if ((back ?? []).length > 0) tooLate = true;
  }
  return { retried, tooLate };
}

/**
 * ★★★ 第1296便: 順番待ちのまま15分を過ぎて、始めずに取りやめた操作を記録に残す。
 *   ★ 呼び出し元は promoteWaitingRelayJobs()（引き取りのついで）。行はもう 'expired' に落としてある。
 *   ★ 相手サイトへは何も送っていない（ログインもしていない）。
 *   ★ 削除の場合: その方は非公開のまま残る（削除の続き finishGirlDelete は、待っているサイトが残っているので本人を消さない）。
 *   ★ 文脈が読めなくても黙らない（何の操作かは言えないが、取りやめたことは残す）。
 */
export async function recordWaitExpired(params: {
  jobId: string;
  salonId: number;
  provider: string;
  slot: number;
  contextEnc: string | null;
}): Promise<void> {
  let intent = '';
  let flowId = '';
  let waitUndo: RelayFlowContext['waitUndo'];
  if (params.contextEnc) {
    try {
      const context = openContext<RelayFlowContext>(params.contextEnc, params.jobId);
      intent = String(context.intent ?? '');
      flowId = String(context.flowId ?? '');
      waitUndo = context.waitUndo;
    } catch (e) {
      console.error('[relay] 順番待ちの文脈を開けなかった（操作の名前なしで記録する）', params.jobId, e instanceof Error ? e.message : 'unknown');
    }
  }
  // ★★ 第2089便（2026-12-03・カッキーさん）: 時刻指定の上位表示・集客アピールが、順番待ちのまま取りやめになったら「済み」の印を戻す。
  //   戻さないと、その回は押されないまま終わっていた（12/3 0:38〜1:11 オイルクエスト様で4回）。戻すと、5分ごとの見回りが同じ回をやり直す（時刻から30分まで）。
  //   ★ 印が【この流れが書いた値のまま】のときだけ戻す（あとの回の印を巻き戻さない）。
  const { retried, tooLate } = intent === 'bump_auto'
    ? await undoTimedBumpMarks(params, waitUndo, params.jobId)
    : { retried: false, tooLate: false };
  await recordMediaAudit({
    salonId: params.salonId,
    provider: params.provider,
    slot: params.slot,
    event: 'flow_stalled',
    outcome: 'stopped',   // ★ 始めなかった。店舗様の画面に出す（押した操作が行われていないので）
    summary: retried
      ? `${targetLabel(params.provider, params.slot)}の前の更新が終わらなかったため、この回の上位表示はまだ押せていません。次の見回り（5分ごと）でもう一度試します`
      : tooLate
        ? `${targetLabel(params.provider, params.slot)}の前の更新が終わらなかったため、この回の上位表示は押せませんでした（指定の時刻から30分を過ぎたため、次の回から続けます）`
        : waitExpiredSummary(targetLabel(params.provider, params.slot), intent),
    detail: { reason: WAIT_REASON_EXPIRED, ...(intent ? { intent } : {}), ...(flowId ? { flowId } : {}), ...(retried ? { retry: true } : {}) },
    actor: 'system:relay-wait',
    jobId: params.jobId,
  });
}

/**
 * 閉じたジョブの応答を見て、フローを1段進める。
 * ★ 呼び出し元は completeRelayJob()。例外はそちらで拾って握るので、ここでは素直に投げてよい。
 */
export async function advanceRelayFlow(params: {
  jobId: string;
  salonId: number;
  provider: string;
  slot: number;
  purpose: string;
  contextEnc: string;
  response: RelayResponse;
}): Promise<{ note: string }> {
  const context = openContext<RelayFlowContext>(params.contextEnc, params.jobId);

  // ★ 本文は要る段だけ展開する。出勤ページは実測2.3MB あるので、login では触らない
  const needsBody = params.purpose !== 'login';
  const body = needsBody ? unpackBody(params.response.bodyPacked) : '';

  const outcome = advanceFlow({
    purpose: params.purpose,
    status: params.response.status,
    headers: params.response.headers,
    body,
    context,
  });

  // ★ 第1699便: let（同名に結びつけたとき、止めた行を成功の行に書き換える・markAlreadyListedLinked）
  let audits: FlowAudit[] = [...outcome.audits];
  let note = outcome.note;
  let next: FlowNextRequest | null = outcome.kind === 'next' ? outcome.next : null;

  // ★★★ 読めたあと、DB を読んで計画を立てる（第43便＝試し打ち／第46便＝送信）。
  //   純粋関数側（advanceFlow）は「読めた。あとは突き合わせ」までしか言わない。
  //   ★ 試し打ちのときは次を積まない ＝ 駅ちかへ何も飛ばない。
  //   ★ 送信のときだけ、承認の指紋が一致していれば write_work を積む。
  // ★★★ 名簿を読めた（第50便）。写しを1件だけ上書きで残す。
  //   ★ 次を積まない ＝ ここで駅ちかとのやりとりは終わり。**何も書き換えていない。**
  if (outcome.kind === 'roster') {
    const r = await saveRoster(params, outcome.page, context);
    audits.push(...r.audits);
    note = outcome.note + ' → ' + r.note;
  }

  // ★ 即ヒメ設定画面を読めた（第213便）。★ 写しを1件だけ上書きで残す。
  //   ★ sokuhime_read はここで終わり（何も書き換えていない）。
  //   ★ sokuhime_push / sokuhime_auto（第214便）: 段（sokuhimeStage）で分ける
  //     plan        … DB を読んで計画 → 試し打ちなら記録して終わり／実弾なら check か del を積む
  //     verify_batch … ★ 第327便。6人ぶん送り終えたあとの【1回だけ】の読み直し → まとめて照合
  //     verify_set / verify_del … ★ 第327便より前の形（1人ずつ照合）。★ 積み残しの job のために残す
  if (outcome.kind === 'sokuhime') {
    const r = await saveSokuhime(params, outcome.page, context);
    note = outcome.note + ' → ' + r.note;
    if (context.intent === 'sokuhime_push' || context.intent === 'sokuhime_auto') {
      // ★ 第1281便: 即ヒメ設定画面を読んだ応答の Cookie を足した文脈で、確認 → 設定 → 解除 へ進む（出勤の第1270便と同じ形）
      const s = await advanceSokuhime(params, outcome.page, outcome.cookie ? { ...context, cookie: outcome.cookie } : context);
      audits.push(...s.audits);
      note = note + ' → ' + s.note;
      next = s.next ?? null;
    }
  }

  // ★★★ ニュースの一覧を読めた（第158便）。★ 写しを1件だけ上書きで残す。
  //   ★★ 止まる場合（記事が無い・枠が一覧に無い）でも【写しは残す】。
  //     ★ 落とすと画面は「まだ読んでいない」ままになり、店舗様は同じところでもう一度つまずく。
  //   ★ next を持っていることがある（article_dryrun / article_push は編集ページへ進む）。
  if (outcome.kind === 'article_slots') {
    const r = await saveArticleSlots(params, { rows: outcome.rows, girls: outcome.girls }, context);
    audits.push(...r.audits);
    note = outcome.note + ' → ' + r.note;
    next = outcome.next ?? null;
  }

  // ★★★ 投稿用メールアドレスを読めた（第53便）。
  //   ★ 次を積まない ＝ 駅ちかとのやりとりはここで終わり。何も書き換えていない。
  //   ★ フクエス側を書くかどうかは intent で決まる（mail_dryrun は数えるだけ）。
  if (outcome.kind === 'maillist') {
    const r = await saveMailList(params, outcome.page, context);
    audits.push(...r.audits);
    note = outcome.note + ' → ' + r.note;
  }

  // ★ 第1245便: この周で「フクエス側の材料と相手サイトが同期できた」か（自動反映だけ。指紋は始めるときに文脈へ入れてある）
  let workSynced = false;

  if (outcome.kind === 'plan_work') {
    // ★★★ 第1270便: 出勤ページを読んだ応答の Cookie を足した文脈で、計画 → 書き込みへ進む（lib/relayFlow.ts の afterReadWork）。
    //   ★ ここで文脈の cookie（ログイン直後のまま）を使うと、フォームの fuel_csrf_token と Cookie が合わず、駅ちかが書き込みを黙って捨てる。
    const r = await planWork(params, outcome.page, outcome.cookie ? { ...context, cookie: outcome.cookie } : context);
    audits.push(...r.audits);
    note = outcome.note + ' → ' + r.note;
    next = r.next ?? null;
    if (r.synced) workSynced = true;
  }

  // ★★ エステラブの名簿を読めた（第78便）。★ この便では【保存しない】。
  //   ★ 読めたことと、同名が居るかを note に出すだけ。次を積まないので何も書き換えていない。
  //   ★ warnings は黙って捨てない（記録に残す）。
  // ★★★ 写メ日記の一覧を読めた（第95便）。
  //   ★ どれを開くかは DB（salon_diary_imports）を読まないと決められない。
  //     ★ 判断そのものは selectDiariesToFetch / planDiaryPaging（純粋関数）が持つ。
  if (outcome.kind === 'diary_list') {
    const r = await planDiaryList(params, outcome.page, outcome.pageNumber, context);
    audits.push(...r.audits);
    note = outcome.note + ' → ' + r.note;
    next = r.next ?? null;
  }

  // ★★★ 写メ日記を1件開いた（第95便）。★ ここで初めてフクエス側に書く。
  //   ★ 読めなかった1件も、記録だけ残して次へ進む（店ごと止めない）。
  if (outcome.kind === 'diary_detail') {
    const r = await saveDiaryDetail(params, outcome.detail, outcome.diaryId, context);
    audits.push(...r.audits);
    note = outcome.note + ' → ' + r.note;
    next = r.next ?? null;
  }

  if (outcome.kind === 'esulove_roster') {
    if (outcome.warnings.length > 0) {
      console.warn('[relay] エステラブ名簿の気になること:', outcome.warnings.join(' / '));
    }
    const r = await planEsulove(params, outcome.rows, context);
    audits.push(...r.audits);
    note = outcome.note + ' → ' + r.note;
    // ★★ 次は積まない。★ この便では【送らない】。駅ちかで踏んだ順番（第43便 試し打ち → 第46便 送信）と同じ
  }

  // ★★★ エステ魂のログイン画面を読めた（第109便）。★ ここで初めて認証情報を復号してログイン POST を組む。
  //   ★ 純粋関数側は csrf と Cookie しか持っていない。パスワードは文脈に入れない（この関数の中だけ）。
  if (outcome.kind === 'esutama_login_needed') {
    const r = await buildEsutamaLoginStep(params, outcome.csrf, outcome.context);
    if ('stop' in r) {
      audits.push(...r.stop.audits);
      note = outcome.note + ' → ' + r.stop.note;
    } else {
      next = r.next;
    }
  }

  // ★★★ エステ魂の名簿を読めた（第109便）。写しを残し、intent に応じて出勤表の段へ進む。
  //   ★ connect_test / roster_read はここで終わり（何も書き換えていない）。
  if (outcome.kind === 'esutama_roster') {
    if (outcome.warnings.length > 0) console.warn('[relay] エステ魂名簿の気になること:', outcome.warnings.join(' / '));
    const snap = await saveEsutamaRoster(params, outcome.rows, outcome.context);
    note = outcome.note + ' → ' + snap.note;
    if (context.intent === 'work_dryrun' || context.intent === 'work_push' || context.intent === 'work_auto') {
      const r = await planEsutama(params, outcome.rows, outcome.context);
      audits.push(...r.audits);
      note = note + ' → ' + r.note;
      next = r.next ?? null;
    }
  }

  // ★★★ 公式HP すぐるくん（第2174便）: ログイン画面を読めた → ここで初めて認証情報を復号してログイン POST を組む
  if (outcome.kind === 'suguru_login_needed') {
    const r = await buildSuguruLoginStep(params, outcome.form, outcome.context);
    if ('stop' in r) {
      audits.push(...r.stop.audits);
      note = outcome.note + ' → ' + r.stop.note;
    } else {
      next = r.next;
    }
  }

  // ★★★ 公式HP すぐるくんのセラピスト一覧を読めた（第2174便）。写しを残して終わる（この便は接続の確認まで）
  if (outcome.kind === 'suguru_roster') {
    if (outcome.warnings.length > 0) console.warn('[relay] 公式HP（すぐるくん）の一覧の気になること:', outcome.warnings.slice(0, 10).join(' / '));
    const snap = await saveEsutamaRoster(params, outcome.rows.map((r) => ({ castId: r.castId, name: r.name, hidden: r.hidden })) as EsutamaRosterRow[], outcome.context);
    note = outcome.note + ' → ' + snap.note;
    // ★ 第2176便: 接続テストでも7日分の出勤を読んで、コネックエフの出勤と比べる（読むだけ。全国エステランキングの第1773便と同じ）
    if (outcome.context.suguruTest) {
      // ★ 第2177便: 保存の試し（運営だけ）。出勤の画面を読んで、空のマスを1つ選ぶところから
      const names: Record<string, string> = {};
      for (const r of outcome.rows) names[r.castId] = r.name;
      const tctx: RelayFlowContext = { ...outcome.context, suguruNames: names };
      const first = suguruTestFirstRequest(tctx);
      next = first ?? null;
      note = note + (first ? ' → 保存の試しのために出勤を読む' : ' → 保存の試しを始められない（ドメインか Cookie が無い）');
    } else if (context.intent === 'connect_test' || context.intent === 'work_dryrun' || context.intent === 'work_push' || context.intent === 'work_auto') {
      const r = await planSuguru(params, outcome.rows, outcome.context);
      audits.push(...r.audits);
      note = note + ' → ' + r.note;
      next = r.next ?? null;
    }
  }

  // ★★★ 全国エステランキング（第1769便）: ログイン画面を読めた → ここで初めて認証情報を復号してログイン POST を組む
  if (outcome.kind === 'zenkoku_login_needed') {
    const r = await buildZenkokuLoginStep(params, outcome.form, outcome.context);
    if ('stop' in r) {
      audits.push(...r.stop.audits);
      note = outcome.note + ' → ' + r.stop.note;
    } else {
      next = r.next;
    }
  }

  // ★★★ 全国エステランキングのセラピスト一覧を読めた（第1769便）。写しを残し、出勤の用事なら7日分の計画を入れて1日目へ
  if (outcome.kind === 'zenkoku_roster') {
    if (outcome.warnings.length > 0) console.warn('[relay] 全国エステランキングの一覧の気になること:', outcome.warnings.join(' / '));
    // ★★ 第2025便（2026-11-16・カッキーさん）: 非公開の人数の見張り。オイルクエスト様で 11/16 朝6時ごろ「5人だけ公開・あとは非公開」になっていた
    //   （コネックエフの記録に非公開にする操作は無い・原因不明）。写しに非公開の印も残し、前の写しより急に増えたら運営にメールする。
    const hiddenWatch = await watchZenkokuHidden(params, outcome.rows);
    if (hiddenWatch.audit) audits.push(hiddenWatch.audit);
    const snap = await saveEsutamaRoster(params, outcome.rows.map((r) => ({ castId: r.gid, name: r.name, hidden: r.hidden })) as EsutamaRosterRow[], outcome.context);
    note = outcome.note + ' → ' + snap.note + (hiddenWatch.note ? ' → ' + hiddenWatch.note : '');
    // ★ 第1773便: 全国は書き込みを開けるまで、接続テストでも7日分を読む（読むだけ。店舗様・運営が画面のボタンで確かめられるように）
    if (context.intent === 'work_dryrun' || context.intent === 'work_push' || context.intent === 'work_auto' || context.intent === 'connect_test') {
      const r = await planZenkoku(params, outcome.rows, outcome.context);
      audits.push(...r.audits);
      note = note + ' → ' + r.note;
      next = r.next ?? null;
    }
  }

  // ★★★ 魂セラピスト一覧を読めた（第133便）。★ ここで初めて【誰のどの日記を送るか】が決まる。
  //   ★ 判断は純粋関数（esutamaDiaryPlan）。ここは DB から材料を集めて渡すだけ。
  //   ★★ diary_dryrun はここで終わり＝**代理ログインもしない・1文字も書かない。**
  if (outcome.kind === 'esutama_therapists'
      && (context.intent === 'sokusera_push' || context.intent === 'sokusera_auto')) {
    // ★ 即セラ（第143便）。★ 同じ一覧を使うが、決めることが違う
    const r = await planEsutamaSokusera(params, outcome.rows, outcome.ctk, outcome.context);
    audits.push(...r.audits);
    note = outcome.note + ' → ' + r.note;
    next = r.next ?? null;
  } else if (outcome.kind === 'esutama_therapists' && context.esutamaNote) {
    // ★ 第1941便: 写メNote（決めた投稿内容を1件）。★ 写メ日記の転送とは相手の決め方が違う
    const r = await planEsutamaNote(params, outcome.rows, outcome.ctk, outcome.context);
    audits.push(...r.audits);
    note = outcome.note + ' → ' + r.note;
    next = r.next ?? null;
  } else if (outcome.kind === 'esutama_therapists') {
    const r = await planEsutamaDiary(params, outcome.rows, outcome.ctk, outcome.context);
    audits.push(...r.audits);
    note = outcome.note + ' → ' + r.note;
    next = r.next ?? null;
  }

  // ★★★ 媒体に1人 登録できた（第232便＝エステ魂／第234便＝駅ちか）。★ **ここで番号を表に書く。**
  //   ★★★ これを書き落とすと、次に同じ人を送ろうとしたとき「向こうに居ない」と判断して
  //     **もう1人作ってしまう**（二重掲載を自分で作る・禁則269）。★ だから流れの最後で必ず書く。
  //   ★ 書けなかったら **記録に残して人に見せる**（黙って落とさない）。
  // ★★★★★★ 【第249便】'next'（★ まだ続く）でも書く。★ 登録のあと写真まで送る流れで、
  //   写真の段で止まっても **番号だけは表に残す**ため。★ 残らないと次の周でもう1人作る。
  if ((outcome.kind === 'done' || outcome.kind === 'next') && outcome.mediaCreated) {
    const c = outcome.mediaCreated;
    if (c.therapistId > 0) {
      const r = await rememberCastId(createServiceClient(), {
        therapistId: c.therapistId, provider: params.provider, slot: params.slot, castId: c.castId,
      });
      if (r.ok) {
        note = note + ' → フクエスの ' + c.name + 'さん（id ' + c.therapistId + '）と cast_id ' + c.castId + ' を結びつけた';
      } else {
        audits.push({
          event: params.provider === 'ekichika' ? 'create_girl' : 'create_cast', outcome: 'failed',
          summary: c.name + 'さんは登録できましたが、番号の結びつけに失敗しました（cast_id ' + c.castId + '）。★ このままだと二重に登録される恐れがあります',
          detail: { name: c.name, castId: c.castId, therapistId: c.therapistId, reason: 'link_failed', note: r.error ?? null, flowId: context.flowId },
        });
        note = note + ' → ★ 番号の結びつけに失敗: ' + (r.error ?? '理由不明');
      }
    }
  }

  // ★★★ 第1495便（2026-10-15・カッキーさん）: 登録しようとしたら同じ名前がもう媒体に居た → 番号が空いていれば**その場で結びつける**。
  //   ★ 10/14 の事件（新人の投稿用アドレスが結びつかない）と同じ根: 店舗様が駅ちかで先に登録してから「サイトへ登録」を押すと、
  //     これまでは「すでに居ます。登録しませんでした」で終わり、番号（castId）が結びつかないままだった。
  //     番号が無いと、投稿用アドレス（saveMailList）・出勤（planWork）・写真のどれもその方には届かない。
  //   ★★ 結ぶ条件（緩めない）: 媒体側で同名が1人だけ（純粋関数側が見る）／その番号がまだ誰にも結ばれていない／
  //     その方にこの媒体・枠の番号がまだ無い。★ 第1290便（増えた1人は名前が合うときだけ結ぶ）と同じ物差し。
  //   ★ 結べなかったときも黙らない（記録に理由を残す）。★ 結んでも相手サイトには何も書かない。
  if (outcome.kind === 'done' && outcome.mediaFound) {
    const f = outcome.mediaFound;
    const svc = createServiceClient();
    const siteLabel = (findMediaSite(params.provider)?.name ?? 'このサイト') + (params.slot > 1 ? `（枠${params.slot}）` : '');
    const { data: ths } = await svc.from('therapists').select('id, import_cast_id').eq('salon_id', params.salonId);
    const { maps, error: mapErr } = await loadCastIds(svc, {
      therapists: (ths ?? []) as Array<{ id: number; import_cast_id?: string | null }>,
      provider: params.provider, slot: params.slot,
    });
    const takenBy = mapErr ? undefined : maps.byCastId.get(f.castId);
    const mine = mapErr ? undefined : (maps.castIdOf.get(f.therapistId) ?? null);
    if (mapErr) {
      note = note + ' → ★ 番号の表を読めなかったので結ばない: ' + mapErr;
    } else if (takenBy !== undefined && takenBy !== f.therapistId) {
      audits.push({
        event: 'cast_id_linked', outcome: 'stopped',
        summary: `${siteLabel}の「${f.mediaName}」は、すでに別の方と結びついているため、${f.name}さんとは結びつけませんでした。「サイトへ登録」の画面でご確認ください`,
        detail: { therapistId: f.therapistId, castId: f.castId, reason: 'taken', flowId: context.flowId },
      });
      note = note + ' → ★ 番号は別の方のもの（結ばない）';
    } else if (takenBy === f.therapistId) {
      // ★ 第1699便（A-5）: もう結びついている＝成功の1行に
      audits = markAlreadyListedLinked(audits, { castId: f.castId, name: f.name, siteLabel, therapistId: f.therapistId });
      note = note + ' → 番号はもう結びついている（何もしない）';
    } else if (mine) {
      audits.push({
        event: 'cast_id_linked', outcome: 'stopped',
        summary: `${f.name}さんには${siteLabel}の番号がすでにあるため、「${f.mediaName}」とは結びつけませんでした。「サイトへ登録」の画面でご確認ください`,
        detail: { therapistId: f.therapistId, castId: f.castId, current: mine, reason: 'has_other', flowId: context.flowId },
      });
      note = note + ' → ★ この方は別の番号を持っている（結ばない）';
    } else {
      const r = await rememberCastId(svc, { therapistId: f.therapistId, provider: params.provider, slot: params.slot, castId: f.castId });
      // ★★ 第1699便（A-5）: 結びつけられたら「すでに居ます（止めました）」の行を成功の1行に書き換える。結びつけの行は足さない（同じことを二度言わない）
      if (r.ok) {
        const before = JSON.stringify(audits);
        audits = markAlreadyListedLinked(audits, { castId: f.castId, name: f.name, siteLabel, therapistId: f.therapistId });
        if (JSON.stringify(audits) !== before) {
          note = note + ' → 同名の登録に結びつけた（cast_id ' + f.castId + '）';
        } else {
          audits.push({
            event: 'cast_id_linked', outcome: 'ok',
            summary: `${siteLabel}の「${f.mediaName}」と、${f.name}さんを結びつけました（同じ名前の登録がすでにあったため、新しく登録はしていません）`,
            detail: { therapistId: f.therapistId, castId: f.castId, reason: 'already_listed_linked', note: null, flowId: context.flowId },
          });
          note = note + ' → 同名の登録に結びつけた（cast_id ' + f.castId + '）';
        }
      } else audits.push({
        event: 'cast_id_linked', outcome: r.ok ? 'ok' : 'failed',
        summary: r.ok
          ? `${siteLabel}の「${f.mediaName}」と、${f.name}さんを結びつけました（同じ名前の登録がすでにあったため、新しく登録はしていません）`
          : `${siteLabel}の「${f.mediaName}」と、${f.name}さんを結びつけられませんでした`,
        detail: { therapistId: f.therapistId, castId: f.castId, reason: r.ok ? 'already_listed_linked' : 'link_failed', note: r.error ?? null, flowId: context.flowId },
      });
      if (!r.ok) note = note + ' → ★ 結びつけに失敗: ' + (r.error ?? '理由不明');
    }
  }

  // ★★ 第1305便: 駅ちかの上位表示の状態（残り回数・最終更新日）を表に書く。★ 周が次に押すかを決める材料。
  //   ★ 書けなくても流れは止めない（次の周がもう一度読みに行くだけ）。★ ただし黙らない（ログに残す）。
  //   ★ 列が無い（追加SQL_第1305便が未適用）ときもここで失敗するだけ。
  // ★ 第1314便: エステ魂の集客ワンクリックアピールも同じ列に書く（provider='esutama' の行）
  if (outcome.kind === 'done' && outcome.ekichikaBump && (params.provider === 'ekichika' || params.provider === 'esutama')) {
    const b = outcome.ekichikaBump;
    const { error: bErr } = await createServiceClient()
      .from('salon_import_sources')
      .update({
        bump_remaining: b.remaining,
        bump_quota: b.quota,
        bump_read_at: b.readAt,
        ...(b.lastAt ? { bump_last_at: b.lastAt } : {}),
      })
      .eq('salon_id', params.salonId).eq('provider', params.provider).eq('slot', params.slot);
    if (bErr) console.error('[relay] 上位表示の状態を書けなかった', params.salonId, params.slot, bErr.message);
    else note = note + ' → 上位表示の状態（残り ' + (b.remaining ?? '?') + '）を記録した';
  }

  // ★★ 第1930便: 集客ワンクリックアピールの行ごとの状態を表に書く。★ 書けなくても流れは止めない（黙らない）
  if (outcome.kind === 'done' && outcome.esutamaAppealRows && params.provider === 'esutama') {
    const a = outcome.esutamaAppealRows;
    const svcA = createServiceClient();
    for (const r of a.rows) {
      const { error: rErr } = await svcA.from('conecf_esutama_appeal_rows')
        .update({
          remaining: r.remaining,
          read_at: a.readAt,
          ...(r.lastAt ? { last_at: r.lastAt } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq('salon_id', params.salonId).eq('row_key', r.row);
      if (rErr) console.error('[relay] 集客アピールの行の状態を書けなかった', params.salonId, r.row, rErr.message);
    }
    note = note + ' → 集客アピールの行ごとの状態を記録した';
  }

  // ★★ 第1799便: エステ魂【オプション】の状態（残り回数・最後に押せた時刻・結果）を表に書く。★ 書けなくても流れは止めない（黙らない）
  if (outcome.kind === 'done' && outcome.esutamaOpt && params.provider === 'esutama') {
    const o = outcome.esutamaOpt;
    const { error: oErr } = await createServiceClient()
      .from('conecf_esutama_options')
      .update({
        remaining: o.remaining,
        read_at: o.readAt,
        last_outcome: o.outcome.slice(0, 200),
        ...(o.pressed && o.lastAt ? { last_at: o.lastAt } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('salon_id', params.salonId).eq('option_key', o.key);
    if (oErr) console.error('[relay] エステ魂オプションの状態を書けなかった', params.salonId, o.key, oErr.message);
    else note = note + ' → オプションの状態（残り ' + (o.remaining ?? '?') + '）を記録した';
  }

  // ★★ 第1811便: エステ魂の投稿（リアルタイム集客）の結果を表に書く。★ 書けなくても流れは止めない（黙らない）
  if (outcome.kind === 'done' && outcome.esutamaPost && params.provider === 'esutama') {
    const o = outcome.esutamaPost;
    const { error: pErr } = await createServiceClient()
      .from('conecf_esutama_posts')
      .update({
        read_at: o.readAt,
        last_outcome: o.outcome.slice(0, 200),
        ...(o.posted && o.lastAt ? { last_at: o.lastAt } : {}),
        // ★ 第1812便: 画像を付けて投稿できたら、次は次の画像
        ...(o.imageIndex !== null && o.imageIndex !== undefined ? { next_image: o.imageIndex + 1 } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('salon_id', params.salonId).eq('post_key', o.key);
    if (pErr) console.error('[relay] エステ魂の投稿の状態を書けなかった', params.salonId, o.key, pErr.message);
    else note = note + ' → 投稿の状態（' + o.outcome.slice(0, 40) + '）を記録した';
  }

  // ★★ 第1840便: 駅ちかの動画投稿の結果を表に書く。★ 書けなくても流れは止めない（黙らない）
  if (outcome.kind === 'done' && outcome.ekichikaMovie && params.provider === 'ekichika') {
    const o = outcome.ekichikaMovie;
    const { error: mErr } = await createServiceClient()
      .from('conecf_ekichika_movies')
      .update({ last_outcome: o.outcome.slice(0, 200), ...(o.done && o.lastAt ? { last_at: o.lastAt } : {}), updated_at: new Date().toISOString() })
      .eq('salon_id', params.salonId).eq('slot', params.slot);
    if (mErr) console.error('[relay] 駅ちかの動画投稿の状態を書けなかった', params.salonId, params.slot, mErr.message);
    else note = note + ' → 動画投稿の状態（' + o.outcome.slice(0, 40) + '）を記録した';
  }

  // ★★ 第1917便: ココアの動画の記事の結果を表に書く。★ 書けなくても流れは止めない（黙らない）
  if (outcome.kind === 'done' && outcome.cocoaMovie && params.provider === 'ekichika') {
    const o = outcome.cocoaMovie;
    const { error: cErr } = await createServiceClient()
      .from('conecf_cocoa_accounts')
      .update({ movie_last_result: o.outcome.slice(0, 200), ...(o.done && o.lastAt ? { movie_last_at: o.lastAt } : {}), updated_at: new Date().toISOString() })
      .eq('salon_id', params.salonId).eq('slot', params.slot);
    if (cErr) console.error('[relay] ココアの動画の記事の状態を書けなかった', params.salonId, params.slot, cErr.message);
    else note = note + ' → ココアの動画の記事の状態（' + o.outcome.slice(0, 40) + '）を記録した';
  }

  // ★★ 第1844便: 駅ちかのプラチナムマガジンの結果を表に書く。★ 書けなくても流れは止めない（黙らない）
  if (outcome.kind === 'done' && outcome.ekichikaMagazine && params.provider === 'ekichika') {
    const o = outcome.ekichikaMagazine;
    const { error: gErr } = await createServiceClient()
      .from('conecf_ekichika_magazines')
      .update({ last_outcome: o.outcome.slice(0, 200), ...(o.done && o.lastAt ? { last_at: o.lastAt } : {}), updated_at: new Date().toISOString() })
      .eq('salon_id', params.salonId).eq('slot', params.slot);
    if (gErr) console.error('[relay] 駅ちかのマガジンの状態を書けなかった', params.salonId, params.slot, gErr.message);
    else note = note + ' → マガジンの状態（' + o.outcome.slice(0, 40) + '）を記録した';
  }

  // ★★ 第1846便: 駅ちかの店舗メイン／ランキングの結果を表に書く。★ うまくいったら次の組へ進める。書けなくても流れは止めない
  if (outcome.kind === 'done' && outcome.ekichikaRankImage && params.provider === 'ekichika') {
    const o = outcome.ekichikaRankImage;
    const { error: rErr } = await createServiceClient()
      .from('conecf_ekichika_rankimgs')
      .update({ last_outcome: o.outcome.slice(0, 200), ...(o.done && o.lastAt ? { last_at: o.lastAt, next_index: o.nextIndex } : {}), updated_at: new Date().toISOString() })
      .eq('salon_id', params.salonId).eq('slot', params.slot);
    if (rErr) console.error('[relay] 駅ちかの店舗メイン／ランキングの状態を書けなかった', params.salonId, params.slot, rErr.message);
    else note = note + ' → 店舗メイン／ランキングの状態（' + o.outcome.slice(0, 40) + '）を記録した';
  }

  // ★★ 第1831便: 全国エステランキングのニュース・おすすめの結果を表に書く。★ 書けなくても流れは止めない（黙らない）
  if (outcome.kind === 'done' && outcome.zenkokuOpt && params.provider === 'zenkoku') {
    const o = outcome.zenkokuOpt;
    const { error: zErr } = await createServiceClient()
      .from('conecf_zenkoku_options')
      .update({
        read_at: o.readAt,
        last_outcome: o.outcome.slice(0, 200),
        ...(o.done && o.lastAt ? { last_at: o.lastAt } : {}),
        ...(o.nextIndex !== null ? { next_item: o.nextIndex } : {}),
        ...(o.remaining !== null ? { remaining: o.remaining } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('salon_id', params.salonId).eq('option_key', o.key);
    if (zErr) console.error('[relay] 全国エステランキングのオプションの状態を書けなかった', params.salonId, o.key, zErr.message);
    else note = note + ' → 全国の' + o.key + 'の状態（' + o.outcome.slice(0, 40) + '）を記録した';
  }

  // ★★ 第1903便: バニラの店長ブログの結果を表に書く。★ 書けなくても流れは止めない（黙らない）
  if (outcome.kind === 'done' && outcome.vanillaBlog && params.provider === 'vanilla') {
    const o = outcome.vanillaBlog;
    const { error: vErr } = await createServiceClient()
      .from('conecf_vanilla_blog')
      .update({
        read_at: o.readAt,
        last_outcome: o.outcome.slice(0, 200),
        ...(o.done && o.lastAt ? { last_at: o.lastAt } : {}),
        ...(o.nextIndex !== null ? { next_item: o.nextIndex } : {}),
        // ★ 一覧で確かめられた記事だけを「次に消す相手」にする（確かめられなかったときは前のまま＝消さない）
        ...(o.blogId ? { last_blog_id: o.blogId } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('salon_id', params.salonId);
    if (vErr) console.error('[relay] バニラの店長ブログの状態を書けなかった', params.salonId, vErr.message);
    else note = note + ' → バニラの店長ブログの状態（' + o.outcome.slice(0, 40) + '）を記録した';
  }

  // ★★ 第2073便: はじめての風俗アルバイトの上位表示の結果を表に書く。★ 書けなくても流れは止めない（黙らない）
  //   ★ ログインで止まった（stop）ときも「ログインできませんでした」を残す（画面の「最後の結果」に出す）
  if (params.provider === 'job109' && context.job109Bump && (outcome.kind === 'done' ? !!outcome.job109Bump : outcome.kind === 'stop')) {
    const o = outcome.kind === 'done' ? outcome.job109Bump! : null;
    const { error: jErr } = await createServiceClient()
      .from('conecf_job109_bump')
      .update({
        last_outcome: (o ? o.outcome : 'login').slice(0, 200),
        ...(o ? { read_at: o.readAt } : {}),
        ...(o && o.done && o.lastAt ? { last_at: o.lastAt } : {}),
        ...(o && o.remaining !== null ? { last_remaining: o.remaining } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('salon_id', params.salonId);
    if (jErr) console.error('[relay] はじめての風俗アルバイトの上位表示の状態を書けなかった', params.salonId, jErr.message);
    else note = note + ' → はじめての風俗アルバイトの上位表示の状態（' + (o ? o.outcome : 'login').slice(0, 40) + '）を記録した';
  }

  // ★★★ 第421便: 写真を枠へ合わせ終えた記録（★ 変わった枠だけ送る・減った枠を消すのに使う）。
  //   ★ 書けなくても流れは止めない（★ 次は同じ枠をもう一度送るだけ＝壊れない側）。★ ただし黙らない
  const synced = 'photoSynced' in outcome ? outcome.photoSynced : undefined;
  if (synced && synced.length > 0) {
    const r = await savePhotoSynced(createServiceClient(), params.provider, params.slot, synced);
    note = note + ' → 写真の記録 ' + r.note;
  }

  // ★★★★★ 媒体からその人が居なくなった（第239便・2026-09-10）。★ **結びつきも外す。**
  //   ★ `rememberCastId` の裏返し。★ 書くほうだけ在って、消すほうが無かった。
  //   ★★ 残したままだと:
  //     ・同じ方をもう一度送ろうとして **409 で止まり続ける**（2026-09-10 に実際に詰まった）
  //     ・castId が別人に再利用されたら **別人に書き込む**（★ こちらのほうが怖い）
  //   ★★★ 外せなくても流れは止めない（★ 相手からはもう消えている）。★ ただし**黙らない**。
  if (outcome.kind === 'done' && outcome.mediaRemoved) {
    const g = outcome.mediaRemoved;
    const who = g.name ? g.name + 'さん' : 'castId ' + g.castId;
    const r = await forgetCastId(createServiceClient(), {
      provider: params.provider, slot: params.slot, castId: g.castId,
    });
    if (!r.ok) {
      audits.push({
        event: 'delete_girl', outcome: 'failed',
        summary: who + 'は媒体から居なくなりましたが、フクエス側の結びつきを外せませんでした（cast_id ' + g.castId + '）。★ このままだと同じ方を登録し直せません',
        detail: { castId: g.castId, name: g.name, reason: 'unlink_failed', note: r.error ?? null, flowId: context.flowId },
      });
      note = note + ' → ★ 結びつきを外せなかった: ' + (r.error ?? '理由不明');
    } else if (r.removed > 0) {
      note = note + ' → フクエスの結びつき（id ' + String(r.therapistId) + ' ⇔ cast_id ' + g.castId + '）を外した';
    } else {
      // ★ もともと結びついていなかった。★ 失敗ではないので記録は増やさない
      note = note + ' → 結びつきは元から無かった';
    }
  }

  // ★★★ エステ魂の流れが終わった（第110便）。店舗の画面「出勤を送る」に出す計画を残す。
  //   ★ 試し打ちなら「これから送る内容」、送ったあとなら「送らずに残った内容」。駅ちかの media_work_plans と同じ表。
  if (outcome.kind === 'done' && outcome.esutamaPlan) {
    const r = await saveEsutamaPlan(params, outcome.esutamaPlan, context);
    note = note + ' → ' + r.note;
    // ★ 第1245便: 変更ぶんを全員ぶん保存できた（変更0も含む）＝同期できた。★ 1人でも保存できていなければ記録しない（次の周がやり直す）
    const p = outcome.esutamaPlan;
    if (p.people > 0 && p.saved >= p.changed) workSynced = true;
  }
  // ★ 駅ちか: 書いて照合まで通った（write_work ok）＝同期できた
  //   ★ 第1270便: 照合が合わなかった回は write_work 'failed' になった（lib/relayFlow.ts の afterVerifyWork）＝ここには数えない
  if (audits.some((a) => a.event === 'write_work' && a.outcome === 'ok')) workSynced = true;
  if (workSynced && !next && context.intent === 'work_auto' && context.autoInputHash) {
    await markWorkSynced(createServiceClient(), { salonId: params.salonId, provider: params.provider, slot: params.slot, hash: context.autoInputHash });
  }

  // ★★ 第1246便: 自動の即セラで、本人の設定ページまで読んで【打たなかった】（すでにON など）＝その方を55分あける
  if (context.intent === 'sokusera_auto' && context.esutamaSokuseraTherapistId
      && audits.some((a) => a.event === 'read_sokusera' && a.outcome === 'ok' && a.detail?.['use'] === 'sokusera' && a.detail?.['willStart'] === false)) {
    await recordSokuseraChecks(
      createServiceClient(),
      { salonId: params.salonId, provider: params.provider, slot: params.slot },
      [{ therapistId: Number(context.esutamaSokuseraTherapistId), castId: context.esutamaSokuseraCastId ?? null, reason: 'page_no_start' }],
    );
  }

  // ★★★ 第1288便: 自動の即セラで、選んだ方の回が【途中で失敗した】。★ 何も残さないと、次の周も同じ方が先頭に選ばれて後ろが詰まる。
  //   ・送る前に失敗（代理ログインに入れない・ページが読めない・名前が違う）… 順番を後ろへ回す（あけない）
  //   ・送ったあと確かめられなかった（応答がエラー・読み返すと OFF・読めない）… 55分あける（★ 10分ごとに打ち直さない）
  //   ★ 判定は lib/esutamaSokuseraTargets.ts の sokuseraAttemptOutcome。相手サイトから返事が無いまま打ち切られた回（relay_gave_up など）はここを通らない。
  if (context.intent === 'sokusera_auto' && context.esutamaSokuseraTherapistId) {
    const how = sokuseraAttemptOutcome({ purpose: params.purpose, nextPurpose: next ? next.purpose : null, audits });
    if (how) {
      await recordSokuseraChecks(
        createServiceClient(),
        { salonId: params.salonId, provider: params.provider, slot: params.slot },
        [{
          therapistId: Number(context.esutamaSokuseraTherapistId), castId: context.esutamaSokuseraCastId ?? null,
          reason: how === 'retry' ? SOKUSERA_REASON_RETRY : SOKUSERA_REASON_UNCONFIRMED,
        }],
      );
    }
  }

  // ★★★ 流れが終わったら、送った印の【状態】を決める（第137便）。
  //   ★ 印は送る【前】に 'pending' で立ててある。★ ここで sent / failed / unknown に落とす。
  //   ★★ 落とし忘れると 'pending' のまま残り、**二度と送られない**（安全側だが取りこぼし）。
  //   ★ 判定が文脈に無い＝POST まで届かなかった＝何も送っていない → failed（あとで再挑戦）。
  if (!next && context.esutamaDiaryMarked === true) {
    const r = await settleDiaryMark(params, context, note);
    audits.push(...r.audits);
    note = note + ' → ' + r.note;
  }
  // ★ 第1941便: 写メNote の流れが終わった → 結果を conecf_esutama_notes に書く（送れた・判定できない回は「最後」を進める）
  if (!next && context.esutamaNote) {
    try {
      const posted = context.esutamaDiaryVerdict === 'sent' || context.esutamaDiaryVerdict === 'unknown';
      const outcomeText = context.esutamaDiaryVerdict === 'sent' ? 'sent' : context.esutamaDiaryVerdict === 'unknown' ? 'unknown' : 'failed: ' + note.slice(-120);
      await createServiceClient().from('conecf_esutama_notes')
        .update({ last_outcome: outcomeText, ...(posted ? { last_at: new Date().toISOString() } : {}) })
        .eq('salon_id', params.salonId);
    } catch (e) {
      console.error('[relay] 写メNote の結果を書けなかった', params.salonId, e instanceof Error ? e.message : 'unknown');
    }
  }

  // ★★★ 自動の周が「見ただけ」で終わったら、記録を残さない（第140便）。
  //   ★ 普段は黙らせないのが原則。★ ここだけ例外にする理由は shouldDropAutoAudits に書いた。
  //   ★★ 失敗が1つでも混ざっていれば【残る】。★ 静かに失敗させない。
  if (shouldDropAutoAudits(context.intent, !!next, audits)) audits.length = 0;

  // ★★★ 自動で回った周の【読み取りの行】をたたむ（第166便・第149便の物差しをここにも当てる）。
  //   ★ 自動は1日◯回まわる。★ 1回につき5〜7行あるので、そのまま出すと
  //     「連携の記録」が新着情報で埋まり、出勤や写メ日記の記録が押し流される。
  //   ★★★ **消すのではなく、たたむ。** ★ 行は残る（運営はSQLで追える）。
  //   ★★ 送った（push_article）・載った（verify_article）・画像（push_article_image）は**出す**。
  //     ★ 失敗（outcome !== 'ok'）も、物差しの側で必ず出る。
  if (context.intent === 'article_auto') {
    const quiet = new Set(['login', 'read_article_list', 'read_article', 'plan_article']);
    for (let i = 0; i < audits.length; i += 1) {
      const a = audits[i];
      if (a.outcome !== 'ok' || !quiet.has(a.event)) continue;
      audits[i] = { ...a, detail: { ...(a.detail ?? {}), ...AUDIT_SHOP_HIDDEN } };
    }
  }

  await writeAudits(params, audits, context);

  // ★★★ 新着情報を1本【実際に送った】ら、今日ぶんを数える（第159便）。
  //   ★★ 数えるのは push_article が ok になったときだけ。
  //     ★ 積んだ時点では数えない（★ 断られたら送っていない）。
  //     ★ 送れなかった（failed）ぶんも数えない。★ 駅ちかに何も届いていないので「出した」ではない。
  //   ★★★ 手で出したぶんも、自動で出したぶんも【同じ場所で数える】。
  //     ★ 「1日◯回まで。手で出したぶんも数えます」——説明が1つで済む形にする（articleRotation の約束）。
  if (audits.some((a) => a.event === 'push_article' && a.outcome === 'ok')) {
    await countArticlePost(params);
  }

  // ★ 接続テストの結果を、店舗が画面で見られる形にも残す（last_verified_at / last_error）
  // ★★ 計画の段は 'done' として扱う。**ログインと読み取りは実際に成功している**ので、
  //   認証情報は健全。計画が止まったことは last_error（＝認証の話）ではなく監査ログに残す。
  //   ここを 'stop' にすると「ログイン情報がおかしい」と読める文が店舗の画面に出てしまう。
  //   ★ 名簿の読み取りも 'done'。ログインと読み取りは実際に成功しているので認証情報は健全。
  //   ★ 写メ日記の段も 'done'（第94便）。★ 一覧が読めた＝ログインは実際に成功している。
  //     ★★ 日記1件が読めなかった周も認証情報は健全なので、ここを 'stop' にしない
  //       （店舗の画面に「ログイン情報がおかしい」と読める文を出さない）。
  //   ★ 写真の段（第107便）で止まった（枠が使用中・駅ちかが断った等）も、ログインは成功している。
  //     ★ 監査に理由は残す。★ last_error（認証の話）には書かない
  // ★★★ 新着情報の段で止まった（第155便）。★ ログインは成功している（編集ページが読めた）。
  //   ★ ここを 'stop' にすると、店舗の画面に「ログイン情報がおかしい」と読める文が出る。
  //   ★★ ログインの段そのもので落ちたときだけ 'stop'（★ login:failed が入っている）
  const articleStoppedButLoggedIn =
    outcome.kind === 'stop' &&
    (context.intent === 'article_dryrun' || context.intent === 'article_push' || context.intent === 'article_slots') &&
    outcome.audits.length > 0 &&
    outcome.audits.every((a) => !(a.event === 'login' && a.outcome === 'failed'));

  // ★★★★★★ 【第249便】登録のあと写真まで送る流れ（`girl_create` ＋ `withPhoto`）でも同じ扱いにする。
  //   ★ 写真の段まで来ている ＝ **登録が通っている** ＝ ログインは成功している。
  //   ★★ ここを足さないと、`slot1_not_blank` 等で止まったときに
  //     店舗の画面へ「ログイン情報がおかしい」と読める文が出る（★ 認証の話ではない）。
  // ★★★★★★ 【第267便】エステ魂も同じ（`cast_create` ＋ 写真）。★ `castPhotoCastId` が入っている ＝ 登録が通って写真の段に居る。
  //   ★ 運営の口 `cast_photo`（第243便）は**触っていない**（★ この便は登録の流れだけ。★ 揃えるなら別の便で）。
  const inPhotoStage = context.intent === 'photo_push'
    || (context.intent === 'girl_create' && typeof context.photoGirlId === 'string' && context.photoGirlId !== '')
    || (context.intent === 'cast_create' && typeof context.castPhotoCastId === 'string' && context.castPhotoCastId !== '');
  const photoStoppedButLoggedIn =
    outcome.kind === 'stop' &&
    inPhotoStage &&
    outcome.audits.length > 0 &&
    outcome.audits.every((a) => a.event !== 'login');
  // ★ エステ魂のログイン POST を組めなかった（認証情報が読めない等）は stop（認証の話なので店舗に見せる）
  const esutamaLoginFailed = (outcome.kind === 'esutama_login_needed' || outcome.kind === 'zenkoku_login_needed' || outcome.kind === 'suguru_login_needed') && !next;
  const settle: 'next' | 'done' | 'stop' = next
    ? 'next'
    : esutamaLoginFailed
      ? 'stop'
    : outcome.kind === 'plan_work' || outcome.kind === 'roster' || outcome.kind === 'maillist'
        // ★ 即ヒメ設定画面が読めた（第213便）＝ログインできている。認証の話ではない
        || outcome.kind === 'sokuhime'
        || outcome.kind === 'esulove_roster'
        // ★ エステ魂（第109便）: 名簿が読めた＝ログインは成功している。計画で止まっても認証の話ではない
        || outcome.kind === 'esutama_roster'
        // ★ 第1769便: 全国エステランキングの一覧が読めた＝ログインは成功している
        || outcome.kind === 'zenkoku_roster'
        // ★ 第2174便: 公式HP（すぐるくん）の一覧が読めた＝ログインは成功している
        || outcome.kind === 'suguru_roster'
        // ★ エステ魂の魂セラピスト一覧が読めた（第130便）。★ 同じ理由で認証の話ではない
        || outcome.kind === 'esutama_therapists'
        || outcome.kind === 'diary_list' || outcome.kind === 'diary_detail'
        // ★ ニュースの一覧が読めた（第158便）。★ 読めた＝ログインできている。認証の話ではない
        || outcome.kind === 'article_slots'
        || photoStoppedButLoggedIn
        || articleStoppedButLoggedIn
      ? 'done'
      : outcome.kind === 'esutama_login_needed' || outcome.kind === 'zenkoku_login_needed' || outcome.kind === 'suguru_login_needed'
        ? 'stop'   // ★ 上の esutamaLoginFailed で拾っている。型を閉じるためだけ
        : outcome.kind;
  await stampCredential(params, settle, audits);

  // ★★★ 第1279便: 削除の続き。流れが終わったところで、各サイトから消えたことを確かめ終わっていれば本人を消す。
  //   ★ 記録（writeAudits）を書き終えた【あと】でやること。2つのサイトの流れがほぼ同時に終わっても、
  //     あとから書いた側が、先に書いた側の記録を必ず見られる（どちらも消さないまま終わる、を作らない）。
  //   ★ このサイトで確かめられたか:
  //     ・駅ちか … 一覧を読み直して、その方がもう居ない（outcome.mediaRemoved）
  //     ・エステ魂 … 非表示を確かめた／もともと非表示／一覧に居ない（この流れの記録から・lib/girlDeleteFinish.ts）
  //   ★ 失敗しても流れは止めない（相手サイトの削除は済んでいる）。黙らない（記録に残す）。
  if (!next && context.deleteAfter) {
    try {
      const da = context.deleteAfter;
      const mine = da.waitFor.find((s) => s.provider === params.provider && Number(s.slot) === Number(params.slot));
      const removed = outcome.kind === 'done' && 'mediaRemoved' in outcome && outcome.mediaRemoved != null;
      const byAudit = mine !== undefined && audits.some((a) => isSiteGoneAudit(
        { provider: params.provider, slot: params.slot, event: a.event, outcome: a.outcome, detail: a.detail }, mine,
      ));
      const r = await finishGirlDelete(params, da, removed || byAudit);
      note = note + ' → ' + r;
    } catch (e) {
      console.error('[relay] 削除の続きで落ちた（本人は消していない）', params.jobId, e instanceof Error ? e.message : 'unknown');
      note = note + ' → ★ 削除の続きで落ちた（本人は消していない）';
    }
  }

  // ★★★ 第1284便: エステ魂の写メ日記の【投稿の段】に写真を載せる（★ 積む直前・この1回の送信の本文にだけ）。
  //   ★ 写真を用意できなくても、段はそのまま（文章だけ）積む。★ 写真のせいで日記を止めない。
  if (next && next.purpose === 'esutama_diary_post') {
    const p = await attachDiaryPhotosToStep(next);
    next = p.step;
    if (p.note) note = note + ' → ' + p.note;
  }

  if (!next) return { note };
  const r = await enqueueRelayJob({
    salonId: params.salonId,
    provider: params.provider,
    slot: params.slot,
    purpose: next.purpose,
    method: next.method,
    url: next.url,
    headers: next.headers,
    body: next.body,
    ...(next.multipart !== undefined ? { multipart: next.multipart } : {}),
    context: next.context,
  });

  if (!r.ok) {
    // ★★★ 第157便（2026-09-05）: ここは **console.error だけ** だった。
    //   ★ そのとき settle は 'next' なので stampCredential も何も書かない。
    //     → **監査ログ0行・last_error も無し**。★ 流れが【静かに消える】。
    //   ★★ 2026-09-05 05:40:29 に積んだ試し打ちが、まさにこの形で消えた。
    //     ★ 原因は枠の取り合い（busy）とみて間違いないが、
    //       ★★★ **記録が無いので断定できなかった。それがこの穴の害そのもの。**
    //   ★ 直すのは「起きたことが残らない」ほう。★ 枠の直列化そのものは正しい仕掛け。
    console.error('[relay] 次の段を積めなかった', params.jobId, next.purpose, r.detail);
    // ★★ 第2107便: 時刻指定の上位表示・集客アピールの流れなら、「済み」の印を戻して次の見回りでやり直す（静かに1回ぶん消えていた）
    //   ★ 戻すのは【まだ1回も押していない段】（ログイン・残り回数を読む段）で止まったときだけ（押したあとに戻すと二重に押す）
    // ★★ 第2188便（2026-12-23・オイルクエスト様 12/22 0:12 の回が抜けた）: 【最初の1回を押す段】が積めなかったときも戻す。
    //   残り回数を読んだ直後（0:14:52）、押す段を積む前に5分ごとの見回り（0:15:00）のほかの流れが枠を取り、押す段が busy で積めなかった。
    //   押す段は【積めていない＝相手サイトへは送っていない】ので、戻してやり直しても二重に押さない。
    //   ★ 戻すのは、いま終わった段が「残り回数を読む段」で、次が「最初に押す段」のときだけ（押したあとの読み直し・2行目以降は戻さない）。
    const firstPress = (params.purpose === 'esutama_appeal_read' && next.purpose === 'esutama_appeal_set')
      || (params.purpose === 'read_bump' && next.purpose === 'bump_set');
    const beforePress = (['login_page', 'login', 'read_bump', 'esutama_login', 'esutama_appeal_read'].includes(next.purpose) || firstPress)
      && Object.keys(context.esutamaAppealResults ?? {}).length === 0;
    const undone = context.intent === 'bump_auto' && context.waitUndo && beforePress
      ? await undoTimedBumpMarks(params, context.waitUndo, params.jobId)
      : { retried: false, tooLate: false };
    await writeAudits(
      params,
      [
        {
          event: 'flow_stalled',
          // ★ busy は異常ではない（順序を守る仕掛けが働いただけ）→ stopped
          // ★ それ以外は、こちらの都合で止まっている → failed
          outcome: r.reason === 'busy' ? 'stopped' : 'failed',
          detail: {
            purpose: next.purpose,
            reason: r.reason ?? 'enqueue_failed',
            flowId: context.flowId,
            ...(undone.retried ? { retry: true } : {}),
            ...(undone.tooLate ? { tooLate: true } : {}),
            // ★★ busy は周が重なれば普通に起き、次の周でやり直せる。
            //   ★ そのまま出すと第149便で直した「店舗様の画面が内部の記録で埋まる」を再発させる。
            //   → ★★★ **行は残す。店舗様の画面からはたたむ。**（yardstick は mediaAudit に1本）
            //   ★ busy 以外（積めなかった）は failed なので、この印があっても必ず出る。
            ...(r.reason === 'busy' ? AUDIT_SHOP_HIDDEN : {}),
          },
        },
      ],
      context,
    );
    return { note: '次の段（' + next.purpose + '）を積めなかった: ' + r.detail };
  }
  return { note: outcome.note + ' → 次に ' + next.purpose + ' を積んだ' };
}

/**
 * ★★★ 今日「出そうとした」回数を1つ進める（第166便）。
 *
 * ★★★ `countArticlePost`（実際に送れた本数）とは【別物】。★ 混ぜないこと。
 *   last_count     … 送れた本数   → ★ 画面の「今日はここまで◯本出しました」
 *   last_try_count … 試した回数   → ★ 自動の「次は何本目か」の判定
 *
 * ★★ なぜ分けるか: 1つにすると、**送れなかった日に自動が延々と撃ち続ける**。
 *   ★ 5分ごとの周が「まだ今日ぶんを出していない」と判断し続けるため。★ 相手に迷惑をかける。
 *
 * ★ 手で押したぶんもここで数える（★ カッキーさんの決定「手で出したぶんも数える」）。
 */
export async function countArticleTry(params: { salonId: number; provider: string; slot: number }): Promise<void> {
  const day = dayKeyJST(new Date());
  if (day === null) return;   // ★ 区切りが出せないときは数えない

  const supabase = createServiceClient();
  const { data: cur, error: readErr } = await supabase
    .from('salon_article_settings')
    .select('last_try_day, last_try_count')
    .eq('salon_id', params.salonId).eq('provider', params.provider).eq('slot', params.slot)
    .maybeSingle();
  // ★★ 読めなかったときは数えない。★ 0として上書きすると、今日の試行が消える
  if (readErr) {
    console.error('[article] 今日の試行回数を読めなかった', readErr.message);
    return;
  }

  const same = cur !== null && String(cur.last_try_day ?? '') === day;
  const next = same ? Math.max(0, Number(cur?.last_try_count ?? 0)) + 1 : 1;

  const { error } = await supabase.from('salon_article_settings').upsert(
    {
      salon_id: params.salonId, provider: params.provider, slot: params.slot,
      last_try_day: day, last_try_count: next, updated_at: new Date().toISOString(),
    },
    { onConflict: 'salon_id,provider,slot' },
  );
  if (error) console.error('[article] 今日の試行回数を進められなかった', error.message);
}

/**
 * ★★★ 今日ぶんの本数を1つ進める（第159便）。
 *
 * ★ 区切りは【営業日（朝6時）】。★ 暦の0時ではない（announceAuto の dayKeyJST と同じ物差し）。
 *   ★★ 区切りが変わっていれば 1 から数え直す。★ 昨日の数を持ち越さない。
 * ★ 行が無ければ作る。★ そのとき posts_per_day / auto_enabled は既定のまま（★ 勝手に回し始めない）。
 */
async function countArticlePost(params: { salonId: number; provider: string; slot: number }): Promise<void> {
  const day = dayKeyJST(new Date());
  // ★ 区切りが出せないときは数えない。★ 適当な日付で数えると「今日◯本」が狂う
  if (day === null) return;

  const supabase = createServiceClient();
  const { data: cur, error: readErr } = await supabase
    .from('salon_article_settings')
    .select('last_day, last_count')
    .eq('salon_id', params.salonId).eq('provider', params.provider).eq('slot', params.slot)
    .maybeSingle();
  // ★★ 読めなかったときは数えない。★ 0として上書きすると、今日出したぶんが消える
  if (readErr) {
    console.error('[article] 今日ぶんの本数を読めなかった', readErr.message);
    return;
  }

  const same = cur !== null && String(cur.last_day ?? '') === day;
  const next = same ? Math.max(0, Number(cur?.last_count ?? 0)) + 1 : 1;

  const { error } = await supabase.from('salon_article_settings').upsert(
    {
      salon_id: params.salonId, provider: params.provider, slot: params.slot,
      last_day: day, last_count: next, updated_at: new Date().toISOString(),
    },
    { onConflict: 'salon_id,provider,slot' },
  );
  // ★ 数えられなくても本筋は止めない。★ ただし黙らない
  if (error) console.error('[article] 今日ぶんの本数を進められなかった', error.message);
}

/**
 * ★★★ ニュースの枠の状態を写す（第158便・2026-09-05）。
 *
 * ★ この関数がすること: **読んだ事実を1件だけ上書きで置く**。★ 駅ちかへは何も書かない。
 *
 * ★★★ なぜ写すのか
 *   2026-09-05 の実弾で、送れて・管理画面に載って・**公開ページには出なかった**。
 *   ★ 枠そのものが非表示だったから。★ それは一覧にしか書いていない。
 *   → ★ 店舗様が登録する【前】に「この枠は非表示です」と言うために、読んだ結果を手元に置く。
 *
 * ★★ 箱を混ぜないこと（media_roster_snapshots と同じ・第50便）:
 *   media_article_slots     … 相手がいまどうなっているかの写し  ← ここ
 *   salon_article_templates … これから出す文章
 *   salon_media_audit       … 何が起きたかの記録
 */
async function saveArticleSlots(
  params: { salonId: number; provider: string; slot: number },
  got: {
    rows?: ReadonlyArray<{ slot: number; label: string; hasArticle: boolean; visible: boolean | null; title: string; updatedAt: string }>;
    /** ★ 編集ページの段でだけ入る（第160便）。★ undefined は【この段では読んでいない】 */
    girls?: ReadonlyArray<{ id: string; name: string }>;
  },
  ctx: RelayFlowContext,
): Promise<{ audits: FlowAudit[]; note: string }> {
  const rows = got.rows;
  const girls = got.girls;

  // ★★★ 選べる人だけを読んだ段（第160便）。★ 枠の写しは【触らない】。
  //   ★ ここで rows を空配列で上書きすると、直前に読んだ5枠が消える。
  if (girls !== undefined && (rows === undefined || rows.length === 0)) {
    const supabase = createServiceClient();
    const { error } = await supabase
      .from('media_article_slots')
      .update({ girls, read_at: new Date().toISOString() })
      .eq('salon_id', params.salonId).eq('provider', params.provider).eq('slot', params.slot);
    if (error) {
      return {
        audits: [{ event: 'read_article', outcome: 'failed', summary: '', detail: { reason: 'snapshot_failed', flowId: ctx.flowId } }],
        note: '★ 選べる人を写せなかった: ' + error.message.slice(0, 200),
      };
    }
    return { audits: [], note: '選べる人を写した（' + girls.length + '人）' };
  }

  // ★ 0件はここへ来ない（純粋関数側で parse_failed として止めている）。★ それでも黙って書かない
  if (!Array.isArray(rows) || rows.length === 0) {
    return { audits: [], note: '★ 読めた枠が0件だったので写しは残さない' };
  }

  const supabase = createServiceClient();
  const { error } = await supabase.from('media_article_slots').upsert(
    {
      salon_id: params.salonId,
      provider: params.provider,
      slot: params.slot,
      flow_id: ctx.flowId,
      read_at: new Date().toISOString(),
      total: rows.length,
      // ★ true だけを数える。★ null（分からない）を「出ている」側に入れない
      shown: rows.filter((r) => r.visible === true).length,
      empty: rows.filter((r) => !r.hasArticle).length,
      rows,
      // ★★ 選べる人は【この段では読んでいない】ので触らない。★ 前に読んだものを消さない
      ...(girls === undefined ? {} : { girls }),
    },
    { onConflict: 'salon_id,provider,slot' },
  );

  // ★ 写せなくても本筋は止めない。★ ただし黙らない（★ 画面が古いままになる）
  if (error) {
    return {
      audits: [{ event: 'read_article_list', outcome: 'failed', summary: '', detail: { reason: 'snapshot_failed', flowId: ctx.flowId } }],
      note: '★ 枠の状態を写せなかった: ' + error.message.slice(0, 200),
    };
  }
  return { audits: [], note: '枠の状態を写した（' + rows.length + '枠）' };
}

/**
 * ★★ 投稿用メールアドレスを取り込む（第53便・設計メモ 追記26）。
 *
 * ★★★ この関数の出口に駅ちかへの通信は無い。★ 読んだものをフクエス側に写すだけ。
 *
 * ★★★ アドレスは秘密値。★ 監査ログにも note にも【値を出さない】。件数とドメインだけ。
 *
 * ★★ 2段（第43便の作法）:
 *   mail_dryrun … 何件入れるつもりかを数えるだけ。★ 1行も書かない
 *   mail_apply  … 実際に therapist_diary_forward を更新する
 *
 * ★★ 上書きの方針は【常に上書き】（カッキーさんの決定・2026-08-29）。
 *   アドレスの正本は駅ちか側。空き枠だけ埋める形だと、駅ちかで再発行されたとき
 *   古いまま送り続ける＝【静かに失敗する形】を自分で作ることになる。
 *
 * ★ ガラケー欄（@s.…）は【保存しない】。フクエスは Resend で送るので使わない。
 *   ★ 使わない秘密値を保管する場所を増やさない（第38便の作法）。
 *   ★ ただしパーサは読む（74=37×2 の突き合わせに要るため）。
 */
async function saveMailList(
  params: { salonId: number; provider: string; slot: number },
  page: EkichikaMailListPage,
  ctx: RelayFlowContext,
): Promise<{ audits: FlowAudit[]; note: string }> {
  const apply = ctx.intent === 'mail_apply';
  const supabase = createServiceClient();

  // 1. その店の在籍と castId（★ 名前ではなく castId で結びつける）
  const { data: therapists, error: thErr } = await supabase
    .from('therapists')
    .select('id, import_cast_id')
    .eq('salon_id', params.salonId);
  if (thErr) {
    return { audits: [], note: '★ 読めたが在籍を引けなかった: ' + thErr.message.slice(0, 120) };
  }
  const { maps, error: castErr } = await loadCastIds(supabase, {
    therapists: (therapists ?? []) as Array<{ id: number; import_cast_id?: string | null }>,
    provider: params.provider,
    slot: params.slot,
  });
  if (castErr) return { audits: [], note: '★ 読めたが媒体側の番号を引けなかった: ' + castErr };

  // 2. いま入っている転送先（★ 値の比較に要る。★ 値はここから外へ出さない）
  const ids = (therapists ?? []).map((t) => Number(t.id));
  const { data: current } = ids.length
    ? await supabase
        .from('therapist_diary_forward')
        .select('therapist_id, address')
        .eq('provider', params.provider)
        .eq('slot', params.slot)
        .in('therapist_id', ids)
    : { data: [] as Array<{ therapist_id: number; address: string }> };
  const now = new Map<number, string>();
  for (const r of current ?? []) now.set(Number(r.therapist_id), String(r.address));

  // 3. 数える
  let matched = 0, unmatched = 0, willCreate = 0, willUpdate = 0, unchanged = 0;
  const rows: Array<{ therapist_id: number; provider: string; slot: number; address: string }> = [];
  for (const r of page.rows) {
    const tid = maps.byCastId.get(r.castId);
    if (tid === undefined) { unmatched++; continue; }
    matched++;
    const before = now.get(tid);
    if (before === undefined) willCreate++;
    else if (before !== r.address) willUpdate++;
    else { unchanged++; continue; }        // ★ 同じ値は書かない（updated_at を無駄に動かさない）
    rows.push({ therapist_id: tid, provider: params.provider, slot: params.slot, address: r.address });
  }

  const counts = {
    found: page.rows.length,
    matched,
    unmatched,
    created: willCreate,
    updated: willUpdate,
    unchanged,
  };

  if (!apply) {
    // ★ 試し打ち。1行も書かない
    return {
      audits: [{ event: 'read_maillist', outcome: 'ok', detail: { ...counts, applied: false, flowId: ctx.flowId } }],
      note:
        '試し打ち: ' + matched + '名を結びつけ、新規 ' + willCreate + '名・更新 ' + willUpdate +
        '名・変更なし ' + unchanged + '名。★ まだ登録していません',
    };
  }

  if (rows.length > 0) {
    const { error } = await supabase
      .from('therapist_diary_forward')
      .upsert(rows, { onConflict: 'therapist_id,provider,slot' });
    if (error) {
      console.error('[relay] 投稿用アドレスを登録できなかった', params.salonId, error.message);
      return {
        audits: [{ event: 'read_maillist', outcome: 'failed', detail: { ...counts, applied: true, flowId: ctx.flowId } }],
        note: '★ 読めたが登録できなかった: ' + error.message.slice(0, 120),
      };
    }
  }

  return {
    audits: [{ event: 'read_maillist', outcome: 'ok', detail: { ...counts, applied: true, flowId: ctx.flowId } }],
    note:
      '登録しました: 新規 ' + willCreate + '名・更新 ' + willUpdate + '名・変更なし ' + unchanged +
      '名' + (unmatched > 0 ? '（★ 結びつかなかった ' + unmatched + '名）' : ''),
  };
}

/**
 * ★★ 媒体側の名簿の写しを残す（第50便）。
 *
 * ★★★ この関数の出口に駅ちかへの通信は無い。**読んだものを置くだけ。**
 * ★ 店舗×媒体×枠につき最新1件を上書き（media_work_plans と同じ考え方）。
 *   名前が並ぶ表を貯めない。履歴が要るのは「何をしたか」＝監査ログのほう。
 * ★ 0人は保存しない。★ そもそも girlsPageUsable が 0人を通さないので、ここへは来ない。
 *   来たときに黙って空を書くと、画面が「駅ちかに誰もいない」と読める形になる。
 */
// ══════════════════════════════════════════════════════════════════
// ★ エステ魂（第109便）
// ══════════════════════════════════════════════════════════════════

/**
 * ★★★ エステ魂のログイン POST を組む。**ここだけが認証情報を復号する（startRelayFlow 以外で唯一）。**
 *   ★ 純粋関数側（esutamaFlow）には csrf と Cookie しか無い。パスワードは文脈に入れない。
 */
async function buildEsutamaLoginStep(
  params: { salonId: number; provider: string; slot: number },
  csrf: string,
  ctx: RelayFlowContext,
): Promise<{ next: FlowNextRequest } | { stop: { audits: FlowAudit[]; note: string } }> {
  const supabase = createServiceClient();
  const { data: cred, error } = await supabase
    .from('salon_media_credentials')
    .select('login_id, password_enc, is_enabled')
    .eq('salon_id', params.salonId)
    .eq('provider', params.provider)
    .eq('slot', params.slot)
    .maybeSingle();
  if (error || !cred) {
    return { stop: { audits: [{ event: 'login', outcome: 'failed', summary: 'エステ魂のログイン情報を読めませんでした', detail: { reason: 'credential_read_failed', flowId: ctx.flowId } }], note: 'ログイン情報を読めなかった: ' + (error?.message ?? '行が無い') } };
  }
  if (cred.is_enabled !== true) {
    return { stop: { audits: [{ event: 'login', outcome: 'stopped', summary: 'この連携は停止中のため、ログインしませんでした', detail: { reason: 'disabled', flowId: ctx.flowId } }], note: '停止中' } };
  }
  const password = decryptSecret(cred.password_enc as string, { salonId: params.salonId, provider: params.provider, slot: params.slot });
  const r = buildEsutamaLoginRequest({ loginId: String(cred.login_id ?? ''), password }, csrf, ctx.cookie);
  return {
    next: {
      purpose: 'esutama_login', method: r.method, url: r.url, headers: r.headers, body: r.body ?? '',
      // ★ csrf は POST を組んだら文脈から消す（持ち回らない）
      context: { ...ctx, esutamaCsrf: undefined },
    },
  };
}

/** ★ 第2174便: 公式HP（すぐるくん）のログイン POST を組む（★ パスワードを復号するのはここだけ） */
async function buildSuguruLoginStep(
  params: { salonId: number; provider: string; slot: number },
  form: SuguruLoginForm,
  ctx: RelayFlowContext,
): Promise<{ next: FlowNextRequest } | { stop: { audits: FlowAudit[]; note: string } }> {
  const supabase = createServiceClient();
  const { data: cred, error } = await supabase
    .from('salon_media_credentials')
    .select('shop_id, login_id, password_enc, is_enabled')
    .eq('salon_id', params.salonId)
    .eq('provider', params.provider)
    .eq('slot', params.slot)
    .maybeSingle();
  if (error || !cred) {
    return { stop: { audits: [{ event: 'login', outcome: 'failed', summary: SUGURU_NAME + 'のログイン情報を読めませんでした', detail: { reason: 'credential_read_failed', flowId: ctx.flowId } }], note: 'ログイン情報を読めなかった' } };
  }
  if (cred.is_enabled !== true) {
    return { stop: { audits: [{ event: 'login', outcome: 'stopped', summary: 'この連携は停止中のため、ログインしませんでした', detail: { reason: 'disabled', flowId: ctx.flowId } }], note: '停止中' } };
  }
  // ★ 途中でアドレスが書き換わっていたら投げない（始めたときのドメインと同じ・表にあるドメインだけ）
  const host = normalizeSuguruHost(String(cred.shop_id ?? ''));
  if (!host || !isSuguruHost(host) || host !== ctx.suguruHost) {
    return { stop: { audits: [{ event: 'login', outcome: 'failed', summary: SUGURU_NAME + 'の公式HPのアドレスが変わったため、ログインしませんでした。もう一度お試しください', detail: { reason: 'host_changed', flowId: ctx.flowId } }], note: 'ドメインが始めたときと違う' } };
  }
  const password = decryptSecret(cred.password_enc as string, { salonId: params.salonId, provider: params.provider, slot: params.slot });
  const r = buildSuguruLoginRequest(host, { loginId: String(cred.login_id ?? ''), password }, form, ctx.cookie);
  return { next: { purpose: 'suguru_login', method: r.method, url: r.url, headers: r.headers, body: r.body, context: ctx } };
}

/**
 * ★★★ 第2176便: 公式HP（すぐるくん）の一覧とコネックエフ（フクエス）の出勤を突き合わせ、7日分の「あるべき姿」を文脈に入れて出勤の GET を積む。★ 読むだけ。
 *   ・結びつき（therapist_media_ids）があればそれを使う。★ 無ければ名前がぴったり1人だけ同じ方を結ぶ（書き残す。全国エステランキングと同じ決まり）
 *   ・比べるのは、結びついている方だけ。★ 公式HPにだけ居る方は見ない
 *   ・非公開の方・その日に出勤の無い方は「出勤なし」があるべき姿（フクエスが正本）
 *   ・送り先サイトで「送らない」の方は外す
 */
async function planSuguru(
  params: { salonId: number; provider: string; slot: number },
  rosterRows: SuguruCast[],
  ctx: RelayFlowContext,
): Promise<{ audits: FlowAudit[]; note: string; next?: FlowNextRequest }> {
  const flowId = ctx.flowId;
  const supabase = createServiceClient();
  const todayISO = esutamaTodayISO(ctx, Date.now());
  const windowDates = esutamaWindowDates(todayISO, 7);
  const fail = (reason: string, msg: string): { audits: FlowAudit[]; note: string } => ({
    audits: [{ event: 'plan_work', outcome: 'failed', summary: SUGURU_NAME + 'の出勤と比べる内容を組み立てられませんでした（' + msg + '）', detail: { reason, flowId } }],
    note: msg,
  });

  const { data: therapists, error: thErr } = await supabase
    .from('therapists')
    .select('id, name, import_cast_id, is_active')
    .eq('salon_id', params.salonId);
  if (thErr) return fail('therapists_read_failed', 'フクエスのセラピストを読めませんでした');
  const conecfOff = await loadConecfOff(supabase, params.salonId, params.provider, params.slot);
  if (conecfOff.error) return fail('conecf_targets_read_failed', '送り先サイトの設定を読めませんでした');
  const rows = ((therapists ?? []) as Array<{ id: number; name: string | null; import_cast_id?: string | null; is_active?: boolean | null }>)
    .filter((t) => !conecfOff.off.has(Number(t.id)) && String(t.name ?? '').trim() !== '');
  const { maps, error: castErr } = await loadCastIds(supabase, { therapists: rows, provider: params.provider, slot: params.slot });
  if (castErr) return fail('cast_ids_read_failed', '媒体の番号を読めませんでした');

  const rosterIds = new Set(rosterRows.map((r) => r.castId));
  const linked = new Set<string>();
  const idOf = new Map<number, string>();
  for (const [tid, cid] of maps.castIdOf) {
    if (cid && rosterIds.has(cid)) { idOf.set(tid, cid); linked.add(cid); }
  }
  const byName = new Map<string, SuguruCast[]>();
  for (const r of rosterRows) {
    const k = normalizeMediaName(r.name);
    byName.set(k, [...(byName.get(k) ?? []), r]);
  }
  const fukuesByName = new Map<string, number>();
  for (const t of rows) {
    const k = normalizeMediaName(String(t.name));
    fukuesByName.set(k, (fukuesByName.get(k) ?? 0) + 1);
  }
  const blocked: string[] = [];
  let newlyLinked = 0;
  for (const t of rows) {
    if (idOf.has(t.id)) continue;
    const k = normalizeMediaName(String(t.name));
    const hits = (byName.get(k) ?? []).filter((r) => !linked.has(r.castId));
    if (hits.length === 1 && fukuesByName.get(k) === 1) {
      const r = await rememberCastId(supabase, { therapistId: t.id, provider: params.provider, slot: params.slot, castId: hits[0].castId });
      if (r.ok) { idOf.set(t.id, hits[0].castId); linked.add(hits[0].castId); newlyLinked += 1; continue; }
    }
    // ★ 公開中の方だけ「結べなかった」と記録する（非公開の方は比べるものが無い）
    if (t.is_active === true) blocked.push(String(t.name) + 'さん（公式HPに同じ名前の方が' + (hits.length === 0 ? '居ません' : '複数います') + '）');
  }

  const ids = [...idOf.keys()];
  const { data: sched, error: schErr } = ids.length
    ? await readAllRows((lo, hi) => supabase
        .from('therapist_schedules')
        .select('therapist_id, schedule_date, is_active, start_time, end_time')
        .in('therapist_id', ids)
        .gte('schedule_date', windowDates[0])
        .lte('schedule_date', windowDates[windowDates.length - 1])
        .order('therapist_id').order('schedule_date').range(lo, hi))
    : { data: [] as unknown[], error: null };
  if (schErr) return fail('schedules_read_failed', 'フクエスの出勤を読めませんでした');
  const shiftOf = new Map<string, { active: boolean; start: string | null; end: string | null }>();
  for (const r of (sched ?? []) as Array<Record<string, unknown>>) {
    shiftOf.set(Number(r['therapist_id']) + '|' + String(r['schedule_date']), {
      active: r['is_active'] === true,
      start: typeof r['start_time'] === 'string' ? r['start_time'].slice(0, 5) : null,
      end: typeof r['end_time'] === 'string' ? r['end_time'].slice(0, 5) : null,
    });
  }
  const activeOf = new Map(rows.map((t) => [t.id, t.is_active === true] as const));
  const want: Record<string, Record<string, string>> = {};
  const names: Record<string, string> = {};
  const notes: string[] = [];
  let anyShift = false;
  for (const d of windowDates) want[d] = {};
  for (const [tid, cid] of idOf) {
    const name = String(rows.find((t) => t.id === tid)?.name ?? tid);
    names[cid] = name;
    for (const d of windowDates) {
      const sh = shiftOf.get(tid + '|' + d);
      if (!activeOf.get(tid) || !sh || !sh.active || !sh.start || !sh.end) { want[d][cid] = SUGURU_OFF; continue; }
      const conv = toSuguruRange(sh.start, sh.end);
      // ★ 合わせられない時刻の日は比べない（理由を残す）
      if (!conv.ok) { notes.push(name + ' ' + d + '（' + conv.reason + '）'); continue; }
      want[d][cid] = conv.label;
      anyShift = true;
    }
  }

  const willWrite = SUGURU_WRITE_ENABLED && (ctx.intent === 'work_push' || ctx.intent === 'work_auto');
  const planAudit: FlowAudit = {
    event: 'plan_work', outcome: 'ok',
    summary: SUGURU_NAME + 'の出勤を読みに行きます（' + idOf.size + '名・' + windowDates.length + '日分' + (newlyLinked > 0 ? '・名前で結んだ方 ' + newlyLinked + '名' : '') + '）' + (willWrite ? '。違うところがあれば送ります' : '。読むだけで、何も送りません'),
    detail: { ...AUDIT_SHOP_HIDDEN, people: idOf.size, linkedNow: newlyLinked, blocked: blocked.length, roster: rosterRows.length, flowId },
  };
  if (idOf.size === 0) {
    return { audits: [{ ...planAudit, outcome: 'stopped', summary: SUGURU_NAME + 'に、フクエスと同じ名前のセラピストが見つかりませんでした' }], note: '結びつく方が0名' };
  }
  const nextCtx: RelayFlowContext = {
    ...ctx,
    suguruWindow: windowDates, suguruWant: want, suguruNames: names, suguruPeople: idOf.size, suguruBlocked: blocked, suguruNotes: notes,
    // ★ 第2178便: フクエス側の出勤が全員空なら、自動の周では「消すだけ」を送らない（全国エステランキングと同じ守り）
    suguruHoldClears: !anyShift,
  };
  const first = suguruScheduleRequest(nextCtx);
  if (!first) return { audits: [planAudit], note: '出勤を読みに行けない（ドメインか Cookie が無い）' };
  return { audits: [planAudit], note: idOf.size + '名・' + windowDates.length + '日分', next: { ...first, context: nextCtx } };
}

/** ★ 第1769便: 全国エステランキングのログイン POST を組む（★ パスワードを復号するのはここだけ） */
async function buildZenkokuLoginStep(
  params: { salonId: number; provider: string; slot: number },
  form: ZenkokuLoginForm,
  ctx: RelayFlowContext,
): Promise<{ next: FlowNextRequest } | { stop: { audits: FlowAudit[]; note: string } }> {
  const supabase = createServiceClient();
  const { data: cred, error } = await supabase
    .from('salon_media_credentials')
    .select('login_id, password_enc, is_enabled')
    .eq('salon_id', params.salonId)
    .eq('provider', params.provider)
    .eq('slot', params.slot)
    .maybeSingle();
  if (error || !cred) {
    return { stop: { audits: [{ event: 'login', outcome: 'failed', summary: '全国エステランキングのログイン情報を読めませんでした', detail: { reason: 'credential_read_failed', flowId: ctx.flowId } }], note: 'ログイン情報を読めなかった: ' + (error?.message ?? '行が無い') } };
  }
  if (cred.is_enabled !== true) {
    return { stop: { audits: [{ event: 'login', outcome: 'stopped', summary: 'この連携は停止中のため、ログインしませんでした', detail: { reason: 'disabled', flowId: ctx.flowId } }], note: '停止中' } };
  }
  const password = decryptSecret(cred.password_enc as string, { salonId: params.salonId, provider: params.provider, slot: params.slot });
  const r = buildZenkokuLoginRequest({ loginId: String(cred.login_id ?? ''), password }, form, ctx.cookie);
  return { next: { purpose: 'zenkoku_login', method: r.method, url: r.url, headers: r.headers, body: r.body, context: ctx } };
}

/**
 * ★★★ 第1769便: 全国エステランキングの一覧とフクエスの出勤を突き合わせ、7日分の「あるべき姿」を文脈に入れて1日目の GET を積む。
 *   ・結びつき（therapist_media_ids）があればそれを使う。★ 無ければ名前がぴったり1人だけ同じ方を結ぶ（書き残す）
 *   ・計画に入るのは、結びついている方だけ。★ 向こうにだけ居る方の出勤は触らない
 *   ・非公開の方・その日に出勤の無い方は「出勤なし」にする（フクエスが正本）
 *   ・送り先サイトで「送らない」の方は外す（触らない）
 */
async function planZenkoku(
  params: { salonId: number; provider: string; slot: number },
  rosterRows: ZenkokuGirl[],
  ctx: RelayFlowContext,
): Promise<{ audits: FlowAudit[]; note: string; next?: FlowNextRequest }> {
  const flowId = ctx.flowId;
  const supabase = createServiceClient();
  const todayISO = esutamaTodayISO(ctx, Date.now());
  const windowDates = esutamaWindowDates(todayISO, ZENKOKU_WINDOW_DAYS);
  const fail = (reason: string, msg: string): { audits: FlowAudit[]; note: string } => ({
    audits: [{ event: 'plan_work', outcome: 'failed', summary: '全国エステランキングへ送る内容を組み立てられませんでした（' + msg + '）', detail: { reason, flowId } }],
    note: msg,
  });

  const { data: therapists, error: thErr } = await supabase
    .from('therapists')
    .select('id, name, import_cast_id, is_active')
    .eq('salon_id', params.salonId);
  if (thErr) return fail('therapists_read_failed', 'フクエスのセラピストを読めませんでした');
  const conecfOff = await loadConecfOff(supabase, params.salonId, params.provider, params.slot);
  if (conecfOff.error) return fail('conecf_targets_read_failed', '送り先サイトの設定を読めませんでした');
  const rows = ((therapists ?? []) as Array<{ id: number; name: string | null; import_cast_id?: string | null; is_active?: boolean | null }>)
    .filter((t) => !conecfOff.off.has(Number(t.id)) && String(t.name ?? '').trim() !== '');
  const { maps, error: castErr } = await loadCastIds(supabase, { therapists: rows, provider: params.provider, slot: params.slot });
  if (castErr) return fail('cast_ids_read_failed', '媒体の番号を読めませんでした');

  const rosterGids = new Set(rosterRows.map((r) => r.gid));
  const linkedGids = new Set<string>();
  const gidOf = new Map<number, string>();
  for (const [tid, cid] of maps.castIdOf) {
    if (cid && rosterGids.has(cid)) { gidOf.set(tid, cid); linkedGids.add(cid); }
  }
  // ★ 名前で結ぶ（向こうに同じ名前がぴったり1人・まだ誰とも結んでいない番号だけ）
  const byName = new Map<string, ZenkokuGirl[]>();
  for (const r of rosterRows) {
    const k = normalizeMediaName(r.name);
    byName.set(k, [...(byName.get(k) ?? []), r]);
  }
  const fukuesByName = new Map<string, number>();
  for (const t of rows) {
    const k = normalizeMediaName(String(t.name));
    fukuesByName.set(k, (fukuesByName.get(k) ?? 0) + 1);
  }
  const blocked: string[] = [];
  let newlyLinked = 0;
  for (const t of rows) {
    if (gidOf.has(t.id)) continue;
    const k = normalizeMediaName(String(t.name));
    const hits = (byName.get(k) ?? []).filter((r) => !linkedGids.has(r.gid));
    if (hits.length === 1 && fukuesByName.get(k) === 1) {
      const r = await rememberCastId(supabase, { therapistId: t.id, provider: params.provider, slot: params.slot, castId: hits[0].gid });
      if (r.ok) { gidOf.set(t.id, hits[0].gid); linkedGids.add(hits[0].gid); newlyLinked += 1; continue; }
    }
    // ★ 公開中の方だけ「結べなかった」と記録する（非公開の方は送るものが無い）
    if (t.is_active === true) blocked.push(String(t.name) + 'さん（全国エステランキングに同じ名前の方が' + (hits.length === 0 ? '居ません' : '複数います') + '）');
  }

  const ids = [...gidOf.keys()];
  const { data: sched, error: schErr } = ids.length
    ? await readAllRows((lo, hi) => supabase
        .from('therapist_schedules')
        .select('therapist_id, schedule_date, is_active, start_time, end_time')
        .in('therapist_id', ids)
        .gte('schedule_date', windowDates[0])
        .lte('schedule_date', windowDates[windowDates.length - 1])
        .order('therapist_id').order('schedule_date').range(lo, hi))
    : { data: [] as unknown[], error: null };
  if (schErr) return fail('schedules_read_failed', 'フクエスの出勤を読めませんでした');
  const shiftOf = new Map<string, { active: boolean; start: string | null; end: string | null }>();
  for (const r of (sched ?? []) as Array<Record<string, unknown>>) {
    shiftOf.set(Number(r['therapist_id']) + '|' + String(r['schedule_date']), {
      active: r['is_active'] === true,
      start: typeof r['start_time'] === 'string' ? r['start_time'].slice(0, 5) : null,
      end: typeof r['end_time'] === 'string' ? r['end_time'].slice(0, 5) : null,
    });
  }
  const activeOf = new Map(rows.map((t) => [t.id, t.is_active === true] as const));
  const want: Record<string, Record<string, string>> = {};
  const notes: string[] = [];
  let anyShift = false;
  for (const d of windowDates) want[d] = {};
  for (const [tid, gid] of gidOf) {
    const name = rows.find((t) => t.id === tid)?.name ?? String(tid);
    for (const d of windowDates) {
      const sh = shiftOf.get(tid + '|' + d);
      if (!activeOf.get(tid) || !sh || !sh.active || !sh.start || !sh.end) { want[d][gid] = '─'; continue; }
      const conv = toZenkokuRange(sh.start, sh.end);
      if (!conv.ok) {
        // ★ 送れない時刻の日は触らない（消しもしない）。理由を残す
        notes.push(name + ' ' + d + '（' + conv.reason + '）');
        continue;
      }
      if (conv.note) notes.push(name + ' ' + d + '（' + conv.note + '）');
      want[d][gid] = conv.label;
      anyShift = true;
    }
  }

  const planAudit: FlowAudit = {
    event: 'plan_work', outcome: 'ok',
    summary: '全国エステランキングの出勤を読みに行きます（' + gidOf.size + '名・' + windowDates.length + '日分' + (newlyLinked > 0 ? '・名前で結んだ方 ' + newlyLinked + '名' : '') + '）' + (ZENKOKU_WRITE_ENABLED && (ctx.intent === 'work_push' || ctx.intent === 'work_auto') ? '' : '。いまは読むだけです'),
    detail: { ...AUDIT_SHOP_HIDDEN, people: gidOf.size, linkedNow: newlyLinked, blocked: blocked.length, roster: rosterRows.length, flowId },
  };
  if (gidOf.size === 0) {
    return { audits: [{ ...planAudit, outcome: 'stopped', summary: '全国エステランキングに、フクエスと同じ名前のセラピストが見つかりませんでした' }], note: '結びつく方が0名' };
  }
  const nextCtx: RelayFlowContext = {
    ...ctx,
    zenkokuWindow: windowDates, zenkokuDayIndex: 0, zenkokuWant: want, zenkokuPeople: gidOf.size,
    zenkokuDiffs: [], zenkokuChanged: 0, zenkokuSaved: 0, zenkokuBlocked: blocked, zenkokuNotes: notes,
    zenkokuHoldClears: !anyShift, zenkokuHeld: 0,
  };
  const first = zenkokuFirstDayRequest(nextCtx);
  if (!first) return { audits: [planAudit], note: '読む日が無い' };
  return { audits: [planAudit], note: gidOf.size + '名・' + windowDates.length + '日分', next: { ...first, context: nextCtx } };
}

/** エステ魂の名簿の写しを残す（駅ちかの saveRoster と同じ表・同じ形）。★ 名簿画面（mediaRoster）がこれを読む */
/** ★ 第2025便: 非公開が前の写しよりこれだけ増えたら知らせる */
const ZENKOKU_HIDDEN_JUMP = 3;

/**
 * ★★ 第2025便（2026-11-16）: 全国エステランキングの非公開の人数を、前の写し（media_roster_snapshots.entries の hidden）と比べる。
 *   ★ 読むだけ・相手サイトへは何も送らない。★ 前の写しに非公開の印が無い（この便より前の写し）ときは比べない。
 *   ★ 急に増えたら: 連携の記録に1行（read_girls・failed）＋ 運営にメール。★ 読めなかったら黙って進む（出勤の周は止めない）。
 */
async function watchZenkokuHidden(
  params: { salonId: number; provider: string; slot: number },
  rows: ReadonlyArray<{ gid: string; name: string; hidden: boolean }>,
): Promise<{ note: string; audit: FlowAudit | null }> {
  try {
    const hiddenNow = rows.filter((r) => r.hidden);
    const { data } = await createServiceClient().from('media_roster_snapshots')
      .select('entries, read_at').eq('salon_id', params.salonId).eq('provider', params.provider).eq('slot', params.slot).maybeSingle();
    const prev = Array.isArray(data?.entries) ? (data!.entries as Array<{ castId?: string; hidden?: unknown }>) : [];
    if (prev.length === 0 || !prev.some((e) => typeof e.hidden === 'boolean')) return { note: '非公開 ' + hiddenNow.length + '名（前の写しに印が無いので比べない）', audit: null };
    const prevHidden = new Set(prev.filter((e) => e.hidden === true).map((e) => String(e.castId)));
    const newly = hiddenNow.filter((r) => !prevHidden.has(r.gid));
    if (hiddenNow.length - prevHidden.size < ZENKOKU_HIDDEN_JUMP || newly.length < ZENKOKU_HIDDEN_JUMP) {
      return { note: '非公開 ' + hiddenNow.length + '名（前は ' + prevHidden.size + '名）', audit: null };
    }
    const summary = '全国エステランキングで非公開の方が急に増えました（' + prevHidden.size + '名 → ' + hiddenNow.length + '名／全' + rows.length + '名）。コネックエフからは非公開にする操作は送っていません';
    const { data: salon } = await createServiceClient().from('salons').select('name').eq('id', params.salonId).maybeSingle();
    await notifyAdmin('【コネックエフ】全国エステランキングの非公開が急に増えました（' + String(salon?.name ?? '店 ' + params.salonId) + '）', [
      summary,
      '前の写し: ' + String(data?.read_at ?? '不明') + ' ／ 今回: ' + new Date().toISOString(),
      '新しく非公開になった方: ' + newly.map((r) => r.name).join('・').slice(0, 400),
      '全国エステランキングの管理画面（女性広告管理）で確かめ、店舗様に連絡してください。',
    ]);
    return {
      note: '★ 非公開が急に増えた（' + prevHidden.size + ' → ' + hiddenNow.length + '）→ 運営に知らせた',
      audit: { event: 'read_girls', outcome: 'failed', summary, detail: { reason: 'hidden_jump', before: prevHidden.size, after: hiddenNow.length, total: rows.length, newly: newly.slice(0, 60).map((r) => r.gid).join(',') } },
    };
  } catch (e) {
    console.error('[relay] 全国エステランキングの非公開の見張りで落ちた（出勤の周は続ける）', e instanceof Error ? e.message : e);
    return { note: '', audit: null };
  }
}

async function saveEsutamaRoster(
  params: { salonId: number; provider: string; slot: number },
  rows: EsutamaRosterRow[],
  ctx: RelayFlowContext,
): Promise<{ note: string }> {
  if (rows.length === 0) return { note: '★ 0名だったので写しを残さなかった' };
  const supabase = createServiceClient();
  const { error } = await supabase.from('media_roster_snapshots').upsert(
    {
      salon_id: params.salonId,
      provider: params.provider,
      slot: params.slot,
      flow_id: ctx.flowId,
      read_at: new Date().toISOString(),
      total: rows.length,
      // ★ 第2025便: 全国エステランキングは非公開の印も残す（見張りが次の回と比べる）
      entries: rows.map((r) => ({ castId: r.castId, name: r.name, ...(typeof (r as { hidden?: unknown }).hidden === 'boolean' ? { hidden: (r as { hidden?: boolean }).hidden } : {}) })),
    },
    { onConflict: 'salon_id,provider,slot' },
  );
  if (error) {
    console.error('[relay] エステ魂の名簿の写しを保存できなかった', params.salonId, error.message);
    return { note: '★ 読めたが写しを保存できなかった: ' + error.message.slice(0, 120) };
  }
  return { note: rows.length + '名の写しを残した' };
}

/**
 * ★★★ エステ魂: 名簿とフクエスの出勤を突き合わせ、人ごとの計画を文脈に入れて 1人目の出勤表 GET を積む。
 *   ★ 判断は src/lib/esutamaPlan.ts（純粋関数・自己点検あり）。ここは DB を読んで渡すだけ。
 *   ★ 送るかどうか（試し打ち／送信）は intent。段の中（esutamaFlow）が見る。
 */
async function planEsutama(
  params: { salonId: number; provider: string; slot: number },
  rosterRows: EsutamaRosterRow[],
  ctx: RelayFlowContext,
): Promise<{ audits: FlowAudit[]; note: string; next?: FlowNextRequest }> {
  const flowId = ctx.flowId;
  const supabase = createServiceClient();
  const todayISO = esutamaTodayISO(ctx, Date.now());
  const windowDates = esutamaWindowDates(todayISO);

  // ★★★ 第1274便（2026-10-07・カッキーさんの決定）: ここで is_active で絞らない。非公開の方も読む。
  //   ★ 絞っていたので、非公開にした方の【エステ魂に載ったままの出勤】に二度と触れなかった（最長14日ぶん残る）。
  //   ★ 誰を対象にするかは lib/esutamaPlan.ts の pickEsutamaTargets（非公開の方は、番号が結んであって・名簿に居て・出勤の行がある方だけ）。
  //   ★ 駅ちかの planWork は前から絞っていない（第216便）。そろえた。
  const { data: therapists, error: thErr } = await supabase
    .from('therapists')
    .select('id, name, import_cast_id, is_active')
    .eq('salon_id', params.salonId);
  if (thErr) {
    return { audits: [{ event: 'plan_work', outcome: 'failed', summary: 'エステ魂へ送る内容を組み立てられませんでした（フクエス側の読み取りに失敗）', detail: { reason: 'therapists_read_failed', flowId } }], note: 'セラピストを読めなかった: ' + thErr.message };
  }
  // ★ 第408便: 送り先サイトで「送らない」の人は外す（★ 名簿の側は触らない＝エステ魂の出勤は今のまま残る）
  const conecfOff = await loadConecfOff(supabase, params.salonId, params.provider, params.slot);
  if (conecfOff.error) {
    return { audits: [{ event: 'plan_work', outcome: 'failed', summary: 'エステ魂へ送る内容を組み立てられませんでした（送り先サイトの設定を読めませんでした）', detail: { reason: 'conecf_targets_read_failed', flowId } }], note: '送り先サイトを読めなかった: ' + conecfOff.error };
  }
  const rows = ((therapists ?? []) as Array<{ id: number; name: string | null; import_cast_id?: string | null; is_active?: boolean | null }>).filter((t) => !conecfOff.off.has(Number(t.id)));
  // ★ 第1274便: ここではまだ全員（公開・非公開）。出勤と番号を読んでから、下で pickEsutamaTargets が絞る
  const candidates = rows.map((t) => ({ therapistId: t.id, name: String(t.name ?? ''), active: t.is_active === true })).filter((t) => t.name.length > 0);

  // ★ 名簿画面で結んだ番号（therapist_media_ids）。あれば名前で探さない
  const { maps, error: castErr } = await loadCastIds(supabase, { therapists: rows, provider: params.provider, slot: params.slot });
  if (castErr) {
    return { audits: [{ event: 'plan_work', outcome: 'failed', summary: 'エステ魂へ送る内容を組み立てられませんでした（媒体の番号を読めませんでした）', detail: { reason: 'cast_ids_read_failed', flowId } }], note: '媒体IDを読めなかった: ' + castErr };
  }
  const links: Array<{ therapistId: number; castId: string }> = [];
  for (const [tid, cid] of maps.castIdOf) if (cid) links.push({ therapistId: tid, castId: cid });

  // ★★ 第1843便（2026-11-09・カッキーさん）: 名前がぴったり同じ方を、出勤を送るときに自動で結ぶ（全国エステランキングの planZenkoku と同じ考え方）。
  //   ★ これまでも出勤は名前で探して送っていた（lib/esutamaPlan.ts planRosterWrite）が、結びつきを残していなかったので、
  //     「セラピスト登録状況一覧」で全員 △ のままだった（オイルクエスト様 65人・ベンリーから切り替えた店）。
  //   ★ 結ぶのは: 公開中の方・まだ結んでいない方・名簿に同じ名前がぴったり1人・その番号がまだ誰とも結ばれていない・フクエス側にも同じ名前が1人だけ
  //   ★ 書けなくても流れは止めない（今までどおり名前で探して送る）
  {
    const linkedCast = new Set(links.map((l) => l.castId));
    const linkedTid = new Set(links.map((l) => l.therapistId));
    const byName = new Map<string, EsutamaRosterRow[]>();
    for (const r of rosterRows) {
      const k = normalizeMediaName(r.name);
      byName.set(k, [...(byName.get(k) ?? []), r]);
    }
    const fukuesByName = new Map<string, number>();
    for (const t of candidates) {
      const k = normalizeMediaName(t.name);
      fukuesByName.set(k, (fukuesByName.get(k) ?? 0) + 1);
    }
    let newlyLinked = 0;
    for (const t of candidates) {
      if (!t.active || linkedTid.has(t.therapistId)) continue;
      const k = normalizeMediaName(t.name);
      const hits = (byName.get(k) ?? []).filter((r) => !linkedCast.has(r.castId));
      if (hits.length !== 1 || (byName.get(k) ?? []).length !== 1 || fukuesByName.get(k) !== 1) continue;
      const r = await rememberCastId(supabase, { therapistId: t.therapistId, provider: params.provider, slot: params.slot, castId: hits[0].castId });
      if (r.ok) { links.push({ therapistId: t.therapistId, castId: hits[0].castId }); linkedCast.add(hits[0].castId); linkedTid.add(t.therapistId); newlyLinked += 1; }
    }
    if (newlyLinked > 0) console.log('[relay] エステ魂: 名前で結んだ方 ' + newlyLinked + '名', params.salonId, params.slot);
  }

  const ids = candidates.map((t) => t.therapistId);
  const { data: sched, error: schErr } = ids.length
    ? await readAllRows((lo, hi) => supabase
        .from('therapist_schedules')
        .select('therapist_id, schedule_date, is_active, start_time, end_time')
        .in('therapist_id', ids)
        .gte('schedule_date', windowDates[0])
        .lte('schedule_date', windowDates[windowDates.length - 1])
        .order('therapist_id').order('schedule_date').range(lo, hi))
    : { data: [] as unknown[], error: null };
  if (schErr) {
    return { audits: [{ event: 'plan_work', outcome: 'failed', summary: 'エステ魂へ送る内容を組み立てられませんでした（出勤の読み取りに失敗）', detail: { reason: 'schedules_read_failed', flowId } }], note: '出勤を読めなかった: ' + schErr.message };
  }
  const shifts = ((sched ?? []) as Array<Record<string, unknown>>).map((r) => ({
    therapistId: r['therapist_id'] as number,
    dateISO: String(r['schedule_date']),
    active: r['is_active'] === true,
    start: typeof r['start_time'] === 'string' ? r['start_time'].slice(0, 5) : null,
    end: typeof r['end_time'] === 'string' ? r['end_time'].slice(0, 5) : null,
  }));

  // ★ 第1274便: 公開中の方は全員。非公開の方は「番号が結んである・名簿に居る・出勤の行がある」方だけ（出勤を消しに行く相手）
  // ★★ 第1696便（A-1・エステ魂の幽霊出勤）: 前回の流れで「エステ魂に出勤が残っていた」方の控え（前回の計画の notes に保存）。
  //   ★ 読めなくても止めない（控えが無い＝今までどおり、出勤の無い方は触らない）
  const prevActiveCastIds = await loadEsutamaActive(supabase, params);

  const people = pickEsutamaTargets({
    therapists: candidates,
    links,
    rosterCastIds: rosterRows.map((r) => r.castId),
    shiftTherapistIds: shifts.map((s) => s.therapistId),
    prevActiveCastIds,
  });

  const plan = planEsutamaWork({
    roster: rosterRows.map((r) => ({ castId: r.castId, name: r.name })),
    therapists: people,
    shifts,
    windowDates,
    links,
    prevActiveCastIds,
  });

  const planAudit: FlowAudit = {
    event: 'plan_work',
    outcome: plan.ok ? 'ok' : 'stopped',
    summary: plan.summary + (plan.blocked.length ? '。送らない人: ' + plan.blocked.map((b) => b.message).join(' / ').slice(0, 160) : ''),
    detail: { people: plan.people.length, blocked: plan.blocked.length, notes: plan.notes.length, roster: rosterRows.length, targets: people.length, flowId },
  };
  if (plan.notes.length > 0) console.warn('[relay] エステ魂の計画の注記:', plan.notes.join(' / '));
  if (!plan.ok) return { audits: [planAudit], note: plan.summary };

  // ★★★ 店舗が画面から送る（work_push ＋ 指紋）とき: 保存してある計画と同じか（第110便）。
  //   ★ 違えば1人も送らない。★ 同じなら人ごとの鍵を文脈に入れ、読み直した結果と突き合わせる（esutamaFlow）。
  //   ★ approvedFingerprint が無いのは運営の口（work-flow）。★ 照合しない（undefined のまま）。
  let approved: Record<string, string> | undefined;
  if (ctx.intent === 'work_push' && ctx.approvedFingerprint !== undefined) {
    const { data: row } = await supabase
      .from('media_work_plans')
      .select('fingerprint, diff')
      .eq('salon_id', params.salonId).eq('provider', params.provider).eq('slot', params.slot)
      .maybeSingle();
    const saved = String(row?.fingerprint ?? '');
    if (!row || !saved || saved !== ctx.approvedFingerprint) {
      return {
        audits: [planAudit, {
          event: 'write_work', outcome: 'stopped',
          summary: '内容が新しくなっているため送りませんでした。「出勤をサイトへ」を開き直して、もう一度更新してください',   // ★ 第1294便: 「反映内容を確認」のボタンは、いまは無い
          detail: { reason: 'fingerprint_mismatch', flowId },
        }],
        note: '承認した計画と保存してある計画が違うので送らない',
      };
    }
    approved = esutamaApprovedFromDiff((row.diff as Array<{ girlId?: string; dayIndex: number; after: string }> | null) ?? []);
  }

  // ★ 1人目の出勤表を読みに行く。★ 以降は段の中（esutamaFlow）が人を進める
  const first = plan.people[0];
  const req = buildEsutamaWorkReadRequest(ctx.cookie, first.castId);
  return {
    audits: [planAudit],
    note: plan.summary,
    next: {
      purpose: 'esutama_work_read', method: req.method, url: req.url, headers: req.headers, body: '',
      context: {
        ...ctx, esutamaPeople: plan.people, esutamaIndex: 0, esutamaChanged: 0, esutamaSaved: 0,
        // ★ 第1274便: 自動で「出勤がすべて無くなる書き換え」を止めるのは、フクエス側が全員ぶん空のときだけ
        esutamaHoldClears: shouldHoldEsutamaClears(plan.people),
        esutamaWindow: windowDates, esutamaDiffs: [],
        esutamaBlocked: plan.blocked.map((b) => b.message), esutamaNotes: plan.notes,
        ...(approved !== undefined ? { esutamaApproved: approved } : {}),
      },
    },
  };
}

/** 'YYYY-MM-DD' → '9/4(金)'。★ 店舗の画面の日付見出し（駅ちかの見出しと同じ読み） */
function esutamaDateLabel(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const w = ['日', '月', '火', '水', '木', '金', '土'][d.getUTCDay()];
  return Number(m[2]) + '/' + Number(m[3]) + '(' + w + ')';
}

/** ★ 第1696便: エステ魂の計画の notes に入れる、運営用の控えの種類（画面には出さない・lib/workSendNotes.ts の HIDDEN_KINDS） */
const ESUTAMA_ACTIVE_NOTE_KIND = 'esutama_active';

/**
 * ★★ 第1696便（A-1）: 前回の計画に保存した「エステ魂に出勤が残っていた方」の castId を読む。★ 読めなければ空（今までどおり）
 */
async function loadEsutamaActive(
  supabase: ReturnType<typeof createServiceClient>,
  params: { salonId: number; provider: string; slot: number },
): Promise<string[]> {
  const { data, error } = await supabase
    .from('media_work_plans')
    .select('notes')
    .eq('salon_id', params.salonId).eq('provider', params.provider).eq('slot', params.slot)
    .maybeSingle();
  if (error) { console.warn('[relay] エステ魂: 前回の控えを読めなかった（今までどおり進める）', error.message); return []; }
  const notes = Array.isArray(data?.notes) ? (data!.notes as Array<{ kind?: unknown; names?: unknown }>) : [];
  const n = notes.find((x) => x && x.kind === ESUTAMA_ACTIVE_NOTE_KIND);
  return Array.isArray(n?.names) ? (n!.names as unknown[]).filter((c): c is string => typeof c === 'string' && c.length > 0) : [];
}

/**
 * ★ エステ魂の計画を media_work_plans に残す（第110便）。★ 店舗×媒体×枠で1件（上書き）。
 *   ★ 駅ちかの planWork と同じ表・同じ形（diff の girlId に castId を入れる）。画面（WorkSend）はそのまま読める。
 */
async function saveEsutamaPlan(
  params: { salonId: number; provider: string; slot: number },
  plan: EsutamaPlanSummary,
  ctx: RelayFlowContext,
): Promise<{ note: string }> {
  const supabase = createServiceClient();
  const { error } = await supabase.from('media_work_plans').upsert(
    {
      salon_id: params.salonId,
      provider: params.provider,
      slot: params.slot,
      flow_id: ctx.flowId,
      created_at: new Date().toISOString(),
      sendable: plan.sendable,
      targets: plan.people,
      active_shifts: plan.diffs.filter((d) => d.after !== '─').length,
      change_count: plan.diffs.length,
      field_count: 0,
      fingerprint: plan.fingerprint,
      date_labels: plan.window.map(esutamaDateLabel),
      counts_before: [],
      counts_after: [],
      diff: plan.diffs.map((d) => ({ girlId: d.castId, name: d.name, dayIndex: d.dayIndex, before: d.before, after: d.after })),
      // ★★ 第1806便（2026-11-09・カッキーさん「店舗様が自分で設定するのは無理」）: 全国エステランキングは、
      //   向こうに居ない方を【止める理由】にしない（コネックエフから全国へ新規登録する仕組みがまだ無く、店舗様には直しようがない）。
      //   その方は送らないだけ。画面には「送れていない方」として名前と直し方を出す（notes の unmapped_therapist）。
      // ★ 第2178便: 公式HP（すぐるくん）も同じ（公式HPに居ない方は送らないだけ。止める理由にしない）
      blockers: params.provider === 'zenkoku' || params.provider === 'suguru' ? [] : plan.blocked.map((m) => ({ kind: 'unmapped_therapist', detail: m })),
      notes: [
        // ★ 第1829便（カッキーさん）: 全国エステランキングに居ない方は、画面に出さない（送らないだけ）
        ...plan.notes.map((n) => ({ kind: 'time_snapped', detail: n })),
        // ★ 第1696便（A-1）: 次の計画が「全日休み」を送る相手を決めるための控え（運営用・画面には出さない）
        { kind: ESUTAMA_ACTIVE_NOTE_KIND, detail: 'エステ魂に出勤が残っている方（運営用の控え）', names: plan.activeCastIds ?? [] },
      ],
    },
    { onConflict: 'salon_id,provider,slot' },
  );
  if (error) {
    console.error('[relay] エステ魂の計画を保存できなかった', params.salonId, error.message);
    return { note: '★ 計画を保存できなかった: ' + error.message.slice(0, 120) };
  }
  return { note: '計画を残した（変更' + plan.diffs.length + '件・送れる=' + plan.sendable + '）' };
}

async function saveRoster(
  params: { salonId: number; provider: string; slot: number },
  page: EkichikaGirlsPage,
  ctx: RelayFlowContext,
): Promise<{ audits: FlowAudit[]; note: string }> {
  if (page.rows.length === 0) {
    return { audits: [], note: '★ 0名だったので写しを残さなかった（読み取り失敗として扱う）' };
  }

  const supabase = createServiceClient();
  const { error } = await supabase.from('media_roster_snapshots').upsert(
    {
      salon_id: params.salonId,
      provider: params.provider,
      slot: params.slot,
      flow_id: ctx.flowId,
      read_at: new Date().toISOString(),
      total: page.rows.length,
      entries: page.rows.map((r) => ({ castId: r.castId, name: r.name, workState: r.workState })),
    },
    { onConflict: 'salon_id,provider,slot' },
  );

  if (error) {
    // ★ 読めたことは事実。保存に失敗したことは黙らないが、失敗として扱わない
    //   （駅ちか側には何も起きていないので、店舗の認証情報の話ではない）
    console.error('[relay] 名簿の写しを保存できなかった', params.salonId, error.message);
    return { audits: [], note: '★ 読めたが写しを保存できなかった: ' + error.message.slice(0, 120) };
  }

  return { audits: [], note: page.rows.length + '名の写しを残した' };
}

/**
 * ★★★ 今すぐ→即ヒメ の段を進める（第214便）。★ 判断は planSokuhime（純粋関数）。ここは DB を読んで渡すだけ。
 */
async function advanceSokuhime(
  params: { salonId: number; provider: string; slot: number },
  page: EkichikaSokuhimePage,
  ctx: RelayFlowContext,
): Promise<{ audits: FlowAudit[]; note: string; next?: FlowNextRequest }> {
  const supabase = createServiceClient();
  const flowId = ctx.flowId;
  const nowUnix = Math.floor(Date.now() / 1000);
  const stage = ctx.sokuhimeStage ?? 'plan';

  // ── ★★★ まとめて照合の段（第327便）──
  //   ★ 6人ぶん送り終えたあとの【1回だけ】の読み直し。★ 送った全員を枠と突き合わせる。
  //   ★ 記録（media_sokuhime_pushes）に残すのは、読み直した画面で【本当に枠に居た人】だけ。
  if (stage === 'verify_batch') {
    const setDone = ctx.sokuhimeSetDone ?? [];
    const delDone = ctx.sokuhimeDelDone ?? [];
    const audits: FlowAudit[] = [];
    const nowISO = new Date().toISOString();
    const liveBox = (castId: string) => page.boxes.find((b) => b.girlId === castId && (b.expiresAtUnix === null || b.expiresAtUnix > nowUnix));

    // ★ ON にした人 ──────────────────────────────
    const rows: Array<Record<string, unknown>> = [];
    const okNames: string[] = [];
    const ngNames: string[] = [];
    for (const t of setDone) {
      const box = liveBox(t.castId);
      if (!box) {
        ngNames.push(t.name);
        audits.push({ event: 'write_sokuhime', outcome: 'failed', detail: { reason: 'not_in_box_after_set', name: t.name, castId: t.castId, flowId } });
        continue;
      }
      okNames.push(t.name);
      rows.push({
        salon_id: params.salonId, provider: params.provider, slot: params.slot,
        therapist_id: t.therapistId, cast_id: t.castId, slot_index: box.index, sokuiku_id: box.sokuikuId,
        pushed_at: nowISO,
        expires_at: box.expiresAtUnix ? new Date(box.expiresAtUnix * 1000).toISOString() : null,
        flow_id: flowId,
      });
      audits.push({
        event: 'write_sokuhime', outcome: 'ok',
        detail: { name: t.name, castId: t.castId, slotIndex: box.index, until: box.untilLabel ?? t.untilLabel ?? '', expiresAt: box.expiresAtUnix, flowId },
      });
    }
    if (rows.length > 0) {
      const { error } = await supabase.from('media_sokuhime_pushes').insert(rows);
      if (error) console.error('[relay] 即ヒメの記録を残せなかった', params.salonId, error.message);
    }

    // ★ OFF にした枠 ────────────────────────────
    //   ★ 記録に名前を載せるため、castId → セラピスト名 を【1回のまとめ読み】で引く（★ 1件ずつ引かない）
    const nameOf = new Map<string, string>();
    if (delDone.length > 0) {
      const { data: pr } = await supabase
        .from('media_sokuhime_pushes').select('cast_id, therapist_id')
        .eq('salon_id', params.salonId).eq('provider', params.provider).eq('slot', params.slot)
        .in('cast_id', delDone.map((d) => d.castId)).is('removed_at', null);
      const prRows = ((pr ?? []) as Array<{ cast_id: string; therapist_id: number }>);
      const tids = Array.from(new Set(prRows.map((r) => Number(r.therapist_id)).filter((n2) => Number.isFinite(n2))));
      if (tids.length > 0) {
        const { data: th } = await supabase.from('therapists').select('id, name').in('id', tids);
        const byId = new Map<number, string>(((th ?? []) as Array<{ id: number; name: string | null }>).map((r) => [Number(r.id), String(r.name ?? '')]));
        for (const r of prRows) {
          const nm = byId.get(Number(r.therapist_id));
          if (nm) nameOf.set(String(r.cast_id), nm);
        }
      }
    }
    const delOk: number[] = [];
    const delNg: number[] = [];
    for (const d of delDone) {
      const name = nameOf.get(d.castId) ?? '';
      if (liveBox(d.castId)) {
        delNg.push(d.slotIndex + 1);
        audits.push({ event: 'delete_sokuhime', outcome: 'failed', detail: { reason: 'still_in_box_after_del', name, castId: d.castId, slotIndex: d.slotIndex, flowId } });
        continue;
      }
      await supabase.from('media_sokuhime_pushes').update({ removed_at: nowISO })
        .eq('salon_id', params.salonId).eq('cast_id', d.castId).is('removed_at', null);
      delOk.push(d.slotIndex + 1);
      audits.push({ event: 'delete_sokuhime', outcome: 'ok', detail: { name, castId: d.castId, slotIndex: d.slotIndex, flowId } });
    }

    const parts: string[] = [];
    if (okNames.length > 0) parts.push('照合OK: ' + okNames.join('・') + '（' + okNames.length + '名）');
    if (ngNames.length > 0) parts.push('★ 枠に居ない: ' + ngNames.join('・'));
    if (delOk.length > 0) parts.push('枠' + delOk.join('・') + 'から消えた');
    if (delNg.length > 0) parts.push('★ 枠' + delNg.join('・') + 'にまだ居る');
    return { audits, note: parts.length > 0 ? parts.join(' ／ ') : '照合するものが無かった' };
  }

  // ── 照合の段（★ 第327便より前の形。積み残しの job が通り抜けるために残す）──
  if (stage === 'verify_set') {
    const t = ctx.sokuhimeTarget;
    if (!t) return { audits: [{ event: 'write_sokuhime', outcome: 'failed', detail: { reason: 'no_target', flowId } }], note: '照合の段に相手が無い' };
    const box = page.boxes.find((b) => b.girlId === t.castId && (b.expiresAtUnix === null || b.expiresAtUnix > nowUnix));
    if (!box) {
      return {
        audits: [{ event: 'write_sokuhime', outcome: 'failed', detail: { reason: 'not_in_box_after_set', name: t.name, castId: t.castId, flowId } }],
        note: '設定を送ったのに、読み直した画面の枠に居ない（' + t.name + '）',
      };
    }
    const { error } = await supabase.from('media_sokuhime_pushes').insert({
      salon_id: params.salonId, provider: params.provider, slot: params.slot,
      therapist_id: t.therapistId, cast_id: t.castId, slot_index: box.index, sokuiku_id: box.sokuikuId,
      pushed_at: new Date().toISOString(),
      expires_at: box.expiresAtUnix ? new Date(box.expiresAtUnix * 1000).toISOString() : null,
      flow_id: flowId,
    });
    if (error) console.error('[relay] 即ヒメの記録を残せなかった', params.salonId, error.message);
    return {
      audits: [{
        event: 'write_sokuhime', outcome: 'ok',
        detail: { name: t.name, castId: t.castId, slotIndex: box.index, until: box.untilLabel ?? ctx.sokuhimeToppriorityTime ?? '', expiresAt: box.expiresAtUnix, flowId },
      }],
      note: '照合OK: ' + t.name + 'さんが枠' + (box.index + 1) + 'に居る（～' + (box.untilLabel ?? '?') + ' 迄）',
    };
  }
  if (stage === 'verify_del') {
    const d = ctx.sokuhimeDel;
    if (!d) return { audits: [{ event: 'delete_sokuhime', outcome: 'failed', detail: { reason: 'no_target', flowId } }], note: '照合の段に相手が無い' };
    const still = page.boxes.some((b) => b.girlId === d.castId && (b.expiresAtUnix === null || b.expiresAtUnix > nowUnix));
    const { data: pr } = await supabase.from('media_sokuhime_pushes').select('therapist_id').eq('salon_id', params.salonId).eq('cast_id', d.castId).is('removed_at', null).order('pushed_at', { ascending: false }).limit(1).maybeSingle();
    const { data: th } = pr ? await supabase.from('therapists').select('name').eq('id', Number(pr.therapist_id)).maybeSingle() : { data: null };
    const name = th ? String(th.name ?? '') : '';
    if (still) {
      return {
        audits: [{ event: 'delete_sokuhime', outcome: 'failed', detail: { reason: 'still_in_box_after_del', name, castId: d.castId, flowId } }],
        note: '解除を送ったのに、読み直した画面の枠にまだ居る',
      };
    }
    await supabase.from('media_sokuhime_pushes').update({ removed_at: new Date().toISOString() })
      .eq('salon_id', params.salonId).eq('cast_id', d.castId).is('removed_at', null);
    return {
      audits: [{ event: 'delete_sokuhime', outcome: 'ok', detail: { name, castId: d.castId, slotIndex: d.slotIndex, flowId } }],
      note: '照合OK: 枠' + (d.slotIndex + 1) + 'から消えた',
    };
  }

  // ── 計画の段 ──
  const fail = (reason: string, note: string) => ({
    audits: [{ event: 'plan_sokuhime' as const, outcome: 'failed' as const, summary: '即ヒメの送り先を確かめられませんでした（' + note + '）', detail: { reason, flowId } }],
    note,
  });
  const now = new Date();
  const { data: ths, error: thErr } = await supabase
    .from('therapists')
    .select('id, name, import_cast_id, is_available_now, available_until, is_available_now_cast, available_until_cast, is_available_now_import, available_until_import')
    .eq('salon_id', params.salonId).eq('is_active', true).order('id', { ascending: true });
  if (thErr) return fail('therapists_read_failed', 'セラピストを読めなかった: ' + thErr.message);
  const trows = (ths ?? []) as Array<Record<string, unknown>>;
  const { maps, error: castErr } = await loadCastIds(supabase, {
    therapists: trows.map((t) => ({ id: Number(t['id']), import_cast_id: (t['import_cast_id'] as string | null) ?? null })),
    provider: params.provider, slot: params.slot,
  });
  if (castErr) return fail('cast_ids_read_failed', '名簿の結びを読めなかった: ' + castErr);
  const sokuOff = await loadConecfOff(supabase, params.salonId, params.provider, params.slot);
  if (sokuOff.error) return fail('conecf_targets_read_failed', '送り先サイトを読めなかった: ' + sokuOff.error);
  const { data: pushedRows, error: pErr } = await supabase
    .from('media_sokuhime_pushes').select('cast_id')
    .eq('salon_id', params.salonId).eq('provider', params.provider).eq('slot', params.slot)
    .is('removed_at', null)
    // ★★★ 第1282便: 押してから45分以内の記録だけ（それまでは24時間）。★ 理由は lib/ekichikaSokuhimePlan.ts の sokuhimeOwnedSinceISO。
    //   ★ 45分を過ぎた記録の方がいま枠に居たら、それは店舗様（やベンリー）が入れた即ヒメ。フクエスは外さない。
    .gte('pushed_at', sokuhimeOwnedSinceISO(now.getTime()));
  if (pErr) return fail('pushes_read_failed', 'こちらが押した記録を読めなかった: ' + pErr.message);

  // ★ 1人だけ試すときは、その人だけを people にする（★ ほかの人を勝手に押さない）
  const wantId = ctx.intent === 'sokuhime_push' ? Number(ctx.sokuhimeTherapistId ?? 0) : 0;
  // ★ 第1317便: 人の組み立ては sokuhimePeopleOf（周の下調べ hasSokuhimeWork と同じ1つを使う）
  const people = sokuhimePeopleOf(
    trows.filter((t) => wantId === 0 || Number(t['id']) === wantId),
    maps.castIdOf, sokuOff.off, now, nowUnix,
  );
  // ★ 1人だけ試すとき、その人が今すぐでなければ理由を出す（planSokuhime は用の無い人を黙って外すため）
  const wanted = wantId !== 0 ? people[0] : undefined;

  // ★★★ 第327便: 周（sokuhime_auto）は1回のログインで最大6人。★ 運営／店舗の「1人だけ試す」は1人のまま。
  const perRound = ctx.intent === 'sokuhime_push' ? 1 : SOKUHIME_MAX_PER_ROUND;
  const plan = planSokuhime({
    people,
    boxes: page.boxes,
    workingCastIds: page.working.map((w) => w.castId),
    pushedByFukues: ((pushedRows ?? []) as Array<{ cast_id: string }>).map((r) => String(r.cast_id)),
    remainingCount: page.countedPlan ? page.remainingCount : null,
    nowUnix,
    maxSet: perRound,
    maxDel: perRound,
  });
  if (wanted && !wanted.imasuguByFukues) {
    plan.blocked.unshift({ therapistId: wanted.therapistId, name: wanted.name, reason: 'not_imasugu', message: wanted.name + 'さんはフクエスの「今すぐ」（店舗か本人が押したもの）が入っていません' });
  }
  const apply = ctx.sokuhimeApply === true;
  const summary = (apply ? '' : '【試し打ち】') + sokuhimePlanSummary(plan)
    + (plan.blocked.length > 0 ? '。' + plan.blocked.map((b) => b.message).join('／') : '');
  const planAudit: FlowAudit = {
    event: 'plan_sokuhime', outcome: 'ok', summary,
    detail: {
      apply,
      set: plan.sets.map((x) => x.name).join('・'),
      del: plan.dels.map((x) => x.castId).join('・'),
      setCount: plan.sets.length, delCount: plan.dels.length, perRound,
      waiting: plan.waiting.length, blocked: plan.blocked.length,
      slots: page.boxes.length, used: page.boxes.filter((b) => b.girlId).length, flowId,
    },
  };
  if (!apply) return { audits: [planAudit], note: '試し打ち: ' + summary };

  // ★★★ 第327便: 押す人を列にして持ち回る。★ 1人ぶん（確認→設定）ごとに先頭を取り出す。
  //   ★ 読み直し（照合）は【最後に1回だけ】。★ そのぶん駅ちかへのログインを10分に1回へ減らせる。
  const queue = plan.sets.map((t) => ({
    therapistId: t.therapistId, name: t.name, castId: t.castId, slotIndex: t.slotIndex,
    oldGirlId: t.oldGirlId, oldSokuikuId: t.oldSokuikuId,
    untilUnix: people.find((p) => p.therapistId === t.therapistId)?.imasuguUntilUnix ?? null,
  }));
  const base = {
    ...ctx,
    sokuhimeShopId: page.shopId ?? '',
    sokuhimePrecedingFlg: page.precedingFlg ?? '',
    sokuhimeRemaining: page.countedPlan ? page.remainingCount : null,
    sokuhimeSetDone: [],
    sokuhimeDelDone: [],
    sokuhimeQueue: [] as typeof queue,
    sokuhimeDelQueue: plan.dels,
  };
  if (queue.length > 0) {
    const [head, ...rest] = queue;
    const next = buildSokuhimeCheckStep({ ...base, sokuhimeTarget: head, sokuhimeQueue: rest });
    return { audits: [planAudit], note: summary + ' → 在籍・出勤中の確認へ（' + queue.length + '名ぶんを続けて送る）', next };
  }
  if (plan.dels.length > 0) {
    const [head, ...rest] = plan.dels;
    const next = buildSokuhimeDelStep({ ...base, sokuhimeDel: head, sokuhimeDelQueue: rest });
    return { audits: [planAudit], note: summary + ' → 解除へ', next };
  }
  return { audits: [planAudit], note: summary };
}

/**
 * ★★ 即ヒメの計画に渡す「人」を組み立てる（第1317便でここへ出した。中身は第214便・第408便のまま）。
 *   ★ 中継の計画（advanceSokuhime）と、周の下調べ（hasSokuhimeWork）が【同じ1つ】を使う。★ 「今すぐ」の決め方を2つ持たない。
 */
function sokuhimePeopleOf(
  trows: ReadonlyArray<Record<string, unknown>>,
  castIdOf: ReadonlyMap<number, string | null>,
  off: ReadonlySet<number>,
  now: Date,
  nowUnix: number,
): SokuhimePerson[] {
  return trows.map((t) => {
    const row = t as unknown as ImasuguRow;
    // ★★★ 書く元はオーナー枠＋キャスト枠だけ。★ 取り込み枠は書き戻さない（エコーバック）
    // ★ 第408便: 送り先サイトで「送らない」の人は、今すぐでも上げない（★ 期限切れと同じ扱い＝こちらが上げた枠は通常どおり降ろす）
    const byFukues = !off.has(Number(t['id'])) && (isOwnerLiveRow(row, now) || isCastLiveRow(row, now));
    const untils = [row.available_until, row.available_until_cast]
      .filter((u): u is string => typeof u === 'string' && u.length > 0)
      .map((u) => Math.floor(new Date(u).getTime() / 1000))
      .filter((n) => Number.isFinite(n) && n > nowUnix);
    return {
      therapistId: Number(t['id']), name: String(t['name'] ?? ''),
      castId: castIdOf.get(Number(t['id'])) ?? null,
      imasuguByFukues: byFukues,
      imasuguUntilUnix: byFukues && untils.length > 0 ? Math.max(...untils) : null,
    };
  });
}

/**
 * ★★★ 即ヒメの周を回す【前】に、DB だけで「この周に駅ちかへ行く用があるか」を確かめる（第1317便・2026-10-08・カッキーさんの決定）。
 *   ★ 即セラの hasSokuseraSendCandidate（第1244便）と同じ作法。決め方は lib/ekichikaSokuhimePlan.ts の sokuhimeIdleCheck（理由もそこ）。
 *
 * ★★★ **これは「絞り込み」であって「判定」ではない。** 誰を押す・外すかは advanceSokuhime ＋ planSokuhime のまま。
 *   ★ 材料の読み方（在籍・「今すぐ」の枠・名簿の結び・送り先サイト・こちらが押した記録）は advanceSokuhime の計画の段と同じ。
 *   ★ 読めなかったときは count=-1 で通す（★ 「用が無い」と決めつけない＝取りこぼさない側へ倒す）。
 */
export async function hasSokuhimeWork(params: {
  salonId: number; provider: string; slot: number;
}): Promise<{ ok: true; count: number; fullWait?: { wouldSkip: boolean; reason: string; freeAt: string | null } } | { ok: false; why: string }> {
  const supabase = createServiceClient();
  const now = new Date();
  const nowUnix = Math.floor(now.getTime() / 1000);

  const { data: ths, error: thErr } = await supabase
    .from('therapists')
    .select('id, name, import_cast_id, is_available_now, available_until, is_available_now_cast, available_until_cast, is_available_now_import, available_until_import')
    .eq('salon_id', params.salonId).eq('is_active', true).order('id', { ascending: true });
  if (thErr) return { ok: true, count: -1 };
  const trows = (ths ?? []) as Array<Record<string, unknown>>;

  const { maps, error: castErr } = await loadCastIds(supabase, {
    therapists: trows.map((t) => ({ id: Number(t['id']), import_cast_id: (t['import_cast_id'] as string | null) ?? null })),
    provider: params.provider, slot: params.slot,
  });
  if (castErr) return { ok: true, count: -1 };

  const sokuOff = await loadConecfOff(supabase, params.salonId, params.provider, params.slot);
  if (sokuOff.error) return { ok: true, count: -1 };

  const { data: pushedRows, error: pErr } = await supabase
    .from('media_sokuhime_pushes').select('cast_id, pushed_at')
    .eq('salon_id', params.salonId).eq('provider', params.provider).eq('slot', params.slot)
    .is('removed_at', null)
    .gte('pushed_at', sokuhimeOwnedSinceISO(now.getTime()));
  if (pErr) return { ok: true, count: -1 };

  const people = sokuhimePeopleOf(trows, maps.castIdOf, sokuOff.off, now, nowUnix);
  const v = sokuhimeIdleCheck({
    people,
    pushes: ((pushedRows ?? []) as Array<{ cast_id: string; pushed_at: string }>)
      .map((r) => ({ castId: String(r.cast_id), pushedAtMs: Date.parse(String(r.pushed_at)) })),
    nowMs: now.getTime(),
  });
  if (v.idle) {
    return {
      ok: false,
      why: v.reason === 'no_one'
        ? '即ヒメへ送る「今すぐ」の方がいない（外す枠も無い）ので入らなかった'
        : '「今すぐ」の方は全員、フクエスが押した即ヒメがまだ続いている（外す枠も無い）ので入らなかった',
    };
  }
  // ★ 第1946便: 【試し・数えるだけ】期限に合わせて見に行く決め方なら、この周は入らなかったか（判断は変えない）
  let fullWait: { wouldSkip: boolean; reason: string; freeAt: string | null } | undefined;
  try {
    const { data: snap } = await supabase.from('media_sokuhime_snapshots').select('read_at, boxes')
      .eq('salon_id', params.salonId).eq('provider', params.provider).eq('slot', params.slot).maybeSingle();
    const f = sokuhimeFullWaitCheck({
      idleReason: v.reason, people, nowMs: now.getTime(),
      snapshot: snap ? { readAtMs: Date.parse(String(snap.read_at)), boxes: (Array.isArray(snap.boxes) ? snap.boxes : []) as Array<{ girlId: string | null; expiresAtUnix: number | null; untilLabel?: string | null }> } : null,
    });
    fullWait = { wouldSkip: f.wouldSkip, reason: f.reason, freeAt: f.freeAtMs ? new Date(f.freeAtMs).toISOString() : null };
  } catch { /* 試しなので、読めなくても今までどおり */ }
  return { ok: true, count: people.filter((p) => p.imasuguByFukues).length, ...(fullWait ? { fullWait } : {}) };
}

/**
 * ★ 即ヒメ設定画面の写しを残す（第213便）。★ saveRoster と同じ形・同じ作法。
 * ★ 一覧が0人でも枠が読めていれば残す（★ 深夜は0人が普通。0人を失敗にしない）。
 */
async function saveSokuhime(
  params: { salonId: number; provider: string; slot: number },
  page: EkichikaSokuhimePage,
  ctx: RelayFlowContext,
): Promise<{ note: string }> {
  const supabase = createServiceClient();
  const { error } = await supabase.from('media_sokuhime_snapshots').upsert(
    {
      salon_id: params.salonId,
      provider: params.provider,
      slot: params.slot,
      flow_id: ctx.flowId,
      read_at: new Date().toISOString(),
      slot_count: page.boxes.length,
      boxes: page.boxes,
      working: page.working,
      counted_plan: page.countedPlan,
      remaining_count: page.remainingCount,
    },
    { onConflict: 'salon_id,provider,slot' },
  );
  if (error) {
    console.error('[relay] 即ヒメ設定の写しを保存できなかった', params.salonId, error.message);
    return { note: '★ 読めたが写しを保存できなかった: ' + error.message.slice(0, 120) };
  }
  return { note: '即ヒメ枠 ' + page.boxes.filter((b) => b.girlId !== null).length + '/' + page.boxes.length + ' の写しを残した' };
}

/**
 * ★★★ 試し打ちの本体（第43便）。
 *   駅ちかから読んだページ ＋ フクエスの出勤 → 「送るとこうなる」を組み立てるだけ。
 *   ★ 送らない。積まない。**この関数の出口に駅ちかへの通信は無い。**
 *
 * ★ 7日窓の起点は【こちらの今日（Asia/Tokyo）】。
 *   駅ちか側の先頭がこことずれていたら buildWorkPlan が date_shifted で止める。
 */
/**
 * ★★★ エステラブの名簿を読めたあと、フクエスの出勤と突き合わせて「送るとこうなる」を組み立てる（第80便）。
 *
 * ★★ この便では **1件も送らない**。組み立てて、監査ログに残すだけ。
 *   駅ちかで踏んだ順番（第43便 試し打ち → 第46便 送信）を、エステラブでも踏む。
 *   ★ 先に「何が送られるか」を人が見られる状態を作る。
 *
 * ★ 判断そのものは src/lib/esulovePlan.ts（純粋関数・自己点検あり）が持つ。
 *   ここは【DBを読んで渡し、結果を記録する】だけ。
 */
async function planEsulove(
  params: { salonId: number; provider: string; slot: number },
  rosterRows: EsuloveTherapistRow[],
  ctx: RelayFlowContext,
): Promise<{ audits: FlowAudit[]; note: string }> {
  const flowId = ctx.flowId;
  const supabase = createServiceClient();
  // ★★★ 第151便: 暦日ではなく【営業日】（朝6時始まり）。
  //   ★ ここは therapist_schedules を読む窓にだけ使う。★ schedule_date は元から営業日。
  //     ★ 暦日で取ると、深夜0〜6時は【いま出勤中の営業日】を窓から落としていた。
  //   ★ これは相手の性質と関係なく間違いだった（エステラブ側の日付とは照合していない）。
  const todayISO = businessDateJSTFrom(Date.now());

  const { data: therapists, error: thErr } = await supabase
    .from('therapists')
    .select('id, name')
    .eq('salon_id', params.salonId)
    .eq('is_active', true);
  if (thErr) {
    return {
      audits: [{
        event: 'plan_work',
        outcome: 'failed',
        summary: 'エステラブへ送る内容を組み立てられませんでした（フクエス側の読み取りに失敗）',
        detail: { reason: 'therapists_read_failed', flowId },
      }],
      note: 'セラピストを読めなかった: ' + thErr.message,
    };
  }

  // ★ 第408便: 送り先サイトで「送らない」の人は外す
  const conecfOff = await loadConecfOff(supabase, params.salonId, params.provider, params.slot);
  if (conecfOff.error) {
    return {
      audits: [{ event: 'plan_work', outcome: 'failed', summary: 'エステラブへ送る内容を組み立てられませんでした（送り先サイトの設定を読めませんでした）', detail: { reason: 'conecf_targets_read_failed', flowId } }],
      note: '送り先サイトを読めなかった: ' + conecfOff.error,
    };
  }
  const people = ((therapists ?? []) as Array<{ id: number; name: string | null }>)
    .filter((t) => !conecfOff.off.has(Number(t.id)))
    .map((t) => ({ therapistId: t.id, name: String(t.name ?? '') }))
    .filter((t) => t.name.length > 0);

  const ids = people.map((t) => t.therapistId);
  const lastISO = addDaysISO(todayISO, WORK_DAYS - 1);
  const { data: sched, error: schErr } = ids.length
    ? await readAllRows((lo, hi) => supabase
        .from('therapist_schedules')
        .select('therapist_id, schedule_date, is_active, start_time, end_time')
        .in('therapist_id', ids)
        .gte('schedule_date', todayISO)
        .lte('schedule_date', lastISO)
        .order('therapist_id').order('schedule_date').range(lo, hi))
    : { data: [] as unknown[], error: null };
  if (schErr) {
    return {
      audits: [{
        event: 'plan_work',
        outcome: 'failed',
        summary: 'エステラブへ送る内容を組み立てられませんでした（出勤の読み取りに失敗）',
        detail: { reason: 'schedules_read_failed', flowId },
      }],
      note: '出勤を読めなかった: ' + schErr.message,
    };
  }

  const shifts = ((sched ?? []) as Array<Record<string, unknown>>).map((r) => ({
    therapistId: r['therapist_id'] as number,
    dateISO: String(r['schedule_date']),
    active: r['is_active'] === true,
    start: typeof r['start_time'] === 'string' ? r['start_time'].slice(0, 5) : null,
    end: typeof r['end_time'] === 'string' ? r['end_time'].slice(0, 5) : null,
  }));

  const plan = planEsuloveWork({
    roster: rosterRows.map((r) => ({ castId: r.castId, name: r.name })),
    therapists: people,
    shifts,
  });

  // ★ 監査ログには件数と1行だけ。★ 名前を入れない（scrubAuditDetail と同じ考え）
  return {
    audits: [{
      event: 'plan_work',
      // ★★ 送らないので 'ok' とは言わない。★ 組み立てただけ＝ 'stopped'（判断して止めた）。
      //   ★ 'ok' にすると、店舗の画面で「反映できました」と読める文になる。
      outcome: 'stopped',
      summary: 'エステラブへの反映内容を組み立てました（まだ送っていません）。' + plan.summary,
      detail: {
        rows: plan.rows.length,
        blocked: plan.blocked.length,
        notes: plan.notes.length,
        roster: rosterRows.length,
        targets: people.length,
        flowId,
      },
    }],
    note: plan.summary,
  };
}

async function planWork(
  params: { salonId: number; provider: string; slot: number },
  page: WorkPage,
  ctx: RelayFlowContext,
): Promise<{ audits: FlowAudit[]; note: string; next?: FlowNextRequest; synced?: boolean }> {
  const flowId = ctx.flowId;
  // ★ 送る intent は2つ（第48便）。work_auto は人が見ずに送る。
  const pushing = ctx.intent === 'work_push' || ctx.intent === 'work_auto';
  //   ★★ 無人かどうかで見張りの強さが変わる（設計メモ §56）。緩くはならない
  const unattended = ctx.intent === 'work_auto';
  const supabase = createServiceClient();
  // ★★★ 第151便: 暦日ではなく【営業日】（朝6時始まり）。
  //   ★★ ここの todayISO は【2つの用途を兼ねている】ので、両方が営業日で正しいこと:
  //     ① therapist_schedules を読む窓（★ schedule_date は元から営業日）
  //     ② buildWorkPlan の「駅ちかの表の1日目がこちらの今日か」の照合
  //   ★★★ ② はオーナー様の確認: **駅ちかも1日の始まりは午前6時**（2026-09-05）。
  //     ★ エステ魂は実測でも確定している（第150便）。★ 駅ちかは READY 後に記録で確かめる。
  const todayISO = businessDateJSTFrom(Date.now());

  // ★★★ ここは【is_active で絞らない】。★ 第216便（2026-09-08）で確認したうえで、そのままにした。
  //   ★ 絞ると、非公開にした方の【駅ちかに入ったままの出勤】にフクエスから二度と触れなくなる
  //     （★ こちらの一覧から消える＝送る対象から外れる＝向こうは現在値のまま残る）。
  //     ★ 店舗様が駅ちか側で手で消すことになり、それは「フクエスから反映」の約束に反する。
  //   ★★ 代わりに、非公開にした時点で【フクエス側の出勤を休みにしている】
  //     （setTherapistActive・src/app/actions/therapistAdmin.ts）。
  //     ★ そうすれば次の周が「全休」として送り、駅ちかからも自然に降りる。
  //   ★ この2つは対（つい）。★ 片方だけ直さないこと。
  const { data: therapists, error: thErr } = await supabase
    .from('therapists')
    // ★ 第1267便: 名前も読む（お知らせに「誰のことか」を出すためだけ）
    .select('id, name, import_cast_id')
    .eq('salon_id', params.salonId);
  if (thErr) {
    return {
      audits: [{
        event: 'plan_work',
        outcome: 'failed',
        summary: '反映する内容を組み立てられませんでした（フクエス側の読み取りに失敗）',
        detail: { reason: 'therapists_read_failed' },
      }],
      note: 'セラピストを読めなかった: ' + thErr.message,
    };
  }

  const rows = (therapists ?? []) as Array<{ id: number; name?: string | null; import_cast_id?: string | null }>;
  const nameOf = new Map<number, string>();
  for (const t of rows) nameOf.set(Number(t.id), String(t.name ?? ''));
  const { maps, error: castErr } = await loadCastIds(supabase, {
    therapists: rows,
    provider: params.provider,
    slot: params.slot,
  });
  if (castErr) {
    return {
      audits: [{
        event: 'plan_work',
        outcome: 'failed',
        summary: '反映する内容を組み立てられませんでした（媒体の番号を読めませんでした）',
        detail: { reason: 'cast_ids_read_failed' },
      }],
      note: '媒体IDを読めなかった: ' + castErr,
    };
  }

  // ★ null を落として「番号が分かっている子」だけにする。
  //   null のまま渡すと「番号がある」と誤解する形になる（型で防ぐ）。
  const castIdOf = new Map<number, string>();
  for (const [tid, cid] of maps.castIdOf) if (cid) castIdOf.set(tid, cid);

  // ★★ 第408便: コネックエフ「送り先サイト」で送らない人は、この枠の対象から外す。
  //   ★ castIdOf から消す＝駅ちかの出勤表のその子は【読んだまま返す】（buildWorkPlan・現在値を保つ）＝決定 A（何もしない）
  const conecfOff = await loadConecfOff(supabase, params.salonId, params.provider, params.slot);
  if (conecfOff.error) {
    return {
      audits: [{
        event: 'plan_work',
        outcome: 'failed',
        summary: '反映する内容を組み立てられませんでした（送り先サイトの設定を読めませんでした）',
        detail: { reason: 'conecf_targets_read_failed' },
      }],
      note: '送り先サイトを読めなかった: ' + conecfOff.error,
    };
  }
  // ★ 第1267便: 「送らない」にしている方の castId を控えてから外す（「駅ちかにだけ登録がある方」に数えないため）
  const offCastIds = new Set<string>();
  for (const tid of conecfOff.off) { const c = castIdOf.get(tid); if (c) offCastIds.add(c); }
  for (const tid of conecfOff.off) castIdOf.delete(tid);

  const ids = rows.map((t) => t.id);
  const lastISO = addDaysISO(todayISO, WORK_DAYS - 1);
  const { data: sched, error: schErr } = ids.length
    ? await readAllRows((lo, hi) => supabase
        .from('therapist_schedules')
        .select('therapist_id, schedule_date, is_active, start_time, end_time')
        .in('therapist_id', ids)
        .gte('schedule_date', todayISO)
        .lte('schedule_date', lastISO)
        .order('therapist_id').order('schedule_date').range(lo, hi))
    : { data: [] as unknown[], error: null };
  if (schErr) {
    return {
      audits: [{
        event: 'plan_work',
        outcome: 'failed',
        summary: '反映する内容を組み立てられませんでした（出勤の読み取りに失敗）',
        detail: { reason: 'schedules_read_failed' },
      }],
      note: '出勤を読めなかった: ' + schErr.message,
    };
  }

  const shifts: FukuesShift[] = ((sched ?? []) as Array<Record<string, unknown>>)
    .filter((r) => !conecfOff.off.has(Number(r['therapist_id'])))
    .map((r) => ({
    therapistId: r['therapist_id'] as number,
    dateISO: String(r['schedule_date']),
    active: r['is_active'] === true,
    start: typeof r['start_time'] === 'string' ? r['start_time'].slice(0, 5) : null,
    end: typeof r['end_time'] === 'string' ? r['end_time'].slice(0, 5) : null,
  }));

  const plan = buildWorkPlan({ page, todayISO, shifts, castIdOf, unattended, nameOf, skipCastIds: offCastIds });
  if (conecfOff.off.size > 0) {
    // ★ 第1267便: 種類を分けた（'target_off'＝店舗様が決めたこと。「送れていない方」とは別に出す）＋ 誰のことかを添える
    const offNames = [...conecfOff.off].map((tid) => (nameOf.get(tid) ?? '').trim()).filter((n) => n.length > 0);
    plan.notes.push({
      kind: 'target_off',
      count: conecfOff.off.size,
      ...(offNames.length > 0 ? { names: offNames } : {}),
      detail: conecfOff.off.size + '名は、送り先サイトで「送らない」にしているため更新していません（すでに載っている出勤はそのままです）',
    });
  }
  const s = summarizePlan(plan);

  // ★★★ 計画そのものを保存する（第44便）。件数だけでは人は承認できない。
  //   ★ 店舗×媒体×枠で1件だけ持つ（上書き）。送っていない計画を貯めない。
  //   ★ ここが失敗しても本筋（監査ログ）は止めない。ただし黙らない。
  const { error: planErr } = await supabase.from('media_work_plans').upsert(
    {
      salon_id: params.salonId,
      provider: params.provider,
      slot: params.slot,
      flow_id: flowId,
      created_at: new Date().toISOString(),
      sendable: plan.ok,
      targets: plan.targets,
      active_shifts: plan.activeShifts,
      change_count: plan.changes.length,
      field_count: plan.fieldCount,
      // ★ 承認ボタンはこの値を「承認した内容」として持ち回す（第46便）
      fingerprint: planFingerprint(plan),
      date_labels: plan.dateLabels,
      counts_before: plan.countsBefore,
      counts_after: plan.countsAfter,
      diff: plan.diff,
      blockers: plan.blockers,
      notes: plan.notes,
    },
    { onConflict: 'salon_id,provider,slot' },
  );
  if (planErr) console.error('[relay] 反映内容を保存できなかった', planErr.message);

  const planAudit: FlowAudit = {
    event: 'plan_work',
    // ★ 止めたことは 'failed'（こちらの不具合）ではなく 'stopped'（判断して止めた）
    outcome: plan.ok ? 'ok' : 'stopped',
    summary: s.summary,
    detail: s.detail,
  };

  // ── ここまで試し打ちと共通。以下は送る側だけ（第46便）──────────────────
  if (!pushing) {
    return {
      audits: [planAudit],
      note:
        '試し打ちを組み立てた（送っていない）: 変更' +
        plan.changes.length +
        '件 / 送信項目' +
        plan.fieldCount +
        '件 / 止めた理由' +
        plan.blockers.length +
        '件',
    };
  }

  // ★★★ 承認された内容と、いま組み立てた内容が同じか。
  //   違えば **送らない**。人が見て承認したのは前の内容であって、いまの内容ではない。
  //
  // ★★ 自動反映（work_auto）はここを通らない（第48便・設計メモ §53）。
  //   人が見た内容が存在しないので、いま組んだ計画と照合しても【必ず一致する】＝何も検証していない。
  //   ★ 通ることが分かっている検査は、検査ではなく飾りになる。だから置かない。
  //   ★ そのぶんの担保は上の buildWorkPlan(unattended: true) が持っている。
  const fingerprint = planFingerprint(plan);
  if (!unattended && fingerprint !== (ctx.approvedFingerprint ?? '')) {
    return {
      audits: [
        {
          event: 'plan_work',
          outcome: 'stopped',
          summary:
            'ご確認いただいた内容から変わっていたため、送らずに止めました。' +
            'いまの内容をもう一度ご確認ください',
          detail: { reason: 'plan_changed', changes: plan.changes.length },
        },
      ],
      note: '承認時と指紋が違うので送らない',
    };
  }

  // ★ 止める理由があるなら送らない（0件・急減・上限超えなど）。
  if (!plan.ok) {
    return { audits: [planAudit], note: '止める理由があるので送らない' };
  }

  // ★ 送るものが無いなら送らない。全件上書きのフォームを、意味なく投げない。
  //   ★ 第1245便: 自動（work_auto）なら「同期できている」＝指紋を記録する（synced）。次の周は材料が変わるまで行かない
  if (plan.changes.length === 0) {
    return { audits: [planAudit], note: '変更が無いので送らない', synced: unattended };
  }

  // ★★ ここまで来て初めて書き込みを組み立てる。
  //   assertWithinInputVars は buildWriteWorkRequest の中でもう一度通る。
  let write: ReturnType<typeof buildWriteWorkRequest>;
  try {
    write = buildWriteWorkRequest(page, plan.sent, ctx.cookie);
  } catch (e) {
    return {
      audits: [
        {
          event: 'write_work',
          outcome: 'stopped',
          summary: '駅ちかへ送る内容を組み立てられなかったため、送りませんでした',
          detail: { reason: 'build_failed' },
        },
      ],
      note: '書き込みを組み立てられなかった: ' + (e as Error).message.slice(0, 200),
    };
  }

  // ★ 承認して送るので、画面に残っていた計画は消す。
  //   ★★ 残すと「送ったあとの画面に、送る前の差分が出ている」ことになる。
  await supabase
    .from('media_work_plans')
    .delete()
    .eq('salon_id', params.salonId)
    .eq('provider', params.provider)
    .eq('slot', params.slot);

  return {
    audits: [],   // ★ 送る前に監査ログを書かない。成否は照合してから（afterVerifyWork）
    note: '承認された内容と一致したので送る（変更' + plan.changes.length + '件）',
    next: {
      purpose: 'write_work',
      method: write.method,
      url: write.url,
      headers: write.headers,
      body: write.body,
      context: {
        ...ctx,
        sentPacked: encodeGirlWork(plan.sent),
        sentCount: plan.sent.length,
        expectedDateLabels: plan.dateLabels,
        changeCount: plan.changes.length,
      },
    },
  };
}

async function writeAudits(
  params: { salonId: number; provider: string; slot: number; jobId: string },
  audits: FlowAudit[],
  context: RelayFlowContext,
): Promise<void> {
  for (const a of audits) {
    await recordMediaAudit({
      salonId: params.salonId,
      provider: params.provider,
      slot: params.slot,
      event: a.event,
      outcome: a.outcome,
      ...(a.summary ? { summary: a.summary } : {}),
      detail: { ...(a.detail ?? {}), intent: context.intent },
      actor: 'system',
      jobId: params.jobId,
    });
  }
}

/**
 * 認証情報の行に「最後にうまくいった時刻」「直近の失敗理由」を残す。
 * ★ 失敗しても is_enabled は触らない。店舗の設定をこちらの判断で書き換えない。
 * ★ last_error に平文の秘密を入れないこと（画面に出る）。ここに入れるのは
 *   純粋関数が組み立てた店舗向けの1行だけ。
 */
async function stampCredential(
  params: { salonId: number; provider: string; slot: number },
  kind: 'next' | 'done' | 'stop',
  audits: FlowAudit[],
): Promise<void> {
  if (kind === 'next') return; // まだ途中。何も確定していない

  const supabase = createServiceClient();
  const patch =
    kind === 'done'
      ? { last_verified_at: new Date().toISOString(), last_error: null }
      : { last_error: shopFacingReason(params, audits) };

  const { error } = await supabase
    .from('salon_media_credentials')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('salon_id', params.salonId)
    .eq('provider', params.provider)
    .eq('slot', params.slot);

  // ★ ここが失敗しても本筋は止めない。ただし黙らない
  if (error) console.error('[relay] 認証情報の状態を更新できなかった', error.message);
}

/**
 * 店舗の画面に出す1行を選ぶ。
 * ★★ 内部の note（原因追跡用）を使わないこと。あそこには駅ちかのURLや
 *   パーサの生のメッセージが混ざる。★ last_error は店舗が読む場所。
 */
function shopFacingReason(
  params: { provider: string; slot: number },
  audits: FlowAudit[],
): string {
  const failed = [...audits].reverse().find((a) => a.outcome !== 'ok');
  if (!failed) return '処理を最後まで進められませんでした';
  return (
    failed.summary ??
    defaultAuditSummary({
      event: failed.event,
      outcome: failed.outcome,
      provider: params.provider,
      slot: params.slot,
      detail: failed.detail ?? null,
    })
  ).slice(0, 300);
}

// ────────────────────────── 写メ日記の反映（第95便）──────────────────────────
//
// ★★★ ここが「読むだけ」から「フクエス側に書く」へ変わる場所。★ 駅ちかへは相変わらず何も書かない。
//
// ★★ 記録（salon_diary_imports）の意味を、ここでも崩さない:
//   行が無い          … まだ取り込んでいない  → 次の周で取りに行く
//   imported          … 取り込んだ（post が null なら店舗様が消した）→ ★ 二度と開かない
//   skipped:private   … 駅ちかで非公開        → 1日1回だけ開き直す（§375）
//   skipped:no_match  … 当たるセラピストが居ない → 1日1回だけ開き直す
//   skipped:unreadable… 読み取れなかった1件    → 1日1回だけ開き直す（★ 第94便で足した）
//   skipped:fukues_copy… フクエスで書いて駅ちかへ送った日記の写し → ★ 二度と開かない（★ 第1140便・移行期間の取り込み）

/** 写メ日記の上限。★ メール受信の口（resend-inbound）と同じ値にそろえる。別の上限を作らない。 */
const DIARY_MAX_TITLE_LEN = 100;
const DIARY_MAX_CONTENT_LEN = 5000;
const DIARY_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const DIARY_BUCKET = 'diary-images';
/** ★ 第903便: diary-images バケットの上限（20260618_diary_posts_storage.sql の 5MB）。★ 少し余裕を見る */
const DIARY_STORAGE_MAX_BYTES = Math.floor(4.8 * 1024 * 1024);
// ★ 第1123便: これより大きい写真は縮めてから置く（長い辺・品質も）。★ 一覧の転送量を抑えるため
const DIARY_SHRINK_FROM_BYTES = 300 * 1024;
const DIARY_MAX_EDGE_PX = 1600;
const DIARY_JPEG_QUALITY = 82;
const DIARY_IMAGE_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

type DiaryStep = { audits: FlowAudit[]; note: string; next?: FlowNextRequest | null };

/** 記録の1行を書く（無ければ作る）。★ 主キーは 店舗×媒体×枠×日記ID。 */
async function markDiary(
  params: { salonId: number; provider: string; slot: number },
  input: {
    diaryId: string;
    status: string;
    therapistId?: number | null;
    diaryPostId?: string | null;
    postedAt?: string | null;
  },
): Promise<string | null> {
  const supabase = createServiceClient();
  const now = new Date().toISOString();
  const { error } = await supabase.from('salon_diary_imports').upsert(
    {
      salon_id: params.salonId,
      provider: params.provider,
      slot: params.slot,
      external_diary_id: input.diaryId,
      status: input.status,
      therapist_id: input.therapistId ?? null,
      diary_post_id: input.diaryPostId ?? null,
      posted_at: input.postedAt ?? null,
      // ★ 最後に見に行った時刻。★ 見送った行は、ここから24時間で開き直す（§375）
      checked_at: now,
      // ★★ imported_at は【取り込んだ時刻】。★ 見送りの周で上書きしない（§376・混ぜない）。
      //   ★ 見送りの行では「その行を作った時刻」が既定で入るだけ。★ 開き直すたびに動かさない
      ...(input.status === 'imported' ? { imported_at: now } : {}),
    },
    { onConflict: 'salon_id,provider,slot,external_diary_id' },
  );
  return error ? error.message : null;
}

/** 次の1件を積む。★ 残りが無ければ null（＝そこでフローは終わり）。 */
function nextDiaryJob(ctx: RelayFlowContext): FlowNextRequest | null {
  const queue = Array.isArray(ctx.diaryQueue) ? ctx.diaryQueue : [];
  const head = queue[0];
  if (!head) return null;
  const rest = queue.slice(1);
  return buildReadDiaryDetailRequest({ ...ctx, diaryQueue: rest }, head.id, head.postedAt);
}

/**
 * 一覧を読めた。★ どれを開くかを決める。
 *
 * ★★★ ここで DB を読む理由: 「もう取り込んだか」「いつ見たか」は DB にしか無い（§369・§375）。
 * ★★ 通常運転（diarySince なし）は **1ページ目だけ**。★ 遡るのは初回だけ（§371）。
 */
async function planDiaryList(
  params: { salonId: number; provider: string; slot: number },
  page: EkichikaDiaryListPage,
  pageNumber: number,
  ctx: RelayFlowContext,
): Promise<DiaryStep> {
  const supabase = createServiceClient();

  // ★★★ 一覧を読めた（第100便）。★★ 新着が無くても、ここで必ず心拍を刻む。
  //   ★ 「取り込めたときだけ刻む」形にすると salon_diary_imports と同じものになり、
  //     「新着が無かった」と「巡回が止まっている」が また見分けられなくなる。
  await stampDiaryListed(
    { salonId: params.salonId, provider: params.provider, slot: params.slot },
    pageNumber + 'ページ目・' + page.rows.length + '件',
  );

  // 1. このページに出ている日記の記録を読む（★ 取り込み済み・見送り済みの一覧）
  //   ★★★ 第2146便（2026-12-20・アロマメイ様）: この店の記録を【全部】読んでいたが、Supabase は1回に1,000件までしか返さない。
  //     記録が1,000件を超えた店では新しい日記が「まだ取り込んでいない」に見え、20分ごとに同じ日記を入れ直していた（最大35件）。
  //     → ページに出ている日記の番号だけを聞く（★ 記録が何件に増えても変わらない）。
  const { data: rows, error } = page.rows.length === 0
    ? { data: [], error: null }
    : await supabase
      .from('salon_diary_imports')
      .select('external_diary_id, status, checked_at')
      .eq('salon_id', params.salonId)
      .eq('provider', params.provider)
      .eq('slot', params.slot)
      .in('external_diary_id', page.rows.map((r) => r.diaryId));
  if (error) {
    // ★★ 記録が読めないまま進むと、取り込み済みをもう一度入れてしまう。★ ここは止める
    return {
      audits: [
        {
          event: 'read_diary_list',
          outcome: 'failed',
          summary: '写メ日記の取り込み記録を読めませんでした。二重取り込みを避けるため中止しました',
          detail: { reason: 'known_read_error', page: pageNumber, flowId: ctx.flowId },
        },
      ],
      note: '★ 取り込み済みの記録を読めなかったので進めない: ' + error.message.slice(0, 120),
      next: null,
    };
  }

  const known: KnownDiary[] = (rows ?? []).map((r) => ({
    diaryId: String((r as { external_diary_id: string }).external_diary_id),
    status: String((r as { status?: string }).status ?? 'imported'),
    checkedAt: ((r as { checked_at?: string | null }).checked_at ?? null) as string | null,
  }));

  // 2. 開くものを決める（★ 判断は純粋関数）
  const plan = selectDiariesToFetch(page, {
    known,
    since: ctx.diarySince ?? null,
    until: ctx.diaryUntil ?? null,
    now: new Date().toISOString(),
  });

  const queue: DiaryQueueItem[] = [
    ...(Array.isArray(ctx.diaryQueue) ? ctx.diaryQueue : []),
    ...plan.fetch.map((r) => ({ id: r.diaryId, postedAt: r.postedAt })),
  ];

  // 3. まだ遡るか（★ 初回だけ。★ 止める条件は3つとも純粋関数の中）
  const pagesLeft = Number.isFinite(ctx.diaryPagesLeft) ? Number(ctx.diaryPagesLeft) : 0;
  const paging = ctx.diarySince
    ? planDiaryPaging({
        pageNumber,
        pageNumbers: page.pageNumbers,
        skippedOldCount: plan.skippedOld.length,
        pagesLeft,
      })
    : { next: null, reason: '通常運転なので1ページ目だけ読む（§371）' };

  const base: RelayFlowContext = { ...ctx, diaryQueue: queue };

  if (paging.next !== null) {
    return {
      audits: [],
      note:
        pageNumber + 'ページ目で ' + plan.fetch.length + '件を積んだ（開く予定 ' + queue.length +
        '件）。★ ' + paging.reason,
      next: buildReadDiaryListRequest({ ...base, diaryPagesLeft: pagesLeft - 1 }, paging.next),
    };
  }

  const next = nextDiaryJob(base);
  if (!next) {
    // ★★ 第897便: 自動の遡りで、遡りきって新しく開くものが1件も無かった＝入りきった。★ 列を空に戻す（次の周から1ページ目だけ）
    if (ctx.diaryBackfill) {
      await supabase.from('salons')
        .update({ diary_backfill_since: null, diary_backfill_until: null })
        .eq('id', params.salonId);
    }
    return {
      audits: [],
      note:
        '新しい写メ日記はありませんでした（取り込み済み ' + plan.skippedDone.length +
        '件・待ち ' + plan.skippedWaiting.length + '件・期間外 ' + plan.skippedOld.length +
        '件）。★ ' + paging.reason,
      next: null,
    };
  }
  return {
    audits: [],
    note:
      '開く写メ日記は ' + queue.length + '件' +
      (plan.deferred.length > 0 ? '（★ あと ' + plan.deferred.length + '件は次の周へ）' : '') +
      '。★ ' + paging.reason,
    next,
  };
}

/**
 * 写真を取ってきて diary-images に保存する。
 *
 * ★★★ 取れなくても **日記そのものは入れる**。★ 写真の失敗で本文まで落とさない。
 * ★★ 到達性は 2026-09-01 時点で **未測定**（測ろうとしたが、こちら側の事情で測れなかった）。
 *   ★ だから「落とせた／落とせなかった」を必ず note に残す。★ 1店1日流せば本番の記録で分かる。
 */
/**
 * ★ 第901便: 写真の置き場の候補。★ 駅ちかは同じファイルを2か所に置いていることがある
 *   （files.ranking-deli.jp の S3 ／ mensesthe-images.ranking-deli.jp）。片方で取れなければもう片方を試す。
 */
function diaryImageCandidates(url: string): string[] {
  const out = [url];
  const m = /\/diary\/(\d+\/diaries_\d+_file_name[^?#\s"'<>]+)/i.exec(url);
  if (m) {
    const rest = m[1];
    const s3 = 'https://s3-ap-northeast-1.amazonaws.com/files.ranking-deli.jp/diary/' + rest;
    const mi = 'https://mensesthe-images.ranking-deli.jp/diary/' + rest;
    for (const u of [mi, s3]) if (!out.includes(u)) out.push(u);
  }
  return out;
}

/** ★ 第901便: 中身の先頭から画像の種類を見る（★ S3 は content-type が binary/octet-stream のことがある） */
function sniffImageType(buf: Buffer): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

async function fetchDiaryImage(
  url: string,
  therapistId: number,
  diaryId: string,
): Promise<{ publicUrl: string | null; note: string }> {
  const tried: string[] = [];
  for (const cand of diaryImageCandidates(url)) {
    try {
      const res = await fetch(cand, {
        // ★ 相手のS3・画像サーバ。★ Cookie も認証も付けない（公開URL）
        signal: AbortSignal.timeout(15000),
        redirect: 'follow',
      });
      if (!res.ok) { tried.push(new URL(cand).host + ':' + res.status); continue; }

      let buf: Buffer = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength === 0) { tried.push(new URL(cand).host + ':空'); continue; }
      if (buf.byteLength > DIARY_MAX_IMAGE_BYTES) {
        return { publicUrl: null, note: '写真が大きすぎた（' + buf.byteLength + 'バイト）' };
      }
      // ★ 種類は content-type → だめなら中身の先頭で判断（★ 第901便）
      const headerType = String(res.headers.get('content-type') ?? '').split(';')[0].toLowerCase();
      const contentType = DIARY_IMAGE_EXT[headerType] ? headerType : sniffImageType(buf);
      if (!contentType || !DIARY_IMAGE_EXT[contentType]) {
        tried.push(new URL(cand).host + ':種類が想定外（' + (headerType || '不明') + '）');
        continue;
      }
      let ext = DIARY_IMAGE_EXT[contentType];
      let saveType = contentType;

      // ★★ 第903便: diary-images の上限（5MB）を超える写真は縮めてから保存する。
      //   ★ サラ様の4件は「The object exceeded the maximum allowed size」で落ちていた（第902便の記録で判明）。
      //   ★ バケットの上限は変えない（★ 他の口の約束も5MB）。
      // ★★ 第1123便: 上限を超えていなくても、大きい写真は縮めてから保存する（フクエスリンク精査の 4）。
      //   ★ 実測（2026-10-03）: diary-images は 205 枚・平均 345kB。★ 写メ日記は一覧で 20 枚並ぶので、元の大きさのまま置くと転送量に効く。
      //   ★ セラピスト本人が「フクエスで書く」ときは送る前に縮めている（第999便）。★ 駅ちかからの取り込みだけが元のままだった。
      //   ★ 長い辺 1600px・JPEG 品質 82（スマホ2列〜PC4列の一覧と、詳細ページの幅には十分）。
      //   ★ 縮めても小さくならないとき（もともと小さい写真）は元のまま置く。★ 縮められなくても、5MB 以内なら元のまま置く（落とさない）。
      let shrunk = '';
      const needShrink = buf.byteLength > DIARY_SHRINK_FROM_BYTES || buf.byteLength > DIARY_STORAGE_MAX_BYTES;
      if (needShrink) {
        try {
          const sharp = (await import('sharp')).default;
          const out = await sharp(buf).rotate()
            .resize({ width: DIARY_MAX_EDGE_PX, height: DIARY_MAX_EDGE_PX, fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: DIARY_JPEG_QUALITY, mozjpeg: true }).toBuffer();
          if (out.byteLength < buf.byteLength) {
            shrunk = '（' + Math.round(buf.byteLength / 1024) + 'KB→' + Math.round(out.byteLength / 1024) + 'KB に縮めた）';
            buf = out; ext = 'jpg'; saveType = 'image/jpeg';
          }
        } catch (e) {
          // ★ 5MB を超えているときだけ致命（置けない）。★ それ以外は元のまま置く
          if (buf.byteLength > DIARY_STORAGE_MAX_BYTES) {
            return { publicUrl: null, note: '写真を縮められなかった: ' + String((e as Error).message).slice(0, 80) };
          }
        }
        if (buf.byteLength > DIARY_STORAGE_MAX_BYTES) {
          return { publicUrl: null, note: '写真を縮めても大きすぎた（' + buf.byteLength + 'バイト）' };
        }
      }

      const supabase = createServiceClient();
      // ★ 同じ日記を入れ直しても同じ場所になる名前にする（★ 二重取り込みは記録側で防ぐが、名前でも重ねない）
      const path = therapistId + '/ekichika_' + diaryId + '.' + ext;
      const { error: upErr } = await supabase.storage
        .from(DIARY_BUCKET)
        .upload(path, buf, { contentType: saveType, cacheControl: STORAGE_CACHE_CONTROL, upsert: true }); // ★ 第2207便: ほかの画像と同じ1年（これまで未指定＝1時間）
      if (upErr) return { publicUrl: null, note: '写真を保存できなかった: ' + upErr.message.slice(0, 80) };

      const { data } = supabase.storage.from(DIARY_BUCKET).getPublicUrl(path);
      return { publicUrl: data.publicUrl, note: '写真1枚' + shrunk + (tried.length ? '（' + tried.join(' / ') + ' のあと）' : '') };
    } catch (e) {
      // ★★ 握りつぶさない。★ 次の候補へ
      tried.push(new URL(cand).host + ':' + String((e as Error).message).slice(0, 40));
    }
  }
  return { publicUrl: null, note: '写真を取れなかった（' + tried.join(' / ') + '）' };
}

/**
 * 日記1件を反映する。
 *
 * ★★★ どの道を通っても【記録を1行残してから次へ進む】。
 *   ★ 記録を残さずに次へ行くと、次の周で同じ日記をまた開く（永久に同じ所で足踏みする）。
 */
async function saveDiaryDetail(
  params: { salonId: number; provider: string; slot: number },
  detail: EkichikaDiaryDetail,
  diaryId: string,
  ctx: RelayFlowContext,
): Promise<DiaryStep> {
  const postedAt = ctx.diaryPostedAt ?? null;
  const next = nextDiaryJob(ctx);
  const done = (note: string, audits: FlowAudit[] = []): DiaryStep => ({ audits, note, next });

  // ① 読めなかった1件（★ 第94便の決めごと。★ 店ごと止めない）
  if (!diaryDetailUsable(detail)) {
    const err = await markDiary(params, { diaryId, status: 'skipped:unreadable', postedAt });
    return done(
      '日記 ' + diaryId + ' は読み取れなかったので見送った（1日後にもう一度開く）' +
        (err ? '。★ 記録も残せなかった: ' + err.slice(0, 80) : ''),
    );
  }

  // ② 駅ちかで非公開（★ こちらで公開しない・設計メモ §6②）
  if (detail.isPublic !== true) {
    const err = await markDiary(params, { diaryId, status: 'skipped:private', postedAt });
    return done(
      '日記 ' + diaryId + ' は駅ちかで非公開なので取り込まなかった（1日後にもう一度見る）' +
        (err ? '。★ 記録を残せなかった: ' + err.slice(0, 80) : ''),
    );
  }

  // ③ 誰の日記か（★ castId だけで照合する・§367。★ 名前では照合しない）
  const supabase = createServiceClient();

  // ③a ★★★ 第2146便: 入れる直前に、この日記1件の記録をもう一度見る（★ 一覧での見分けが外れても、二重には入れない最後の守り）。
  {
    const { data: rec, error: recErr } = await supabase
      .from('salon_diary_imports').select('status')
      .eq('salon_id', params.salonId).eq('provider', params.provider).eq('slot', params.slot)
      .eq('external_diary_id', diaryId).maybeSingle();
    // ★ 読めないまま進むと二重に入れてしまう。記録を残さず保留（次の周でもう一度）
    if (recErr) return done('★ 取り込みの記録を引けなかったので日記 ' + diaryId + ' は保留: ' + recErr.message.slice(0, 80));
    if (rec?.status === 'imported') return done('日記 ' + diaryId + ' は取り込み済みなので入れなかった');
  }
  const { data: therapists, error: thErr } = await supabase
    .from('therapists')
    .select('id, import_cast_id')
    .eq('salon_id', params.salonId);
  if (thErr) return done('★ 在籍を引けなかったので日記 ' + diaryId + ' は保留: ' + thErr.message.slice(0, 80));

  const { maps, error: castErr } = await loadCastIds(supabase, {
    therapists: (therapists ?? []) as Array<{ id: number; import_cast_id?: string | null }>,
    provider: params.provider,
    slot: params.slot,
  });
  if (castErr) return done('★ 媒体側の番号を引けなかったので日記 ' + diaryId + ' は保留: ' + castErr.slice(0, 80));

  const therapistId = detail.castId ? maps.byCastId.get(detail.castId) ?? null : null;
  if (!therapistId) {
    const err = await markDiary(params, { diaryId, status: 'skipped:no_match', postedAt });
    return done(
      '日記 ' + diaryId + ' に当たるセラピストがフクエスに居ない（1日後にもう一度見る）' +
        (err ? '。★ 記録を残せなかった: ' + err.slice(0, 80) : ''),
    );
  }

  // ③b ★★★ 第1140便: 移行期間の取り込み（入口が 'fukues' の店・salons.diary_mixed_since が入っている店だけ）。
  //   このセラピストが、移行期間の始まり以降にフクエスで書いた最初の日記より【後】に駅ちかへ載った日記は、
  //   フクエスから送ったものの写しとみなして取り込まない（★ 取り込むと同じ日記が2件並ぶ）。
  //   ★ 写真を取りに行く前に決める（要らない読み取りをしない）。
  if (ctx.diaryMixedSince) {
    const { data: own, error: ownErr } = await supabase
      .from('diary_posts')
      .select('id, created_at')
      .eq('therapist_id', therapistId)
      .gte('created_at', ctx.diaryMixedSince)
      .order('created_at', { ascending: true })
      .limit(200);
    // ★★ 読めないまま進むと二重に入れてしまう。★ 記録を残さず保留（次の周でもう一度）
    if (ownErr) return done('★ フクエスで書いた日記を引けなかったので日記 ' + diaryId + ' は保留: ' + ownErr.message.slice(0, 80));
    const ownRows = ((own ?? []) as Array<{ id: string; created_at: string | null }>).map((r) => ({ id: String(r.id), created_at: r.created_at }));
    let importedIds = new Set<string>();
    if (ownRows.length > 0) {
      const { data: imp, error: impErr } = await supabase
        .from('salon_diary_imports').select('diary_post_id')
        .in('diary_post_id', ownRows.map((r) => r.id));
      if (impErr) return done('★ 取り込みの記録を引けなかったので日記 ' + diaryId + ' は保留: ' + impErr.message.slice(0, 80));
      importedIds = new Set(
        ((imp ?? []) as Array<{ diary_post_id: string | null }>).map((r) => String(r.diary_post_id ?? '')).filter((x) => x.length > 0),
      );
    }
    // ★★★ 第1286便: フクエスから駅ちかへ【送れた記録】も見る（日記を消しても残る）。
    //   ★ いま残っている日記だけで決めていたので、初めて書いた日記をフクエスから消すと「まだ書いていない方」に戻り、
    //     駅ちかに残った写しを取り込んでいた（消した日記が戻ってくる）。理由は lib/ekichikaDiaryParse.ts の earliestFukuesStart。
    //   ★ 読めないまま進むと二重に入れてしまう。記録を残さず保留（次の周でもう一度）
    const { data: fwd, error: fwdErr } = await supabase
      .from('diary_forward_log')
      .select('created_at')
      .eq('therapist_id', therapistId).eq('provider', params.provider).eq('status', 'sent')
      .gte('created_at', ctx.diaryMixedSince)
      .order('created_at', { ascending: true })
      .limit(1);
    if (fwdErr) return done('★ フクエスから送った記録を引けなかったので日記 ' + diaryId + ' は保留: ' + fwdErr.message.slice(0, 80));
    const firstSentAt = ((fwd ?? []) as Array<{ created_at: string | null }>)[0]?.created_at ?? null;
    const firstAt = earliestFukuesStart(firstFukuesWrittenAt(ownRows, importedIds), firstSentAt);
    if (isFukuesWrittenCopy(postedAt, firstAt)) {
      const err = await markDiary(params, { diaryId, status: DIARY_STATUS_FUKUES_COPY, therapistId, postedAt });
      return done(
        '日記 ' + diaryId + ' は、フクエスで書いて駅ちかへ送った日記の写しとみなして取り込まなかった（このセラピストは ' +
          String(firstAt) + ' からフクエスで書いている）' +
          (err ? '。★ 記録を残せなかった: ' + err.slice(0, 80) : ''),
      );
    }
  }

  // ④ 写真（★ 取れなくても本文は入れる）
  let images: string[] = [];
  let imageNote = '写真なし';
  if (!detail.imageUrl) console.warn('[diary] 写真のURLが見つからない', params.salonId, diaryId, (detail.problems ?? []).join(' / '));
  if (detail.imageUrl) {
    const img = await fetchDiaryImage(detail.imageUrl, therapistId, diaryId);
    imageNote = img.note;
    if (img.publicUrl) images = [img.publicUrl];
  }

  // ⑤ 日記そのもの
  const title = (detail.title ?? '').slice(0, DIARY_MAX_TITLE_LEN) || null;
  const content = detail.bodyText.slice(0, DIARY_MAX_CONTENT_LEN);
  const { data: inserted, error: insErr } = await supabase
    .from('diary_posts')
    .insert({
      therapist_id: therapistId,
      salon_id: params.salonId,
      images,
      title,
      content,
      // ★★ 並び順は【駅ちかに載った日時】にそろえる。★ 取り込んだ日時で並べると、
      //   初回の40日ぶんを流した日に、40日ぶんが全部「今日」の日記として並んでしまう。
      ...(postedAt ? { created_at: postedAt } : {}),
    })
    .select('id')
    .single();
  if (insErr) {
    // ★★ 記録は残さない。★ 入っていないのに「取り込んだ」と書くと、二度と取りに行かなくなる
    return done('★ 日記 ' + diaryId + ' を保存できなかった（次の周でもう一度）: ' + insErr.message.slice(0, 80));
  }

  const diaryPostId = String((inserted as { id: string }).id);
  const err = await markDiary(params, {
    diaryId,
    status: 'imported',
    therapistId,
    diaryPostId,
    postedAt,
  });
  if (err) {
    // ★★★ 日記は入ったが記録が残らなかった＝次の周でもう1件入る（二重）。★ 黙らない
    console.error('[diary] 取り込みの記録を残せなかった', params.salonId, diaryId, err);
  }

  // ⑥ ★★★ 第1853便（カッキーさん）: 移行期間に取り込んだ日記（＝まだ駅ちかで書いている方）を、取り込み元以外の駅ちかの枠（B・C…）へも送る。
  //   ★ ベンリーの写メ日記転送をやめた店だけ（lib/diarySource.ts の DIARY_IMPORT_FORWARD_SALON_IDS）。
  //   ★ 遡り（初回の40日ぶん）では送らない・駅ちかに載ってから6時間より古いものも送らない（古い日記を一斉に出さない）。
  //   ★ 記録が残らなかったとき（err）は送らない（次の周で同じ日記がもう1件入ったときに二重に送らない）。
  //   ★ 失敗しても取り込みそのものは成立させる（例外を外へ出さない）。
  let fwdNote = '';
  const postedMs = postedAt ? Date.parse(postedAt) : NaN;
  if (
    !err && ctx.diaryMixedSince && params.provider === 'ekichika' && !ctx.diaryBackfill && !ctx.diarySince &&
    forwardsImportedDiary(params.salonId) && Number.isFinite(postedMs) && Date.now() - postedMs <= DIARY_IMPORT_FORWARD_MAX_AGE_MS
  ) {
    try {
      const { forwardDiary } = await import('@/app/lib/diary/forwardDiary');
      const fr = await forwardDiary(diaryPostId, true, { importedFrom: { provider: 'ekichika', slot: params.slot } });
      const sent = fr.宛先.filter((t) => t.status === 'sent:imported').map((t) => '枠' + String(t.枠 ?? '?'));
      const ng = fr.宛先.filter((t) => t.status.startsWith('failed'));
      fwdNote = '。ほかの駅ちかの枠へ: ' + (sent.length ? sent.join('・') + ' に送った' : '送り先なし') + (ng.length ? '（' + ng.length + '件 送れなかった）' : '');
    } catch (e) {
      console.error('[diary] 取り込んだ日記をほかの枠へ送れなかった', params.salonId, diaryPostId, e instanceof Error ? e.message : 'unknown');
      fwdNote = '。★ ほかの駅ちかの枠へ送れなかった';
    }
  }

  return done(
    '日記 ' + diaryId + ' を取り込んだ（' + imageNote + '）' + fwdNote +
      (err ? '。★★ 記録を残せなかった（次の周で二重になるおそれ）: ' + err.slice(0, 80) : ''),
    [
      {
        event: 'read_diary_detail',
        outcome: 'ok',
        summary: '駅ちかの写メ日記を1件フクエスに取り込みました',
        // ★ 第902便: 写真が付かなかった理由を記録に残す（★ SQL で salon_media_audit を見れば分かる）
        detail: {
          hasImage: images.length > 0, imported: true, flowId: ctx.flowId, diaryId,
          ...(images.length === 0
            ? { imageNote, imageUrl: detail.imageUrl ?? null, problems: (detail.problems ?? []).slice(0, 5).join(' / ').slice(0, 300) }
            : {}),
        },
      },
    ],
  );
}

/** 初回の遡りを始めるときの文脈（★ 呼び出し側が使う）。 */
export function diaryBackfillContext(input: {
  since: string;
  maxPages?: number;
  /** ★ 第897便 */
  until?: string | null;
  backfill?: boolean;
}): Pick<RelayFlowContext, 'diarySince' | 'diaryPagesLeft' | 'diaryUntil' | 'diaryBackfill'> {
  const n = Number(input.maxPages);
  return {
    ...(input.until ? { diaryUntil: input.until } : {}),
    ...(input.backfill ? { diaryBackfill: true } : {}),
    diarySince: input.since,
    diaryPagesLeft: Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), DIARY_MAX_PAGES) : DIARY_MAX_PAGES,
  };
}

// ────────────────────── エステ魂の写メ日記（第133便・2026-09-04） ──────────────────────

/**
 * ★ 何件ぶんの日記を見に行くか。★ 店ぶんまとめて新しい順に読む。
 *   ★ ここを無制限にすると、日記の多い店で毎周ずっしり読むことになる。
 */
const DIARY_SCAN_LIMIT = 200;

/**
 * ★★★ 自動で選ぶときの上限（日）。★ 古い記事を今日の日付で出さない。
 *   ★ 連携を始めた日に、何年も前の日記が本人のアカウントから出たら事故。
 *   ★★ 運営の口が diaryId を名指ししたときは【この上限を通さない】（人が選んだものなので）。
 */
const DIARY_MAX_AGE_DAYS = 14;

/**
 * ★ 第1941便: 写メNote（lib/esutamaNote.ts）。魂セラピスト一覧を読んだあと、決めた1件を送る相手を確かめて token 発行の段を積む。
 *   ★ 本人の了承は見ない（カッキーさんの決定 2026-11-11）。見るのは「名簿が結びついている」「エステ魂で魂セラピストを始めている（一覧に居る）」だけ。
 *   ★★★ 代理ログインに入る【前】に「次の番号」を進める（投稿は消せない。結果が分からなくても同じ行を二度送らない）。
 */
async function planEsutamaNote(
  params: { salonId: number; provider: string; slot: number },
  mediaRows: Array<{ castId: string; name: string; state: string }>,
  ctk: string | null,
  ctx: RelayFlowContext,
): Promise<{ audits: FlowAudit[]; note: string; next?: FlowNextRequest }> {
  const n = ctx.esutamaNote;
  const flowId = ctx.flowId;
  const stopped = (reason: string, summary: string, extra?: Record<string, unknown>): { audits: FlowAudit[]; note: string } => ({
    audits: [{ event: 'push_diary', outcome: 'stopped', summary: '写メNote: ' + summary, detail: { reason, kind: 'esutama_note', flowId, ...(extra ?? {}) } }],
    note: '写メNote を送らない: ' + summary,
  });
  if (!n) return stopped('no_note', '送る内容がありません');
  const supabase = createServiceClient();
  // ★ その行のせいで送れないとき（セラピストが居ない・結びが無い・始めていない）は次の行へ進める（同じ行で毎回止まって、ほかの行まで出なくなるのを避ける）
  const skipRow = async (r: { audits: FlowAudit[]; note: string }) => {
    await supabase.from('conecf_esutama_notes').update({ next_index: n.nextIndex }).eq('salon_id', params.salonId);
    return { ...r, note: r.note + '（次の回は ' + (n.nextIndex + 1) + '件目から）' };
  };
  const { data: th } = await supabase.from('therapists').select('id, name, salon_id, profile_image_url, profile_images').eq('id', n.therapistId).maybeSingle();
  if (!th || Number(th.salon_id) !== params.salonId) return skipRow(stopped('therapist_not_found', 'セラピストが見つかりません（' + (n.index + 1) + '件目）', { therapistId: n.therapistId }));
  const fukuesName = String(th.name ?? '');
  const { maps, error: castErr } = await loadCastIds(supabase, { therapists: [{ id: n.therapistId }], provider: params.provider, slot: params.slot });
  if (castErr) return stopped('cast_ids_read_failed', '名簿の結びを読めませんでした');
  const castId = maps.castIdOf.get(n.therapistId) ?? null;
  if (!castId) return skipRow(stopped('no_cast_id', fukuesName + 'さんがエステ魂の名簿と結びついていません（セラピスト一覧の「エステ魂」で結んでください）', { therapistId: n.therapistId }));
  const media = mediaRows.find((r) => r.castId === castId);
  if (!media) return skipRow(stopped('not_started', fukuesName + 'さんはエステ魂で魂セラピストを始めていないため、代理ログインできません', { therapistId: n.therapistId, castId }));
  if (!ctk) return stopped('no_ctk', 'エステ魂の一覧ページを正しく読めなかったため、送りませんでした（次の回でもう一度試します）');
  // ★★★ 次の番号を先に進める（書けなければ送らない＝同じ行を二度送らない）
  const { error: advErr } = await supabase.from('conecf_esutama_notes')
    .update({ next_index: n.nextIndex }).eq('salon_id', params.salonId);
  if (advErr) return stopped('advance_failed', '次の番号を書けなかったため、送りませんでした');
  // ★ 第1942便（カッキーさん「ベンリーのは写真つきなのに」）: 行に画像が無いときは、そのセラピストのプロフィール写真から1枚を付ける（毎回ちがう1枚）。
  //   ★ ベンリーは画像の欄が空でも写真つきで載っていた（エステ魂のアルバムから選んでいると思われる）。こちらはフクエスのプロフィール写真を使う
  const profileUrls = [...new Set([
    ...(Array.isArray(th.profile_images) ? (th.profile_images as unknown[]) : []),
    th.profile_image_url,
  ].filter((u): u is string => typeof u === 'string' && u.length > 0))];
  const fromProfile = n.images.length === 0 && profileUrls.length > 0;
  const photoPick = pickEsutamaDiaryPhotoUrls(
    fromProfile
      ? [profileUrls[Math.floor(Math.random() * profileUrls.length)]]
      : n.images.map((p) => supabase.storage.from('salon-images').getPublicUrl(p).data.publicUrl),
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
  );
  // ★ 第2036便: 送れたあと、同じ内容の前の写メNote を消すか（店ごとの ON/OFF）。★ 列が無い（SQL 前）・読めないときは消さない
  const { data: dd, error: ddErr } = await supabase.from('conecf_esutama_notes').select('dedupe').eq('salon_id', params.salonId).maybeSingle();
  const dedupe = !ddErr && (dd as { dedupe?: unknown } | null)?.dedupe === true;
  const nextCtx: RelayFlowContext = {
    ...ctx,
    esutamaNoteDedupe: dedupe,
    esutamaDiaryCastId: castId,
    esutamaDiaryCastName: media.name || fukuesName,
    // ★ 第1943便: 半角の「<」はエステ魂で「&lt;」と文字のまま出てしまう（11/11 12:26 みあさんの題名）→ 全角の「＜」にして送る
    esutamaDiaryDraft: { title: n.title.replace(/</g, '＜'), content: n.body.replace(/</g, '＜'), categoryId: n.categoryId },
    esutamaDiaryPhotoUrls: photoPick.urls.length > 0 ? photoPick.urls : undefined,
    esutamaDiaryPhotoSkipped: photoPick.skipped > 0 ? photoPick.skipped : undefined,
    esutamaDiaryPhotoCount: undefined,
    esutamaDiaryPhotoRetried: undefined,
  };
  const step = buildEsutamaDiaryTokenStep(nextCtx, castId, ctk);
  return {
    audits: [{
      event: 'plan_diary', outcome: 'ok',
      summary: '写メNote: ' + (n.index + 1) + '件目「' + n.title.slice(0, 30) + '」を ' + (media.name || fukuesName) + 'さんの名前で送ります',
      detail: { kind: 'esutama_note', index: n.index, therapistId: n.therapistId, castId, photos: photoPick.urls.length, fromProfile, flowId },
    }],
    note: '写メNote ' + (n.index + 1) + '件目を ' + (media.name || fukuesName) + 'さんへ送ります' + (photoPick.urls.length > 0 ? '（写真' + photoPick.urls.length + '枚' + (fromProfile ? '・プロフィール写真から' : '') + '）' : ''),
    next: { purpose: step.purpose, method: step.method, url: step.url, headers: step.headers, body: step.body, context: nextCtx },
  };
}

/**
 * ★★★ 誰のどの日記をエステ魂へ送るかを決める（第133便）。
 *
 * ★ 判断そのものは src/lib/esutamaDiaryPlan.ts（純粋関数）が持つ。
 *   ここは DB から材料を集めて渡し、決まったことを実行するだけ。
 *
 * ★★★ diary_dryrun … ここで終わり。**代理ログインもしない・1文字も書かない。**
 * ★★★ diary_push   … **1人だけ。** ★ 送る前に印を立て、token 発行の段を積む。
 */
async function planEsutamaDiary(
  params: { salonId: number; provider: string; slot: number },
  mediaRows: Array<{ castId: string; name: string; state: string }>,
  ctk: string | null,
  ctx: RelayFlowContext,
): Promise<{ audits: FlowAudit[]; note: string; next?: FlowNextRequest }> {
  const flowId = ctx.flowId;
  const supabase = createServiceClient();
  // ★ 実弾は2つ: 運営が相手を名指しする diary_push と、周が自動で1件選ぶ diary_auto
  const auto = ctx.intent === 'diary_auto';
  const push = ctx.intent === 'diary_push' || auto;

  // ★ 読めなかったことを「0件」と見せない（引き継ぎメモ 3-5）。★ 必ず理由を返す
  const fail = (reason: string, note: string): { audits: FlowAudit[]; note: string } => ({
    audits: [{
      event: 'plan_diary', outcome: 'failed',
      summary: 'お送りする写メ日記を確認できませんでした（' + note + '）',
      detail: { reason, flowId },
    }],
    note,
  });

  // ⓪ ★★★ 店舗の関門。★ **正本がフクエスの店舗にしか送らない**（第133-3便）
  //   ★ link_mode='none' だけに頼らない。★ 画面で 'write' に変えられたら素通りしてしまう。
  //   ★★ 取り込んだ日記を送り返すと、ベンリー経由の記事と2本並ぶ。★ しかも消せない。
  const { data: salon, error: salonErr } = await supabase
    .from('salons')
    .select('diary_source')
    .eq('id', params.salonId)
    .maybeSingle();
  if (salonErr || !salon) return fail('salon_read_failed', '店舗を読めなかった: ' + (salonErr?.message ?? 'not found'));
  const gate = checkSalonDiarySource(salon.diary_source as string | null);
  if (!gate.ok) {
    return {
      audits: [{
        event: 'plan_diary', outcome: 'stopped',
        summary: gate.message,
        detail: { reason: 'diary_source_not_fukues', source: String(salon.diary_source ?? ''), flowId },
      }],
      note: '★ ' + gate.message,
    };
  }

  // ① 在籍
  const { data: therapists, error: thErr } = await supabase
    .from('therapists')
    .select('id, name, import_cast_id')
    .eq('salon_id', params.salonId)
    .eq('is_active', true)
    .order('id', { ascending: true });
  if (thErr) return fail('therapists_read_failed', 'セラピストを読めなかった: ' + thErr.message);
  const trows = (therapists ?? []) as Array<{ id: number; name: string | null; import_cast_id?: string | null }>;
  const ids = trows.map((t) => t.id);

  // ② 名簿の結び（therapist_media_ids）。★ 名前では突き合わせない
  const { maps, error: castErr } = await loadCastIds(supabase, {
    therapists: trows, provider: params.provider, slot: params.slot,
  });
  if (castErr) return fail('cast_ids_read_failed', '名簿の結びを読めなかった: ' + castErr);

  // ③ 了承（★ 読めなかったら「全員未確認」にしない。止める）
  const consentOf = new Map<number, string>();
  if (ids.length > 0) {
    const { data: cs, error: csErr } = await supabase
      .from('therapist_media_consent')
      .select('therapist_id, state')
      .eq('provider', params.provider)
      .eq('kind', 'diary')
      .in('therapist_id', ids);
    if (csErr) return fail('consent_read_failed', '了承の記録を読めなかった: ' + csErr.message);
    for (const r of (cs ?? []) as Array<{ therapist_id: number; state: string | null }>) {
      consentOf.set(Number(r.therapist_id), String(r.state ?? 'unknown'));
    }
  }

  // ④ 日記（新しい順）
  type DiaryRow = { id: string; therapist_id: number; created_at: string | null };
  let diaries: DiaryRow[] = [];
  if (ids.length > 0) {
    const { data: dp, error: dErr } = await supabase
      .from('diary_posts')
      .select('id, therapist_id, created_at')
      .in('therapist_id', ids)
      .order('created_at', { ascending: false })
      .limit(DIARY_SCAN_LIMIT);
    if (dErr) return fail('diary_read_failed', '写メ日記を読めなかった: ' + dErr.message);
    diaries = ((dp ?? []) as Array<Record<string, unknown>>).map((r) => ({
      id: String(r['id']), therapist_id: Number(r['therapist_id']),
      created_at: (r['created_at'] as string | null) ?? null,
    }));
  }

  // ④-b ★★★ 他媒体から取り込んだ日記を外す（第138便・2026-09-04 に実際に転載してしまった）。
  //   ★ 店舗の設定（diary_source）だけでは足りない。★ 切り替えても過去の取り込みは残る。
  //   ★★ 出どころは【取り込みの記録】からしか分からない。★ 思い込みで通さない。
  let importedCount = 0;
  if (diaries.length > 0) {
    const { data: imp, error: impErr } = await supabase
      .from('salon_diary_imports')
      .select('diary_post_id')
      .in('diary_post_id', diaries.map((d) => d.id));
    // ★★★ 読めなければ止まる。★ 「取り込みではない」と決めつけて転載しない
    if (impErr) return fail('imports_read_failed', '取り込みの記録を読めなかった: ' + impErr.message);
    const importedIds = new Set(
      ((imp ?? []) as Array<{ diary_post_id: string | null }>)
        .map((r) => String(r.diary_post_id ?? '')).filter((x) => x.length > 0),
    );
    const before = diaries.length;
    diaries = excludeImportedDiaries(diaries, importedIds);
    importedCount = before - diaries.length;
  }

  // ⑤ 送った印（★ 第137便から【状態】と【試した回数】を持つ）
  //   ★ 「行がある＝もう送らない」ではない。★ failed は条件つきでもう一度試す
  const now = new Date();
  const sentSet = new Set<string>();      // ★ もう送らないもの
  const retrySet = new Map<string, number>(); // ★ 再挑戦するもの → 次の回数
  if (diaries.length > 0) {
    const { data: sent, error: sErr } = await supabase
      .from('diary_post_sent')
      .select('diary_id, state, attempts, updated_at')
      .eq('provider', params.provider)
      .eq('slot', params.slot)
      .in('diary_id', diaries.map((d) => d.id));
    // ★★★ 印を読めないまま送ると【二度送る】。★ 読めなければ必ず止まる
    if (sErr) return fail('sent_read_failed', '送った印を読めなかった: ' + sErr.message);
    for (const r of (sent ?? []) as Array<{ diary_id: string; state: string; attempts: number; updated_at: string | null }>) {
      const v = decideDiaryRetry({ state: r.state, attempts: r.attempts, updatedAt: r.updated_at }, now);
      if (v.send) retrySet.set(String(r.diary_id), v.attempts);
      else sentSet.add(String(r.diary_id));
    }
  }

  // ⑥ 材料をまとめる
  const cutoff = Date.now() - DIARY_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
  const named = String(ctx.esutamaDiaryPostId ?? '').trim();
  const candidates: DiaryCandidate[] = trows.map((t) => {
    const mine = diaries.filter((d) => d.therapist_id === t.id);
    const unsentAll = mine.filter((d) => !sentSet.has(d.id));
    const inWindow = (d: DiaryRow) =>
      // ★ 名指しされた1件は上限を通さない（人が選んだもの）。★ それ以外は新しいものだけ
      d.id === named || (d.created_at ? Date.parse(d.created_at) >= cutoff : false);
    const unsent = unsentAll.filter(inWindow).map((d) => d.id);
    // ★★ 名指しがあれば必ず先頭へ（★ 「一番新しい」より人の指定を優先する）
    const ordered = named && unsent.includes(named) ? [named, ...unsent.filter((x) => x !== named)] : unsent;
    return {
      therapistId: t.id,
      name: String(t.name ?? ''),
      consent: toConsentState(consentOf.get(t.id)),
      castId: maps.castIdOf.get(t.id) ?? null,
      unsentDiaryIds: ordered,
      // ★★★ 「送った」と「古いだけ」を分ける（第134便）。★ 1通も送っていないのに送信済みと言わない
      hasOlderUnsent: unsentAll.some((d) => !inWindow(d)),
      hasAnyDiary: mine.length > 0,
    };
  });

  const rows = planEsutamaDiaries({
    candidates,
    activeCastIds: mediaRows.map((r) => r.castId),
    listRead: true,
  });
  const tally = tallyDiaryPlan(rows);
  const summary = diaryPlanSummary(tally);

  const planAudit: FlowAudit = {
    event: 'plan_diary',
    outcome: 'ok',
    summary,
    detail: {
      people: tally.母数, sendable: tally.送れる, sent: tally.送信済み, noDiary: tally.日記がまだ,
      tooOld: tally.古い日記のみ,
      notAgreed: tally.了承なし, notStarted: tally.未開始, accountUnknown: tally.利用状況が不明,
      noCastId: tally.名簿未結び, active: mediaRows.length, hasCtk: !!ctk,
      // ★ 取り込んだ日記を何件外したか。★ 黙って外さない
      importedExcluded: importedCount, flowId,
    },
  };

  // ★★★ 下見はここで終わり。★ エステ魂へ何も飛ばない
  if (!push) return { audits: [planAudit], note: summary + '（★ 下見なので何も送っていません）' };

  // ────── ここから実弾（1人だけ）──────

  // ★★★ 自動のときは【送れる人の先頭1人】を選ぶ（第137便）。
  //   ★ 相手を決めるのに要る材料（了承・結び・利用状況・未送信）が全部そろっているのはここだけ。
  //   ★★ それでも **1回のフローで送るのは1件だけ**。★ 「全員に送る」は作らない。
  const autoRow = auto ? rows.find((r) => r.ok) : undefined;
  if (auto && !autoRow) {
    // ★ 送るものが無いのは【正常】。★ 故障として数えない
    return { audits: [planAudit], note: summary + '（★ いま送れるものはありません）' };
  }
  const wantId = auto ? Number(autoRow?.therapistId ?? 0) : Number(ctx.esutamaDiaryTherapistId ?? 0);
  // ★★★ 相手が指定されていなければ何もしない。★ 「全員に送る」を作らない
  if (!Number.isFinite(wantId) || wantId <= 0) {
    return {
      audits: [planAudit, {
        event: 'push_diary', outcome: 'stopped',
        summary: 'お送りする方が指定されていないため、1通も送りませんでした',
        detail: { reason: 'no_target', flowId },
      }],
      note: summary + ' → ★ 相手が指定されていないので送らない',
    };
  }
  const picked = pickOneToSend(rows, wantId);
  if (!picked.ok) {
    return {
      audits: [planAudit, {
        event: 'push_diary', outcome: 'stopped',
        summary: picked.message, detail: { reason: 'not_sendable', therapistId: wantId, flowId },
      }],
      note: summary + ' → 送らない: ' + picked.message,
    };
  }
  // ★★ ctk が無いと token 発行 POST を組めない。★ 空で投げない
  if (!ctk) {
    return {
      audits: [planAudit, {
        event: 'push_diary', outcome: 'stopped',
        summary: 'エステ魂の一覧ページを正しく読めなかったため、送りませんでした（次の回でもう一度試します）',   // ★ 第1294便: 「ctk」は内部の言葉
        detail: { reason: 'no_ctk', therapistId: wantId, flowId },
      }],
      note: summary + ' → ctk が無いので送らない',
    };
  }

  const row = picked.row;
  const diaryId = String(row.diaryId);
  const castId = String(row.castId ?? '');
  // ★★★ 突き合わせに使う名前は【エステ魂側の名前】（第134便・2026-09-04）。
  //   ★ 2026-09-04 の1通目がここで止まった: フクエスは「サラ」、エステ魂は「さら」。
  //   ★★ 見たいのは「頼んだ番号の人に入れたか」。★ 比べる相手は**媒体が名乗っている名前**。
  //   ★ 一覧に無ければフクエス側の名前で代用する（★ そのときは一致しない可能性が高い）。
  const mediaName = mediaRows.find((r) => r.castId === castId)?.name ?? '';
  const matchName = mediaName || row.name;

  // ⑦ 送る中身を読む
  const { data: dp, error: dpErr } = await supabase
    .from('diary_posts')
    .select('id, therapist_id, title, content, images')
    .eq('id', diaryId)
    .maybeSingle();
  if (dpErr || !dp) {
    return {
      audits: [planAudit, {
        event: 'push_diary', outcome: 'failed',
        summary: '送る写メ日記を読めませんでした', detail: { reason: 'draft_read_failed', therapistId: wantId, flowId },
      }],
      note: summary + ' → 日記を読めなかった',
    };
  }
  // ★★★ 取り違え防止。★ 指定された日記が【その人のもの】であることを必ず確かめる
  if (Number(dp.therapist_id) !== row.therapistId) {
    return {
      audits: [planAudit, {
        event: 'push_diary', outcome: 'stopped',
        summary: '指定された写メ日記が、この方のものではないため送りませんでした',
        detail: { reason: 'therapist_mismatch', therapistId: wantId, flowId },
      }],
      note: summary + ' → 日記の持ち主が違う',
    };
  }
  const title = String((dp.title as string | null) ?? '').trim();
  const content = String((dp.content as string | null) ?? '').trim();
  const images = ((dp.images as string[] | null) ?? []).filter(Boolean).length;
  // ★★★ 第1284便: 付ける写真の【場所】を決める（先頭から3枚まで・フクエスの保管庫の公開 URL だけ）。
  //   ★ 中身はここでは取りに行かない。投稿の段を積む直前に取ってきて整える（attachDiaryPhotosToStep）。
  const photoPick = pickEsutamaDiaryPhotoUrls(dp.images, process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
  // ★ 空の記事を本人のアカウントから出さない（★ 純粋関数側でも見ているが、ここで先に止める）
  if (content.length === 0) {
    return {
      audits: [planAudit, {
        event: 'push_diary', outcome: 'stopped',
        summary: '本文が空のため送りませんでした', detail: { reason: 'empty_content', therapistId: wantId, flowId },
      }],
      note: summary + ' → 本文が空なので送らない',
    };
  }

  // ⑧ ★★★ 送る【前】に印を立てる。★ DB が二度送りを弾く（第132便・第137便で状態つきに）
  //   ★ 行が無ければ insert。★ 行があるのは【前回失敗した】ぶんだけ（retrySet に入っている）。
  //   ★★ そのときは **state='failed' の行だけを狙った条件つき update** にする。
  //     ★ upsert にしない。★ upsert だと「送れた行」まで上書きして二度送りが通ってしまう。
  //     ★ 条件つき update なら、同時に別の周が動いても DB がどちらか一方しか通さない。
  const retryAttempts = retrySet.get(diaryId);
  let marked = false;
  let markProblem = '';
  if (retryAttempts === undefined) {
    const { error: insErr } = await supabase.from('diary_post_sent').insert({
      diary_id: diaryId,
      provider: params.provider,
      slot: params.slot,
      therapist_id: row.therapistId,
      external_cast_id: castId,
      state: 'pending',
      attempts: 1,
      updated_at: now.toISOString(),
    });
    if (insErr) {
      const dup = String((insErr as { code?: string }).code ?? '') === '23505';
      markProblem = dup ? 'already_sent' : 'mark_failed';
      if (!dup) markProblem = 'mark_failed:' + insErr.message;
    } else marked = true;
  } else {
    const { data: upd, error: updErr } = await supabase
      .from('diary_post_sent')
      .update({ state: 'pending', attempts: retryAttempts, updated_at: now.toISOString(), therapist_id: row.therapistId, external_cast_id: castId })
      .eq('diary_id', diaryId).eq('provider', params.provider).eq('slot', params.slot)
      // ★★★ ここが要。★ 失敗した行だけを動かす。★ 送れた行・判定できない行には触れない
      .eq('state', 'failed')
      .lt('attempts', MAX_DIARY_ATTEMPTS)
      .select('diary_id');
    if (updErr) markProblem = 'mark_failed:' + updErr.message;
    else if (!upd || upd.length === 0) markProblem = 'already_sent';
    else marked = true;
  }
  if (!marked) {
    const dup = markProblem === 'already_sent';
    return {
      audits: [planAudit, {
        event: dup ? 'push_diary' : 'diary_mark_set',
        outcome: 'stopped',
        summary: dup
          ? 'この写メ日記はすでにお送りしているため、送りませんでした'
          : '二度送りを防ぐ印を付けられなかったため、送りませんでした',
        detail: { reason: dup ? 'already_sent' : 'mark_failed', therapistId: wantId, flowId },
      }],
      note: summary + (dup ? ' → もう送ってある' : ' → 印を立てられなかった: ' + markProblem),
    };
  }

  const markAudit: FlowAudit = {
    event: 'diary_mark_set', outcome: 'ok',
    summary: row.name + 'さんの写メ日記に、二度送りを防ぐ印を付けました',
    // ★ 名前が食い違っていることを記録に残す（★ 突き合わせで落ちたときの手がかり）
    detail: {
      therapistId: row.therapistId, castId, flowId,
      fukuesName: row.name, mediaName: mediaName || null,
      sameName: mediaName === row.name,
    },
  };

  // ⑨ token 発行の段を積む。★ ここから相手に状態を作らせる
  const nextCtx: RelayFlowContext = {
    ...ctx,
    esutamaDiaryCastId: castId,
    esutamaDiaryCastName: matchName,
    esutamaDiaryPostId: diaryId,
    esutamaDiaryDraft: { title, content },
    esutamaDiaryMarked: true,
    // ★ 第1284便: 写真の場所（中身は持ち回らない）。★ 前の回の残りを持ち越さない
    esutamaDiaryPhotoUrls: photoPick.urls.length > 0 ? photoPick.urls : undefined,
    esutamaDiaryPhotoSkipped: photoPick.skipped > 0 ? photoPick.skipped : undefined,
    esutamaDiaryPhotoCount: undefined,
    esutamaDiaryPhotoRetried: undefined,
  };
  const step = buildEsutamaDiaryTokenStep(nextCtx, castId, ctk);

  return {
    audits: [planAudit, markAudit],
    note: summary + ' → ' + row.name + 'さんへ1件だけ送ります'
      // ★ 第1284便: 写真も付ける（3枚まで）。★ 付けない写真があれば、黙って落とさず書く
      + (photoPick.urls.length > 0 ? '（写真' + photoPick.urls.length + '枚を付けます）' : '')
      + (images > photoPick.urls.length ? '（★ 写真' + (images - photoPick.urls.length) + '枚は付けません: 3枚まで・フクエスの保管庫の写真だけ）' : ''),
    next: { purpose: step.purpose, method: step.method, url: step.url, headers: step.headers, body: step.body, context: nextCtx },
  };
}

/**
 * ★★★ 第1284便（2026-10-07）: エステ魂の写メ日記に付ける写真を1枚、取ってきて整える。
 *   ★ 形は実物の画面と同じ: 714×1112 の JPEG（品質 0.8）を "data:image/jpeg;base64,…" にする
 *     （決まりと確かめ方は src/lib/esutamaDiaryPhoto.ts）。
 *   ★ 第1323便: どの写真も、中央で枠いっぱいに合わせて端を切る（エステ魂の標準の見え方。理由は esutamaDiaryPhotoFit）。
 *     それまでは、横長・正方形は切らずに白い余白を足していた（上下に白い帯が出た）。
 *   ★ 大きすぎるときは品質を下げる。それでも収まらなければ、その1枚は付けない（理由を返す）。
 *   ★ 取りに行くのはフクエスの保管庫の公開 URL だけ（選ぶ段 pickEsutamaDiaryPhotoUrls で絞ってある）。
 */
async function prepareEsutamaDiaryPhoto(url: string): Promise<{ dataUrl: string | null; note: string }> {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000), cache: 'no-store' });
  if (!res.ok) return { dataUrl: null, note: '写真を取れなかった（' + res.status + '）' };
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength === 0 || buf.byteLength > ESUTAMA_DIARY_SOURCE_MAX_BYTES) {
    return { dataUrl: null, note: '写真の大きさが想定外（' + buf.byteLength + 'バイト）' };
  }
  const sharp = (await import('sharp')).default;
  const meta = await sharp(buf).metadata();
  let w = Number(meta.width ?? 0), h = Number(meta.height ?? 0);
  // ★ スマホの写真は「回して見せる」印（EXIF の向き）が付いていることがある。5〜8 は縦横が入れ替わる
  if (Number(meta.orientation ?? 1) >= 5) [w, h] = [h, w];
  const fit = esutamaDiaryPhotoFit(w, h);
  const loss = esutamaDiaryCropLoss(w, h);
  for (const q of ESUTAMA_DIARY_PHOTO_QUALITIES) {
    const out = await sharp(buf).rotate()
      .resize({ width: ESUTAMA_DIARY_PHOTO_W, height: ESUTAMA_DIARY_PHOTO_H, fit, position: 'centre', background: { r: 255, g: 255, b: 255, alpha: 1 } })
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      // ★ ブラウザの canvas.toDataURL('image/jpeg') と同じ、ふつうの（プログレッシブでない）JPEG にする
      .jpeg({ quality: q, progressive: false, chromaSubsampling: '4:2:0' })
      .toBuffer();
    if (out.byteLength <= ESUTAMA_DIARY_PHOTO_MAX_BYTES) {
      return {
        dataUrl: esutamaDiaryPhotoDataUrl(out.toString('base64')),
        note: w + '×' + h + ' → ' + '枠に合わせて切った' + (loss === null ? '' : '（約' + Math.round(loss * 100) + '%）') + '・品質' + q + '・' + Math.round(out.byteLength / 1024) + 'KB',
      };
    }
  }
  return { dataUrl: null, note: '写真を小さくし切れなかった（' + w + '×' + h + '）' };
}

/**
 * ★★★ 第1284便: 積む直前の投稿の段に、写真を載せる。
 *   ★ ここで何が起きても、段は必ず返す（★ 落ちたら文章だけの段のまま）。★ 写真のせいで日記を止めない。
 *   ★ 付けられなかった枚数は文脈に残す（送ったあとの記録の1行に「◯枚は付けられませんでした」と出る）。
 */
async function attachDiaryPhotosToStep(step: FlowNextRequest): Promise<{ step: FlowNextRequest; note: string }> {
  const ctx = step.context;
  const urls = (ctx.esutamaDiaryPhotoUrls ?? []).slice(0, ESUTAMA_DIARY_PHOTO_MAX);
  if (urls.length === 0 || ctx.esutamaDiaryPhotoRetried === true) return { step, note: '' };
  const before = Number(ctx.esutamaDiaryPhotoSkipped ?? 0);
  try {
    const photos: string[] = [];
    const notes: string[] = [];
    let failed = 0;
    for (const url of urls) {
      try {
        const r = await prepareEsutamaDiaryPhoto(url);
        if (r.dataUrl) photos.push(r.dataUrl); else failed += 1;
        notes.push(r.note);
      } catch (e) {
        failed += 1;
        notes.push('写真を用意できなかった: ' + String(e instanceof Error ? e.message : e).slice(0, 60));
      }
    }
    const a = attachEsutamaDiaryPhotos(step, photos, { skipped: before + failed });
    return {
      step: a.step,
      note: '写真 ' + a.photoCount + '枚を付けた（' + notes.join(' ／ ') + '）'
        + (a.droppedForSize > 0 ? '。★ 本文が大きくなりすぎるため ' + a.droppedForSize + '枚を外した' : ''),
    };
  } catch (e) {
    console.error('[relay] 写メ日記の写真を載せられなかった（文章だけで送る）', e instanceof Error ? e.message : 'unknown');
    return {
      step: { ...step, context: { ...ctx, esutamaDiaryPhotoCount: 0, esutamaDiaryPhotoSkipped: before + urls.length } },
      note: '★ 写真を載せられなかった（文章だけで送る）',
    };
  }
}

/**
 * ★★★ 流れが終わったので、送った印の【状態】を決める（第137便）。
 *
 * ★ 印は送る【前】に 'pending' で立ててある（消せない相手に二度送らないため・第132便）。
 * ★★ 第136便までは「送れなければ【消す】」だった。★ 手で1発ずつ撃つ間はそれでよかった。
 *   ★★★ 自動の周を回すと、消した瞬間に次の周がまた送る＝**同じ日記を永遠に送り続ける**。
 *   → 消さずに 'failed' として残し、**試した回数**を覚える（esutamaDiaryRetry が やめどきを決める）。
 *
 * ★★★ 判定が文脈に無い＝POST まで届かなかった＝何も送っていない → 'failed'（再挑戦する）。
 */
async function settleDiaryMark(
  params: { salonId: number; provider: string; slot: number },
  ctx: RelayFlowContext,
  note: string,
): Promise<{ audits: FlowAudit[]; note: string }> {
  const diaryId = String(ctx.esutamaDiaryPostId ?? '').trim();
  if (!diaryId) return { audits: [], note: '' };
  // ★ 'sent' 以外は、まだ載っていない。★ rejected はやり直す・unknown はやり直さない
  const verdict = ctx.esutamaDiaryVerdict ?? 'rejected';
  const state = verdict === 'sent' ? 'sent' : verdict === 'unknown' ? 'unknown' : 'failed';
  const supabase = createServiceClient();
  const { error } = await supabase
    .from('diary_post_sent')
    .update({
      state,
      updated_at: new Date().toISOString(),
      // ★ 人が読む文。★ 秘密は入らない（note は店舗様向けの日本語）
      last_error: state === 'sent' ? null : note.slice(0, 300),
    })
    .eq('diary_id', diaryId)
    .eq('provider', params.provider)
    .eq('slot', params.slot);
  if (error) {
    // ★★★ 黙らせない。★ 'pending' のまま残ると、その日記は二度と送られない
    return {
      audits: [{
        event: 'diary_mark_cleared', outcome: 'failed',
        summary: '送信の記録を更新できませんでした。この写メ日記は送信済みの扱いのままになります',
        detail: { reason: 'settle_failed', verdict, flowId: ctx.flowId },
      }],
      note: '★ 印の状態を更新できなかった: ' + error.message,
    };
  }
  if (state === 'sent') {
    return {
      audits: [{
        event: 'diary_mark_set', outcome: 'ok',
        summary: 'お送りしたことを記録しました（同じ日記は二度送りません）',
        detail: { verdict, flowId: ctx.flowId },
      }],
      note: '印を「送った」にした',
    };
  }
  if (state === 'unknown') {
    return {
      audits: [{
        event: 'diary_mark_set', outcome: 'stopped',
        summary: '受け取られたか判定できないため、この写メ日記は送信済みとして扱います（媒体側でご確認ください）',
        detail: { verdict, flowId: ctx.flowId },
      }],
      note: '印を「判定できない」にした（★ 二度は送りません）',
    };
  }
  return {
    audits: [{
      event: 'diary_mark_cleared', outcome: 'ok',
      summary: '送れなかったため、あとでもう一度お送りします',
      detail: { verdict, flowId: ctx.flowId },
    }],
    note: '印を「送れていない」にした（★ しばらく置いて再挑戦します）',
  };
}

/**
 * ★★★ 周を回す【前】に、DB だけで「送るものがあるか」を確かめる（第140便・2026-09-04）。
 *
 * ★★ なぜ要るか（2026-09-04 に実際に起きた）
 *   周が5分ごとに、送るものが無くてもエステ魂へログインし、一覧を読み、
 *   「送れる 0名」を記録に2行積んでいた。
 *     ・1日 576行。★ 画面の「直近50件」が2時間で埋まる
 *       → 駅ちかの取り込みや出勤の記録が押し流されて見えなくなる
 *     ・1日 288回、用も無いのに相手にログインする。★ 行儀が悪い
 *     ・Vercel のイベント／関数呼び出しも増える
 *
 * ★★★ **これは「絞り込み」であって「判定」ではない。**
 *   ★ 送ってよいかの判断は planEsutamaDiaries（純粋関数）のまま。★ 2か所に置かない。
 *   ★★ ここは【確実に0件のときだけ false を返す】保守的な見張り。
 *     ★ 相手の利用状況（魂セラピストを始めているか）は**見ない**（一覧が要るので）。
 *     ★ だから true でも「送れる」とは限らない。★ そのときはフローが正しく断る。
 *
 * ★ 定数（DIARY_MAX_AGE_DAYS / DIARY_SCAN_LIMIT）は planEsutamaDiary と同じものを使う。
 *   ★★ 別々に書くと必ず食い違う。★ 同じファイルに置いてあるのはそのため。
 */
export async function hasDiarySendCandidate(params: {
  salonId: number; provider: string; slot: number;
}): Promise<{ ok: true; count: number } | { ok: false; why: string }> {
  const supabase = createServiceClient();

  // ① 店舗の関門（★ 正本がフクエスでなければ、そもそも送らない）
  const { data: salon, error: salonErr } = await supabase
    .from('salons').select('diary_source').eq('id', params.salonId).maybeSingle();
  // ★ 読めなければ「無い」と決めつけない。★ 周に回してもらい、フロー側で正しく止める
  if (salonErr || !salon) return { ok: true, count: -1 };
  if (!checkSalonDiarySource(salon.diary_source as string | null).ok) {
    return { ok: false, why: '日記の正本がフクエスではありません' };
  }

  // ② 了承あり × 名簿の結びあり の人
  const { data: therapists, error: thErr } = await supabase
    .from('therapists').select('id, import_cast_id')
    .eq('salon_id', params.salonId).eq('is_active', true);
  if (thErr) return { ok: true, count: -1 };
  const trows = (therapists ?? []) as Array<{ id: number; import_cast_id?: string | null }>;
  if (trows.length === 0) return { ok: false, why: '在籍がいません' };

  const ids = trows.map((t) => t.id);
  const { data: cs, error: csErr } = await supabase
    .from('therapist_media_consent').select('therapist_id, state')
    .eq('provider', params.provider).eq('kind', 'diary').in('therapist_id', ids);
  if (csErr) return { ok: true, count: -1 };
  // ★★ 第2076便: ご本人の了承は見ない（在籍の全員が対象。読み取りは残す＝表が読めないときは今までどおり「分からない」）
  void cs;
  const agreed = new Set(ids);

  const { maps, error: castErr } = await loadCastIds(supabase, {
    therapists: trows, provider: params.provider, slot: params.slot,
  });
  if (castErr) return { ok: true, count: -1 };
  const linked = [...agreed].filter((id) => /^\d{1,12}$/.test(String(maps.castIdOf.get(id) ?? '').trim()));
  if (linked.length === 0) return { ok: false, why: '名簿が結びついている方がいません' };

  // ③ その人たちの、14日以内の日記
  const cutoffISO = new Date(Date.now() - DIARY_MAX_AGE_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { data: dp, error: dErr } = await supabase
    .from('diary_posts').select('id')
    .in('therapist_id', linked)
    .gte('created_at', cutoffISO)
    .order('created_at', { ascending: false })
    .limit(DIARY_SCAN_LIMIT);
  if (dErr) return { ok: true, count: -1 };
  let diaryIds = ((dp ?? []) as Array<{ id: string }>).map((r) => ({ id: String(r.id) }));
  if (diaryIds.length === 0) return { ok: false, why: '新しい写メ日記がありません' };

  // ④ ★★★ 取り込んだ日記は送らない（第138便）
  const { data: imp, error: impErr } = await supabase
    .from('salon_diary_imports').select('diary_post_id')
    .in('diary_post_id', diaryIds.map((d) => d.id));
  if (impErr) return { ok: true, count: -1 };
  diaryIds = excludeImportedDiaries(diaryIds, new Set(
    ((imp ?? []) as Array<{ diary_post_id: string | null }>)
      .map((r) => String(r.diary_post_id ?? '')).filter((x) => x.length > 0),
  ));
  if (diaryIds.length === 0) return { ok: false, why: 'フクエスで書かれた新しい写メ日記がありません' };

  // ⑤ 送った印（★ failed で再挑戦できるものは候補に残す）
  const { data: sent, error: sErr } = await supabase
    .from('diary_post_sent').select('diary_id, state, attempts, updated_at')
    .eq('provider', params.provider).eq('slot', params.slot)
    .in('diary_id', diaryIds.map((d) => d.id));
  if (sErr) return { ok: true, count: -1 };
  const now = new Date();
  const done = new Set<string>();
  for (const r of (sent ?? []) as Array<{ diary_id: string; state: string; attempts: number; updated_at: string | null }>) {
    const v = decideDiaryRetry({ state: r.state, attempts: r.attempts, updatedAt: r.updated_at }, now);
    if (!v.send) done.add(String(r.diary_id));
  }
  const left = diaryIds.filter((d) => !done.has(d.id)).length;
  if (left === 0) return { ok: false, why: '新しい写メ日記はすべてお送りしています' };

  return { ok: true, count: left };
}

// ────────────────────── 即セラ（第143便・2026-09-04） ──────────────────────

/**
 * ★★★ 誰の即セラをONにするかを決める（第143便）。
 *
 * ★ 判断そのものは src/lib/esutamaSokuseraTargets.ts（純粋関数）が持つ。
 *   ここは DB から材料を集めて渡し、決まった1人ぶんの段を積むだけ。
 *
 * ★★★ **1回のフローでONにするのは1人だけ。** ★ 「全員にまとめて」は作らない。
 *   ★ 相手のアカウントを触る操作なので、1人ずつ・確かめながら進む。
 */
async function planEsutamaSokusera(
  params: { salonId: number; provider: string; slot: number },
  mediaRows: Array<{ castId: string; name: string; state: string }>,
  ctk: string | null,
  ctx: RelayFlowContext,
): Promise<{ audits: FlowAudit[]; note: string; next?: FlowNextRequest }> {
  const flowId = ctx.flowId;
  const supabase = createServiceClient();
  const now = new Date();
  const auto = ctx.intent === 'sokusera_auto';

  const fail = (reason: string, note: string) => ({
    audits: [{
      event: 'read_sokusera' as const, outcome: 'failed' as const,
      summary: '即セラの対象を確認できませんでした（' + note + '）',
      detail: { reason, flowId },
    }],
    note,
  });

  // ① 在籍＋「今すぐ」の3枠（★ 列を引き忘れると静かに false になる。★ 全部引く）
  const { data: ths, error: thErr } = await supabase
    .from('therapists')
    .select('id, name, import_cast_id, is_available_now, available_until, is_available_now_cast, available_until_cast, is_available_now_import, available_until_import')
    .eq('salon_id', params.salonId)
    .eq('is_active', true)
    .order('id', { ascending: true });
  if (thErr) return fail('therapists_read_failed', 'セラピストを読めなかった: ' + thErr.message);
  const trows = (ths ?? []) as Array<Record<string, unknown>>;
  const ids = trows.map((t) => Number(t['id']));

  // ② 名簿の結び
  const { maps, error: castErr } = await loadCastIds(supabase, {
    therapists: trows.map((t) => ({ id: Number(t['id']), import_cast_id: (t['import_cast_id'] as string | null) ?? null })),
    provider: params.provider, slot: params.slot,
  });
  if (castErr) return fail('cast_ids_read_failed', '名簿の結びを読めなかった: ' + castErr);

  // ②' ★ 第408便: コネックエフ「送り先サイト」
  const seraOff = await loadConecfOff(supabase, params.salonId, params.provider, params.slot);
  if (seraOff.error) return fail('conecf_targets_read_failed', '送り先サイトを読めなかった: ' + seraOff.error);

  // ③ 了承（★ 写メ日記の了承を共用する・カッキーさんの判断 2026-09-04）
  const consentOf = new Map<number, string>();
  if (ids.length > 0) {
    const { data: cs, error: csErr } = await supabase
      .from('therapist_media_consent').select('therapist_id, state')
      .eq('provider', params.provider).eq('kind', 'diary').in('therapist_id', ids);
    // ★★ 読めなかったことを「全員未確認」と見せない
    if (csErr) return fail('consent_read_failed', '了承の記録を読めなかった: ' + csErr.message);
    for (const r of (cs ?? []) as Array<{ therapist_id: number; state: string | null }>) {
      consentOf.set(Number(r.therapist_id), String(r.state ?? 'unknown'));
    }
  }

  // ④ ★ 直近にONにした時刻。★ 表を増やさず、監査ログから引く（★ 追記専用で消えない）
  const lastOf = new Map<string, string>();
  {
    const since = new Date(now.getTime() - (SOKUSERA_COOLDOWN_MIN + 5) * 60000).toISOString();
    const { data: au, error: auErr } = await supabase
      .from('salon_media_audit')
      .select('detail, created_at')
      .eq('salon_id', params.salonId).eq('provider', params.provider)
      .eq('event', 'verify_sokusera').eq('outcome', 'ok')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(200);
    // ★ 読めなければ「打っていない」と決めつけない → 打たない側へ倒すため、ここで止める
    if (auErr) return fail('audit_read_failed', '直近の記録を読めなかった: ' + auErr.message);
    for (const r of (au ?? []) as Array<{ detail: Record<string, unknown> | null; created_at: string }>) {
      const cid = String(r.detail?.['castId'] ?? '');
      if (cid && !lastOf.has(cid)) lastOf.set(cid, String(r.created_at));
    }
  }

  // ★ 第1246便: 見に行って打たなかった方（55分あける）。★ 第1288便: 送る前に失敗した方（retried・あけずに後ろへ回す）
  const { held: checkedOf, retried: failedOf } = await loadSokuseraChecks(supabase, { salonId: params.salonId, provider: params.provider, slot: params.slot, now });

  const activeCastIds = new Set(mediaRows.map((r) => String(r.castId).trim()));
  const rows = trows.map((t) => {
    const id = Number(t['id']);
    const castId = maps.castIdOf.get(id) ?? null;
    return {
      therapistId: id,
      name: String(t['name'] ?? ''),
      castId,
      // ★ 第1288便: 直近に【送る前に失敗した】時刻（無ければ null）。選ぶ順番にだけ使う
      lastFailedAt: failedOf.get(id) ?? null,
      input: {
        consent: toConsentState(consentOf.get(id)),
        account: esutamaAccountState(castId, activeCastIds, true),
        castId,
        // ★ 3枠の和集合。★ 既存の判定をそのまま使う（★ 別に書かない）
        // ★ 第408便: 送り先サイトで「送らない」の人は今すぐ扱いにしない
        imasuguLive: !seraOff.off.has(id) && isImasuguLiveRow(t as unknown as ImasuguRow, now),
        lastStartedAt: castId ? (lastOf.get(String(castId).trim()) ?? null) : null,
        lastCheckedAt: checkedOf.get(id) ?? null,
      },
    };
  });

  // ★★ 第1246便: 自動の周で、名簿を読んだ結果「今すぐ中なのに打てない」と分かった方（魂セラピスト未開始・利用状況が不明）を覚える。
  //   ★ 次の55分は、その方のために相手サイトへ行かない（下調べ hasSokuseraSendCandidate が lastCheckedAt で見る）。
  //   ★ 名簿を読まないと分からない理由だけ。了承なし・名簿未結びは DB だけで分かるので記録しない。
  if (auto) {
    const held = rows
      .map((r) => ({ r, v: decideSokuseraTarget(r.input, now) }))
      .filter((x) => !x.v.ok && (x.v.reason === 'not_started' || x.v.reason === 'account_unknown'))
      .map((x) => ({ therapistId: x.r.therapistId, castId: x.r.castId, reason: x.v.ok ? '' : x.v.reason }));
    await recordSokuseraChecks(supabase, { salonId: params.salonId, provider: params.provider, slot: params.slot }, held);
  }

  const tally = tallySokusera(rows.map((r) => r.input), now);
  const summary = sokuseraSummary(tally);
  const planAudit: FlowAudit = {
    event: 'read_sokusera', outcome: 'ok', summary,
    detail: {
      people: tally.母数, willStart: tally.ONにする, notImasugu: tally.今すぐでない,
      cooling: tally.打ったばかり, notAgreed: tally.了承なし, noCastId: tally.名簿未結び,
      notStarted: tally.未開始, accountUnknown: tally.利用状況が不明, hasCtk: !!ctk, flowId,
    },
  };

  // ★★★ ONにする人を1人だけ選ぶ。★ 「全員にまとめて」は作らない
  const wantId = auto ? 0 : Number(ctx.esutamaSokuseraTherapistId ?? 0);
  // ★ 第1288便: 自動は、直近に失敗していない方を先に（pickSokuseraAuto）。★ 先頭の方の失敗で後ろを詰まらせない
  const picked = auto
    ? (pickSokuseraAuto(rows.filter((r) => decideSokuseraTarget(r.input, now).ok)) ?? undefined)
    : rows.find((r) => r.therapistId === wantId);
  if (!picked) {
    // ★ 対象が居ないのは【正常】。★ 故障として数えない
    return { audits: [planAudit], note: summary + '（★ いまONにする方はいません）' };
  }
  const v = decideSokuseraTarget(picked.input, now);
  if (!v.ok) {
    return {
      audits: [planAudit, {
        event: 'push_sokusera', outcome: 'stopped',
        summary: picked.name + 'さん: ' + v.message,
        detail: { reason: v.reason, therapistId: picked.therapistId, flowId },
      }],
      note: summary + ' → ONにしない: ' + v.message,
    };
  }
  if (!ctk) {
    // ★ 第1288便: 選んだのに進めなかった（送る前の失敗）。自動なら、次の周はほかの方を先に
    if (auto) {
      await recordSokuseraChecks(supabase, { salonId: params.salonId, provider: params.provider, slot: params.slot },
        [{ therapistId: picked.therapistId, castId: picked.castId, reason: SOKUSERA_REASON_RETRY }]);
    }
    return {
      audits: [planAudit, {
        event: 'push_sokusera', outcome: 'stopped',
        summary: 'エステ魂の一覧ページを正しく読めなかったため、即セラをONにしませんでした（次の回でもう一度試します）',   // ★ 第1294便: 「ctk」は内部の言葉
        detail: { reason: 'no_ctk', therapistId: picked.therapistId, flowId },
      }],
      note: summary + ' → ctk が無いので打たない',
    };
  }

  const castId = String(picked.castId ?? '');
  // ★★★ 突き合わせる名前は【エステ魂側の名前】（第134便の教訓）
  const mediaName = mediaRows.find((r) => r.castId === castId)?.name ?? '';
  const nextCtx: RelayFlowContext = {
    ...ctx,
    esutamaSokuseraCastId: castId,
    esutamaSokuseraCastName: mediaName || picked.name,
    esutamaSokuseraTherapistId: picked.therapistId,
  };
  const step = buildEsutamaSokuseraTokenStep(nextCtx, castId, ctk);
  return {
    audits: [planAudit],
    note: summary + ' → ' + picked.name + 'さんの即セラをONにします',
    next: { purpose: step.purpose, method: step.method, url: step.url, headers: step.headers, body: step.body, context: nextCtx },
  };
}


/**
 * ★★★ 即セラの周を回す【前】に、DB だけで「いま即セラをONにする相手がいるか」を確かめる（第1244便・2026-10-06・カッキーさん）。
 *
 * ★★ なぜ要るか（2026-10-06 に実測）
 *   周が5分ごとに、誰も「今すぐ」でなくてもエステ魂へログインし、名簿を読んでいた。
 *     ・10/6 の 0:00〜17:50 で ログイン 216回・名簿の読み取り 213回。そのうち実際に即セラを ON にしたのは 6回。
 *     ・ベンリーはエステ魂を1日1回しか読まない。★ 相手サイトへの負荷と目立ち方を抑える（カッキーさんの方針）。
 *   → 写メ日記の周（hasDiarySendCandidate・第140便）と同じ作法で、用が無い周はログインしない。
 *
 * ★★★ **これは「絞り込み」であって「判定」ではない。**
 *   ★ 誰をONにするかの判断は planEsutamaSokusera ＋ decideSokuseraTarget のまま。★ 2か所に置かない。
 *   ★★ ここは【確実に0人のときだけ false を返す】保守的な見張り。
 *     ★ 材料の読み方（今すぐの3枠・名簿の結び・送り先サイト・了承・直近にONにした時刻）は planEsutamaSokusera と同じ。判定も同じ関数。
 *     ★ 相手の利用状況（魂セラピストを始めているか）は**見ない**（名簿を読まないと分からない）→ 「始めている」とみなして通す。
 *       だから true でも「ONにする」とは限らない。★ そのときはフローが正しく断る。
 *     ★ 読めなかったときは count=-1 で通す（★ 「いない」と決めつけない＝取りこぼさない側へ倒す）。
 */
export async function hasSokuseraSendCandidate(params: {
  salonId: number; provider: string; slot: number;
}): Promise<{ ok: true; count: number } | { ok: false; why: string }> {
  const supabase = createServiceClient();
  const now = new Date();

  // ① 在籍＋「今すぐ」の3枠（planEsutamaSokusera と同じ列）
  const { data: ths, error: thErr } = await supabase
    .from('therapists')
    .select('id, name, import_cast_id, is_available_now, available_until, is_available_now_cast, available_until_cast, is_available_now_import, available_until_import')
    .eq('salon_id', params.salonId)
    .eq('is_active', true)
    .order('id', { ascending: true });
  if (thErr) return { ok: true, count: -1 };
  const trows = (ths ?? []) as Array<Record<string, unknown>>;
  if (trows.length === 0) return { ok: false, why: '在籍がいません' };

  // ★ いちばん多いのはここ（誰も「今すぐ」でない）。★ 残りの読み取りをせずに帰る
  const live = trows.filter((t) => isImasuguLiveRow(t as unknown as ImasuguRow, now));
  if (live.length === 0) return { ok: false, why: 'いま「今すぐ」の方がいません' };
  const ids = live.map((t) => Number(t['id']));

  // ② 名簿の結び
  const { maps, error: castErr } = await loadCastIds(supabase, {
    therapists: live.map((t) => ({ id: Number(t['id']), import_cast_id: (t['import_cast_id'] as string | null) ?? null })),
    provider: params.provider, slot: params.slot,
  });
  if (castErr) return { ok: true, count: -1 };

  // ②' コネックエフ「送り先サイト」
  const seraOff = await loadConecfOff(supabase, params.salonId, params.provider, params.slot);
  if (seraOff.error) return { ok: true, count: -1 };

  // ③ 了承（写メ日記の了承を共用）
  const consentOf = new Map<number, string>();
  {
    const { data: cs, error: csErr } = await supabase
      .from('therapist_media_consent').select('therapist_id, state')
      .eq('provider', params.provider).eq('kind', 'diary').in('therapist_id', ids);
    if (csErr) return { ok: true, count: -1 };
    for (const r of (cs ?? []) as Array<{ therapist_id: number; state: string | null }>) {
      consentOf.set(Number(r.therapist_id), String(r.state ?? 'unknown'));
    }
  }

  // ④ 直近にONにした時刻（監査ログ。planEsutamaSokusera と同じ引き方）
  const lastOf = new Map<string, string>();
  {
    const since = new Date(now.getTime() - (SOKUSERA_COOLDOWN_MIN + 5) * 60000).toISOString();
    const { data: au, error: auErr } = await supabase
      .from('salon_media_audit')
      .select('detail, created_at')
      .eq('salon_id', params.salonId).eq('provider', params.provider)
      .eq('event', 'verify_sokusera').eq('outcome', 'ok')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(200);
    if (auErr) return { ok: true, count: -1 };
    for (const r of (au ?? []) as Array<{ detail: Record<string, unknown> | null; created_at: string }>) {
      const cid = String(r.detail?.['castId'] ?? '');
      if (cid && !lastOf.has(cid)) lastOf.set(cid, String(r.created_at));
    }
  }

  // ★ 第1246便: 見に行って打たなかった方（55分あける）。★ 第1288便: 送る前に失敗した方（retried）はあけない＝ここでは数える
  const { held: checkedOf } = await loadSokuseraChecks(supabase, { salonId: params.salonId, provider: params.provider, slot: params.slot, now });

  let count = 0;
  for (const t of live) {
    const id = Number(t['id']);
    const castId = maps.castIdOf.get(id) ?? null;
    const v = decideSokuseraTarget({
      consent: toConsentState(consentOf.get(id)),
      account: 'started',   // ★ 利用状況は名簿を読まないと分からない → 通す側に倒す（フローが正しく断る）
      castId,
      imasuguLive: !seraOff.off.has(id),
      lastStartedAt: castId ? (lastOf.get(String(castId).trim()) ?? null) : null,
      lastCheckedAt: checkedOf.get(id) ?? null,
    }, now);
    if (v.ok) count++;
  }
  if (count === 0) return { ok: false, why: '「今すぐ」の方はいますが、いま即セラをONにする方はいません（ご了承・名簿の結び・打ったばかり・確かめたばかり）' };
  return { ok: true, count };
}

/** ★ 第421便: conecf_photo_pushes に書く（sourceUrl=null は行を消す） */
async function savePhotoSynced(
  svc: ReturnType<typeof createServiceClient>, provider: string, slot: number, rows: PhotoSynced[],
): Promise<{ note: string }> {
  const errs: string[] = [];
  for (const x of rows) {
    if (!(x.therapistId > 0) || !(x.imageSlot >= 1 && x.imageSlot <= 8)) continue;
    if (x.sourceUrl) {
      const { error } = await svc.from('conecf_photo_pushes').upsert(
        { therapist_id: x.therapistId, provider, slot, image_slot: x.imageSlot, source_url: x.sourceUrl, pushed_at: new Date().toISOString() },
        { onConflict: 'therapist_id,provider,slot,image_slot' },
      );
      if (error) errs.push(error.message);
    } else {
      const { error } = await svc.from('conecf_photo_pushes').delete()
        .eq('therapist_id', x.therapistId).eq('provider', provider).eq('slot', slot).eq('image_slot', x.imageSlot);
      if (error) errs.push(error.message);
    }
  }
  if (errs.length > 0) console.error('[relayFlow] 写真の記録を書けなかった', errs[0]);
  return { note: errs.length > 0 ? '★ 書けなかった: ' + errs[0] : rows.length + '件' };
}
