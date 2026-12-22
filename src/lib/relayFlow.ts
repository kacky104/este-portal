// 駅ちかへの中継フロー・純粋関数（第41便）。
//
// ★★★ このファイルは通信もDBも触らない。「いまの応答を見て、次に何をするか」だけを決める。
//   DBへ書く・ジョブを積むのは src/app/lib/media/relayFlow.ts。
//   ★ 分けている理由は mediaAudit.ts と同じ:
//     **テストできる形にしておかないと、判断の根拠が1つも無くなる。**
//
// ★★★ この便の射程（第41便）
//   login → read_work まで。**駅ちかを一切書き換えない。**
//   だから実弾を何度流しても店舗に影響が無く、/mypage の接続テストがそのまま本番経路になる。
//   write_work / verify_work は「積む材料（フクエスの出勤→WorkChange[]）」がまだ無いので積まない。
//
// ★★★ いちばん大事な設計判断 —— ログインの成否を【ログインの応答では判定しない】
//   駅ちかのログインは CAPTCHA もトークンも無い素の POST（設計メモ §17-9）。
//   だが「302 が返ったこと」と「ログインできたこと」は別の話で、
//   失敗時の応答の形（200でフォーム再表示か、302で/admin/loginへ戻すか）は**実機で未確認**。
//   → 推測で判定を書くと、間違えたときに「ログインできたつもり」の監査ログが残る。
//   → **次の段（GET /admin/girlswork/）が読めたかどうかを、ログインの成否そのものとする。**
//     読めた ＝ ログインできた。ログイン画面が返った ＝ ログインできなかった。
//     ★ この形なら、駅ちかの失敗時の応答が何であっても判定を間違えない。
//
// ★★ 失敗しても【積み直さない】。
//   completeRelayJob の attempts は「通信が届かなかった」ための再送であって、
//   ログイン失敗の再送ではない。ID/PWが違うまま3回投げると相手のアカウントが凍る（設計メモ §17-1）。
//   → ここが 'stop' を返したら、そのフローは終わり。人が直すまで再開しない。

import type { EsutamaCastEditValues, EsutamaEditPlan } from './esutamaCastEdit';
import { afterEsutamaEditForm, afterEsutamaEditSave, continueCastEditQueue } from './esutamaCastEditFlow';
import {
  parseWorkPage,
  checkWorkPage,
  encodePayload,
  buildPayload,
  assertWithinInputVars,
  decodeGirlWork,
  verifyAfterWrite,
  onlyHeaderCountMismatch,
  type GirlWork,
  type WorkPage,
} from './ekichikaWorkParse';
import { parseEkichikaGirls, girlsPageUsable, type EkichikaGirlsPage } from './ekichikaGirlsParse';
// ★★ 名前の突き合わせは【1か所】。★ ここで自前の正規化を書かない（読みが同じでも別文字は別人）
import { normalizeName } from './mediaMatch';
import { parseEkichikaSokuhime, sokuhimePageUsable, sokuhimeUsed, type EkichikaSokuhimePage } from './ekichikaSokuhimeParse';
import { parseEkichikaMailList, mailListUsable, type EkichikaMailListPage } from './ekichikaMailListParse';
// ★ 写メ日記（第94便）。★ 駅ちかの既存の段には一切触れず、段名を分けて足す
import {
  parseEkichikaDiaryList,
  parseEkichikaDiaryDetail,
  diaryListUsable,
  diaryDetailUsable,
  type EkichikaDiaryListPage,
  type EkichikaDiaryDetail,
} from './ekichikaDiaryParse';
import { mergeCookies } from './relayJob';
// ★ 第1314便: エステ魂の集客ワンクリックアピール（店舗情報）
import { afterEsutamaAppealRead, afterEsutamaAppealSet, afterEsutamaAppealVerify } from './esutamaAppealFlow';
import { afterEsutamaOptRead, afterEsutamaOptSet, afterEsutamaOptVerify } from './esutamaOptionFlow';
import { afterEsutamaPostRead, afterEsutamaPostSet, afterEsutamaPostVerify, afterEsutamaPostImgUp, afterEsutamaPostImgCrop } from './esutamaPostFlow';
import { afterZenkokuSortRead, afterZenkokuSortSave } from './zenkokuSortFlow';
import { sortAfterEkichikaGirls, afterEkichikaGirlsSort, afterEsutamaSortRead, afterEsutamaSortSave } from './mediaSortFlow';
// ★ 第1305便: 駅ちかの上位表示（判断と読み取りは ekichikaBump.ts）
import { EKICHIKA_ADMIN_TOP_URL, EKICHIKA_BUMP_URL, parseEkichikaBumpTop, bumpTopUsable, buildEkichikaBumpBody, parseEkichikaBumpResult, shouldBumpNow, type BumpSetting } from './ekichikaBump';
// ★ 送る内容の形。★ 型だけ借りる（実体は esutamaRequests。★ 実行時の依存は増やさない）
import type { EsutamaCastCreateValues } from './esutamaRequests';
// ★ 駅ちかの登録（第234便）。★ 読み手と組み立ては ekichikaGirlCreate が持つ
import {
  parseEkichikaGirlForm, buildEkichikaGirlFormRequest, buildEkichikaGirlCreateRequest,
  readEkichikaMessage, describeEkichikaResponse, EKICHIKA_GIRL_CREATE_URL,
  type EkichikaGirlCreateValues,
} from './ekichikaGirlCreate';
import { RELAY_USER_AGENT } from './relayUserAgent';
// ★ 写真の送信（第107便）。★ 既存の段には触れず、段名を分けて足す
import {
  parsePhotoPage,
  parsePhotoJson,
  buildUploadFields,
  buildMainCropFields,
  buildThumbCropFields,
  centeredMainCrop, ekichikaPhotoSendSize, scaleCropRect,
  ekichikaGirlEditUrl,
  isPhotoSlot,
  THUMB_DEFAULT_RECT,
  EKICHIKA_PHOTO_UPLOAD_URL,
  EKICHIKA_PHOTO_CROP_URL,
  verifyPhotoSlots,          // ★ 第246便: 読み直しての照合
  describePhotoSlots,        // ★ 第246便: 枠の形を1本の文字にして記録に残す
  buildDeleteFields,         // ★ 第421便: コネックエフの写真に合わせて消す
  verifyPhotoDeleted,
  verifyPhotoReplaced,
  slotLooksBroken,
  EKICHIKA_PHOTO_DELETE_URL,
  type PhotoSyncOp,
  type PhotoPage,
  type Rect,
  type PhotoSlotState,
} from './ekichikaPhoto';
import { relayFileUrl, type RelayMultipart } from './relayMultipart';
// ★ エステラブ（第78便）。★ 駅ちかの段には一切触れず、別の段名で足す
import { buildEsuloveTherapistListRequest, judgeEsuloveLogin, ESULOVE_THERAPIST_URL } from './esuloveRequests';
// ★ 駅ちかの新着情報の段（第155便）。★ 段名で分けているので既存の判定に触らない
import {
  afterArticleList, afterArticleRead, afterArticleSave, afterArticleVerify,
  buildArticleListStep, afterArticleImage, afterArticleCrop,
} from './articleFlow';
import type { EkichikaArticleRow } from './ekichikaArticle';
import { parseEsuloveTherapists, duplicateNames, type EsuloveTherapistRow } from './esuloveTherapistParse';
// ★ エステ魂の段（第109便）。★ 段の中身は esutamaFlow.ts に置き、ここは振り分けだけ
import {
  afterEsutamaLoginPage, afterEsutamaLogin, afterEsutamaRoster,
  afterEsutamaWorkRead, afterEsutamaWorkSave, afterEsutamaWorkVerify,
  // ★ セラピスト設定の段（第229便）。★ 非表示にする道だけが通る
  afterEsutamaCastList, afterEsutamaCastHide, afterEsutamaCastDelete,
  // ★ セラピストの新規登録の段（第232便）
  afterEsutamaCastForm, afterEsutamaCastCreate,
} from './esutamaFlow';
// ★ エステ魂へ写真を送る段（第243便）。★ 既存の段には触れていない
import {
  afterEsutamaPhotoForm, afterEsutamaPhotoTmp, afterEsutamaPhotoSave,
} from './esutamaPhotoFlow';
// ★★★ エステ魂の写メ日記（第130便で書いた段を、第133便で advanceFlow に繋いだ）。
//   ★ 130便では書いただけで【一度も呼ばれていなかった】。★ 繋いで初めて動く
import {
  afterEsutamaTherapistList, afterEsutamaDiaryToken, afterEsutamaDiaryProxy,
  afterEsutamaDiaryPage, afterEsutamaDiaryPost, afterEsutamaDiaryEnd,
} from './esutamaDiaryFlow';
import { afterEsutamaNoteList, afterEsutamaNoteEdit, afterEsutamaNoteDelete, afterEsutamaNoteVerify } from './esutamaNoteDedupe';
// ★ 即セラの段（第143便）
import {
  afterEsutamaSokuseraToken, afterEsutamaSokuseraProxy, afterEsutamaSokuseraPage,
  afterEsutamaSokuseraStart, afterEsutamaSokuseraVerify, afterEsutamaSokuseraEnd,
} from './esutamaSokuseraFlow';
import type { EsutamaPerson } from './esutamaPlan';
import type { EsutamaRosterRow } from './esutamaParse';
// ★ 第1769便: 全国エステランキングの段（段名 'zenkoku_…' で分けている）
import type { ZenkokuLoginForm, ZenkokuGirl } from './zenkokuParse';
import { afterZenkokuLoginPage, afterZenkokuLogin, afterZenkokuRoster, afterZenkokuDayRead, afterZenkokuDaySave, afterZenkokuDayVerify } from './zenkokuFlow';
import { afterZenkokuWaitRead, afterZenkokuWaitSet } from './zenkokuWaitFlow';
// ★ 第2174便: 公式HP（すぐるくん）の段（段名 'suguru_…' で分けている）
import type { SuguruLoginForm, SuguruCast } from './suguruParse';
import { afterSuguruLoginPage, afterSuguruLogin, afterSuguruRoster, afterSuguruSchRead, afterSuguruCellSave, afterSuguruSchVerify, afterSuguruTestRead, afterSuguruTestSet, afterSuguruTestVerify, afterSuguruTestClear, afterSuguruTestFinal } from './suguruFlow';
import { ekichikaMovieFirstStep, afterEkimovieForm, afterEkimovieList, afterEkimovieDelete, afterEkimoviePost, afterEkimovieVerify } from './ekichikaMovieFlow';
import { ekichikaMagazineFirstStep, afterEkimagForm, afterEkimagPost, afterEkimagVerify } from './ekichikaMagazineFlow';
import { cocoaMovieFirstStep, afterCocomovAdmin, afterCocomovLogin, afterCocomovList, afterCocomovCopy, afterCocomovPost, afterCocomovVerify, afterCocomovDelete } from './cocoaMovieFlow';
import type { CocoaBlogRow } from './cocoaMovie';
import { ekichikaRankImageFirstStep, afterEkirankRead, afterEkirankSet, afterEkirankVerify } from './ekichikaRankImageFlow';
import { afterZenkokuDelList, afterZenkokuGirlDelete } from './zenkokuGirlDeleteFlow';
import { afterZenkokuCreateList, afterZenkokuCreateForm, afterZenkokuCreateSave, afterZenkokuCreateFind, afterZenkokuCreateDetail, afterZenkokuCreatePhoto } from './zenkokuGirlCreateFlow';
import { afterZenkokuProfileSave, afterZenkokuPhotoRead, afterZenkokuPhotoUpload, afterZenkokuPhotoDelete, afterZenkokuPhotoVerify, type ZenkokuPhotosCtx } from './zenkokuPhotoFlow';
import { afterZenkokuNewsRead, afterZenkokuNewsSet, afterZenkokuNewsVerify, afterZenkokuRecRead, afterZenkokuRecSet, afterZenkokuRecVerify } from './zenkokuOptionFlow';
// ★ 第1903便: バニラ（qzin.jp）の段（段名 'vanilla_…' で分けている）
import { afterVanillaLogin, afterVanillaTop, afterVanillaBlogForm, afterVanillaBlogConfirm, afterVanillaBlogPost, afterVanillaBlogList, afterVanillaBlogDelete } from './vanillaBlogFlow';
// ★ 第2073便: はじめての風俗アルバイト（www.fuzoku-job109.com）の段（段名 'job109_…' で分けている）
import { afterJob109Login, afterJob109BoostRead, afterJob109BoostPush, afterJob109BoostVerify } from './job109BumpFlow';
import type { AuditDetail, MediaAuditEvent, MediaAuditOutcome } from './mediaAudit';
import { AUDIT_SHOP_HIDDEN } from './mediaAudit';   // ★ 第1305便: 上位表示の「読んだだけ」の行をたたむ
import {
  planEkichikaGirlEdit, buildEkichikaGirlEditFormRequest, buildEkichikaGirlEditRequest, parseEkichikaGirlEditForm,
  verifyEkichikaGirlEdit, type EkichikaGirlEditValues, type EditPlan,
} from './ekichikaGirlEdit';

/** 駅ちかのログインフォーム（設計メモ §17-9・2026-08-27 実測）。 */
export const EKICHIKA_LOGIN_URL = 'https://ranking-deli.jp/admin/login';
/** 出勤管理。★ 末尾の番号なしが一覧、番号つきが更新用の action（§17-2） */
export const EKICHIKA_WORK_URL = 'https://ranking-deli.jp/admin/girlswork/';
/** 女の子一覧（管理画面）。★ 読むだけ。ここから castId と名前が取れる（第50便） */
export const EKICHIKA_GIRLS_URL = 'https://ranking-deli.jp/admin/girls/';
/** ★ 即ヒメ設定画面（第213便）。★ 読むだけ */
export const EKICHIKA_SOKUHIME_URL = 'https://ranking-deli.jp/admin/sokuiku/';
/** ★ 即ヒメの ajax 3本（第214便・girls.js から実測）。★ CSRF トークンは無い（セッション Cookie だけ） */
export const EKICHIKA_SOKUHIME_CHECK_URL = 'https://ranking-deli.jp/admin/ajaxgirlinfo/create.json';
export const EKICHIKA_SOKUHIME_SET_URL = 'https://ranking-deli.jp/admin/ajaxgirlinforegist/create.json';
export const EKICHIKA_SOKUHIME_DEL_URL = 'https://ranking-deli.jp/admin/ajaxgirlinfodel/create.json';
/** 投稿用メールアドレス一覧（管理画面）。★ 読むだけ。写メ日記の転送先がここに載る（第53便） */
export const EKICHIKA_MAILLIST_URL = 'https://ranking-deli.jp/admin/maillist/';

/**
 * 写メ日記の一覧（第94便・2026-09-01 実測）。
 * ★ ページ送りは `/admin/maildiary/2`、`/3` …（★ 末尾のスラッシュは付かない形で出ている）
 */
export const EKICHIKA_DIARY_LIST_URL = 'https://ranking-deli.jp/admin/maildiary/';

/** 一覧のNページ目。★ 1ページ目は番号を付けない（別のURLにしない）。 */
export function ekichikaDiaryListUrl(pageNumber: number): string {
  const n = Math.floor(Number(pageNumber));
  if (!Number.isFinite(n) || n <= 1) return EKICHIKA_DIARY_LIST_URL;
  return EKICHIKA_DIARY_LIST_URL + String(n);
}

/**
 * 写メ日記1件の編集ページ。★ **読むだけ**。ここへ POST は投げない。
 * ★ 日記IDは相手から受け取った値。★ 数字以外が来たら組み立てない（URLを作らせない）。
 */
export function ekichikaDiaryDetailUrl(diaryId: string): string {
  const id = String(diaryId ?? '');
  if (!/^\d+$/.test(id)) throw new Error('日記IDが数字ではない: ' + id);
  return EKICHIKA_DIARY_LIST_URL + 'edit/' + id + '/';
}
export const EKICHIKA_ORIGIN = 'https://ranking-deli.jp';

/**
 * relay-selftest と同じものを使う。★ 片方だけ変えない。
 * ★ 実体は relayUserAgent.ts（第78便）。★ ここからも今までどおり import できるよう再エクスポートする。
 *   ★ 移した理由: esuloveRequests.ts がこれを使うので、ここに置くと循環参照になる。
 */
export { RELAY_USER_AGENT } from './relayUserAgent';

/** フロー文脈の版。★ 形を変えるときは上げる。走っている途中のジョブは版違いで止まる（黙って壊れない）。 */
// ★ 第46便で文脈の形が変わった（承認の指紋・送った内容を持ち回すため）ので 1 → 2。
//   走っている途中のジョブは版違いで止まる。**黙って古い形のまま進めない。**
export const RELAY_FLOW_VERSION = 2;

/**
 * このフローが何をしに来たか。
 * ★ 増やすときは advanceFlow の switch がコンパイルエラーになる（末尾の never で見張っている）。
 */
export type RelayFlowIntent =
  /** ログイン＋出勤の読み取りまで。★ 駅ちかを書き換えない */
  | 'connect_test'
  /**
   * ★★★ 試し打ち（第43便）。読んだうえで「送るとこうなる」を組み立てて終わる。
   *   ★ **送らない。** 設計メモ §11-3「切り替え直後の1回目は必ず試し打ち → 人が承認」。
   */
  | 'work_dryrun'
  /**
   * ★★★ 承認された内容を実際に書く（第46便）。**駅ちかを書き換える唯一の intent。**
   *   login → read_work →（読み直して計画）→ write_work → verify_work
   *   ★ 承認の時点と送る時点で内容が変わっていたら **送らない**（指紋を突き合わせる）。
   */
  | 'work_push'
  /**
   * ★★★ 自動反映（第48便・設計メモ 追記14）。**人が見ずに書く。**
   *   login → read_work →（読み直して計画）→ write_work → verify_work
   *   ★ 指紋は使わない。人が見た内容が存在しないので、照合しても何も検証していない（§53）。
   *   ★★ 代わりに blockers を厳しくする（workPlan の unattended: true / §56）。
   *   ★ 立てられるのは link_mode='write_auto' の枠だけ。それには
   *     【いまの向きになってから1回でも反映が成功していること】が要る（§54）。
   */
  | 'work_auto'
  /**
   * ★★★ 媒体側の名簿を読むだけ（第50便・設計メモ 追記18 §81の1）。
   *   login → read_girls → 終わり。★ **駅ちかへ何も書かない。**
   *   ★ connect_test と同じ「読むだけ」の仲間だが、読む先が違う（出勤ページではなく女の子一覧）。
   *   ★ 向きが write の枠でも使える。取り込みの周とは別に、明示的に1回読むものだから。
   */
  | 'roster_read'
  /**
   * ★★★ 駅ちかの即ヒメ設定画面を読むだけ（第213便・2026-09-08・設計メモ_今すぐを駅ちかの即ヒメへ §4 の1）。
   *   login → read_sokuhime → 終わり。★ **駅ちかへ何も書かない。**
   *   ★ 枠の数（＝上限）・設定中の子・切れる時刻・出勤中の子 を写しに残す。★ 押す側は次の便。
   */
  | 'sokuhime_read'
  /**
   * ★★★ フクエスの「今すぐ」を駅ちかの「即ヒメ」へ（第214便・設計メモ_今すぐを駅ちかの即ヒメへ §2）。
   *   login → read_sokuhime →（DB を読んで計画）→ sokuhime_check → sokuhime_set → read_sokuhime（照合）
   *   ★ 消すとき: → sokuhime_del → read_sokuhime（照合）
   *   ★ 1回のフローで ON にするのは1人だけ（相手のアカウントを触る操作・即セラと同じ）。
   *   ★ sokuhime_push は運営／店舗が1人だけ試す（試し打ちが既定・sokuhimeApply=true で実弾）。sokuhime_auto は周から。
   */
  | 'sokuhime_push'
  | 'sokuhime_auto'
  /**
   * ★★★ 第1305便（2026-10-08）: 駅ちかの「上位表示する」（管理画面トップのボタン）。
   *   login → read_bump（管理画面トップ: 残り回数・最終更新日・店舗番号）→（押すなら）bump_set → 終わり。
   *   ★ bump_auto は周から（時間帯・間隔は salon_import_sources の bump_*）。読んだ最終更新日で、もう一度押すかを決め直す。
   *   ★ bump_push は店舗様がコネックエフで押したとき（間隔は見ない・残り0回なら押さない）。
   *   ★ bump_set は相手の回数を1つ減らす＝書き換える段（送り直さない・lib/relayRetry.ts）。
   */
  | 'bump_auto'
  | 'bump_push'
  /**
   * ★★★ 第1557便（2026-10-18）: コネックエフのセラピストの並びを送る（lib/mediaSortFlow.ts）。
   *   駅ちか: login → read_girls → girls_sort → read_girls（照合）／エステ魂: login → esutama_sort_read → esutama_sort_save → esutama_sort_read（照合）
   *   ★ girls_sort / esutama_sort_save だけが相手の並びを書き換える（送り直さない）。
   */
  | 'sort_push'
  /**
   * ★★ 投稿用メールアドレスの取り込み（第53便・設計メモ 追記26 §123）。
   *   login → read_maillist → 終わり。★ **駅ちかへは何も書かない。**
   *   ★ 2つに分かれているのは第43便の作法（試し打ち → 本番）:
   *     mail_dryrun … 何件入れるつもりかを数えるだけ。フクエスのDBも書き換えない
   *     mail_apply  … 実際に therapist_diary_forward を更新する
   *   ★ 駅ちかへの通信はどちらも同じ（読むだけ）。違うのはフクエス側を書くかどうか。
   */
  | 'mail_dryrun'
  | 'mail_apply'
  /**
   * ★★★ 写メ日記の取り込み（第94便・設計メモ_写メ日記の取り込みの口）。
   *   login → read_diary_list →（DBを見て開くものを決める）→ read_diary_detail ×N → 終わり。
   *   ★★ **駅ちかへは何も書かない。** 読むだけ。
   *   ★ 新しい口（/api/import/diary）を作らずここに寄せた理由:
   *     管理画面に入る道は中継フローだけ。★ 口を分けると **ログインの段が2系統になる**。
   *     ★ 片方だけ直す日が必ず来る。
   */
  | 'diary_read'
  /**
   * ★★★ 写真の送信（第107便・設計メモ_駅ちかの画像アップロード 追記 A〜E）。
   *   login → read_photo_page → upload_photo → read_photo_page → crop_photo(3:4) → read_photo_page → crop_photo(正方形)
   *        → ★★★ read_photo_page(照合) → 終わり  【第246便】
   *   ★★★★ 【第246便】最後の読み直しが要る。★ それまでの ok は「送った枠番号の書き写し」でしかない。
   *     ★ 第46便 §35「書き込みの応答では判定しない」を、駅ちかの写真にも当てはめた（★ エステ魂は第243便で済み）。
   *   ★★ **駅ちかを書き換える intent（work_push / work_auto に次ぐ3つ目）。**
   *   ★ 写真そのものはジョブに載せない。VPS が fukues.com の口から取って multipart で投げる（第106便・案B）。
   *   ★ POST のたびに編集ページを読み直す（★ fuel_csrf_token を毎回そのページから拾う。使い捨てでも壊れない）。
   *   ★ 触るのは【指定した1枠】だけ。★ 枠1（トップ画像）を指定するのは呼び出し側で止める。
   */
  | 'photo_push'
  /**
   * ★★★ エステ魂の写メ日記を送る（第130便・2026-09-04）。
   *   login → therapist一覧 →（DBを見て相手と下書きを決める）→ token発行 → 代理ログイン
   *   → 投稿ページGET(ctk) → 投稿POST → 読み返し → **end_proxy** → 終わり
   *
   * ★★★ **エステ魂を書き換える intent。** ★ しかも【本人のアカウント】から出る。
   *   ★ 日記は上書きではなく【投稿】。★ 二度送ると記事が2本載り、店舗側から消せない。
   *     → 送った印（diary_posts 側）が無いと重複する。★ 積むのは DB 側の責任。
   * ★★ 送るのは【了承あり】かつ【利用中(active)】かつ【名簿が結びついている】人だけ。
   * ★★★ diary_dryrun は【1文字も書かない】。★ 代理ログインもしない（一覧を読んで終わり）。
   */
  | 'diary_dryrun'
  | 'diary_push'
  /**
   * ★★★ 自動で1件だけ送る（第137便・2026-09-05）。
   *   ★ diary_push との違いは【相手をこちらで決めない】こと。
   *     ★ 魂セラピスト一覧を読んだあと、**送れる人の先頭1人**を DB 側が選ぶ。
   *   ★★ それでも **1回のフローで送るのは1件だけ**。★ 「全員に送る」は作らない。
   *   ★ 周（cron）から呼ぶ。★ 送るものが無ければ何もせず終わる。
   */
  | 'diary_auto'
  /**
   * ★★★ 即セラを自動でONにする（第143便・2026-09-05）。
   *   ★ フクエスの「今すぐ」がONの人の、エステ魂の即セラをONにする。
   *   ★★ OFFは打たない（★ 60分で相手が勝手に切る。★ 業界の風習として誰も手動OFFしない）。
   *   ★ sokusera_push は運営が1人だけ試すため。★ sokusera_auto は周から。
   */
  | 'sokusera_push'
  | 'sokusera_auto'
  /**
   * ★★★ 駅ちかの新着情報（ニュース）を1枠だけ書き換える（第155便・2026-09-05）。
   *   login → article_read →（試し打ちならここで終わり）→ article_save → article_verify → 終わり
   *
   * ★★★ **駅ちかを書き換える intent。** ★ work_push / work_auto / photo_push に次ぐもの。
   *   ★★ ニュースは【カテゴリー5枠を上書きする】形。★ 積まない。
   *     ★ だから「二度送ると2本載る」は起きない。★ 代わりに **前の記事が消える**。
   *   ★★★ 触るのは【指定した1枠】だけ。★ 店舗様が選んでいない枠には触らない（設計メモ §9②）。
   *
   * ★ article_dryrun は【1文字も書かない】。★ 編集ページを読んで、送る内容を組み立てて終わる。
   * ★★ 記事ID・画像の識別子は**読んだページのものをそのまま使う**（決め打ちしない）。
   */
  | 'article_dryrun'
  | 'article_push'
  /**
   * ★★★ 枠の状態を読むだけ（第158便）。★ login → article_list → 終わり。
   *   ★ 編集ページも読まない。★ **1文字も書かない。**
   *   ★★ なぜ要るか: 店舗様が登録する【前】に「この枠は非表示です」「この枠はカラです」と言うため。
   *     ★ 2026-09-05 の実弾で、送ってから「公開ページに出ていない」と分かった。★ その順番を逆にする。
   */
  | 'article_slots'
  /**
   * ★★★ 自動で1本出す（第166便）。★ やることは article_push とまったく同じ。
   *   ★ 分けているのは【記録の出し分け】のため。
   *     ★ 自動は1日◯回まわるので、読み取りの行まで出すと「連携の記録」が埋まる（第149便）。
   *     ★★ だから自動のときだけ、読み取りの行をたたむ。★ 送った・載ったは必ず出す。
   */
  | 'article_auto'
  /**
   * ★★★ 駅ちかから1人だけ削除する（第228便・2026-09-09）。
   *   login → read_girls（一覧＋使い捨てトークン）→ girl_delete → read_girls（照合）→ 終わり
   *
   * ★★★ **取り返しがつかない唯一の intent。** ★ 消したものは戻らない。
   *   ★ だから作法を3つ重ねてある:
   *     ① 消す相手は **castId で1人だけ**。★ 「まとめて消す」は作らない
   *     ② 押す前に一覧を読み、**その castId が本当に居ることを確かめる**。居なければ何もせず終わる
   *     ③ 押したあと **もう一度一覧を読み、本当に消えたかを照合する**（verify_work と同じ）
   *   ★★ 個別の削除リンク（GET /admin/girls/delete/<castId>）は**使わない**。
   *     ★ 確認ダイアログが無く、開いた瞬間に消える（2026-09-09 実測）。
   *     ★ 代わりに一括削除のフォーム（POST /admin/girls/）を、**1人だけチェックした形**で送る。
   *   ★ 入口は運営だけの口（/api/admin/media-girl-delete）。★ 店舗様の画面にボタンは置かない。
   */
  | 'girl_delete'
  /**
   * ★★★ エステ魂で1人だけ非表示にする（第229便・2026-09-09）。
   *   login → esutama_cast_list（状態＋ctk）→ esutama_cast_hide → esutama_cast_list（照合）→ 終わり
   *
   * ★★ 駅ちかの削除と違い、**取り返しはつく**（「表示する」で戻る）。
   *   ★ それでも作法は同じにそろえる:
   *     ① 相手は **cast_id で1人だけ**。★ 「まとめて非表示」は作らない
   *     ② 押す前にセラピスト設定を読み、**その cast_id が居ること・まだ表示中であること**を確かめる
   *     ③ 押したあと **もう一度読み直し、本当に disabled が付いたか**を照合する
   *   ★★ 「非表示」と「表示に戻す」は口が別（cast_disabled / cast_enable・2026-09-09 実測）。
   *     ★ この intent は **非表示にする側だけ**。★ 戻す側は作っていない（戻すのは店舗様の画面から）。
   *   ★ 入口は運営だけの口（/api/admin/media-cast-hide）。★ 店舗様の画面にボタンは置かない。
   */
  | 'cast_hide'
  /**
   * ★★★ エステ魂にセラピストを1人 登録する（第232便・2026-09-09）。
   *   login → esutama_cast_list（もう居ないか＋いまの顔ぶれ）→ esutama_cast_form（65部品を読む）
   *        → esutama_cast_create → esutama_cast_list（照合＋cast_id 回収）→ 終わり
   *
   * ★★★ **相手に人を増やす唯一の intent。** ★ 作法:
   *   ① 送る前に一覧を読み、**同じ名前がもう居ないか**を確かめる（居たら作らない＝二重掲載を作らない）
   *   ② そのとき **いまの cast_id を全部控える**。★ 照合で「増えた1人」を特定する物差しになる
   *   ③ 追加フォームを**毎回読み**、名前・特徴・年齢・サイズだけ差し替えて返す（★ 決め打ちしない）
   *   ④ 押したあと **もう一度読み直し、本当に増えたか**を照合する
   *   ★★ `set_up_limit`（保存と同時に上位表示・残り回数あり）は**絶対に送らない**（読み手と組み立ての二重の見張り）。
   *   ★ 写真は送らない（相手の file 欄に name が無く、送り方が未調査・第231便）。
   *   ★ 入口は運営だけの口（/api/admin/media-cast-create）。★ 店舗様の画面にボタンは置かない。
   */
  | 'cast_create'
  /**
   * ★★★ 駅ちかにセラピストを1人 登録する（第234便・2026-09-09）。
   *   login → read_girls（もう居ないか＋いまの顔ぶれ）→ girl_create_form（110部品を読む）
   *        → girl_create → read_girls（照合＋castId 回収）→ 終わり
   *
   * ★★★ **相手に人を増やす。** ★ 作法は cast_create（エステ魂）とそろえてある:
   *   ① 送る前に一覧を読み、**同じ名前がもう居ないか**を確かめる（居たら作らない）
   *   ② そのとき **いまの castId を全部控える**。★ 照合で「増えた1人」を番号の差で特定する
   *   ③ 登録フォームを**毎回読み**、名前・ジャンル・年齢・サイズだけ差し替えて返す
   *   ④ 押したあと **もう一度読み直し、本当に増えたか**を照合する
   *     ★★ 保存すると `/admin/girls/edit/<castId>` へ飛ぶが、**そこから castId を取らない**（§2-4）。
   *   ★ `rookie_flg=1` を混ぜる（★ 画面に欄が無いが通る・§2-7b 実弾で確認）。
   *   ★ 優先タグ（p_genre）は送らない。★ 写真は登録フォームに欄が無いので別の口（第107便）。
   *   ★ 入口は運営だけの口（/api/admin/media-girl-create）。★ 店舗様の画面にボタンは置かない。
   */
  | 'girl_create'
  /**
   * ★★★ エステ魂のセラピストに写真を1枚 送る（第243便・2026-09-10）。
   *   login → esutama_photo_form（枠の状態と ctk を読む）→ esutama_photo_tmp（仮置きへ multipart）
   *        → esutama_photo_form（新しい ctk と65部品を取り直す）→ esutama_photo_save
   *        → esutama_photo_form（照合）→ 終わり
   *
   * ★★★★★ **2段構え。** ★ 仮置きへ上げただけでは写真は付かない（設計メモ §25-1・実測）。
   *   ★ 仮置きの hidden は JS が画面に差し込むだけで、サーバは覚えていない
   *     （★ 実測: 仮置きのあと F5 で消えた）。★ だから**こちらが持ち回して保存に足す。**
   *
   * ★★★ 作法:
   *   ① 送る前に編集ページを読み、**空き枠**を画面から決める（★ 枠の番号を決め打ちしない）
   *   ② 寸法は取りに来た口で 357×556 に合わせてもらう（第241便・★ 相手のブラウザと同じ形）
   *   ③ 保存は**読んだ65部品をそのまま返し**、写真の1組だけ足す（★ ほかの値に触らない）
   *   ④ 押したあと **もう一度読み直し、その枠が saved になったか**を照合する
   *   ★★ **空き枠にだけ送る**（駅ちか第107便と同じ）。★ 店舗様の写真を上書きしない
   *   ★ 入口は運営だけの口（/api/admin/esutama-photo-push）。★ 店舗様の画面にボタンは置かない。
   */
  | 'cast_photo'
  /**
   * ★★★ 駅ちかの女の子プロフィールを更新する（第415便・2026-09-17）。
   *   login → girl_edit_form（編集ページを読む）→ [apply のときだけ] girl_edit（POST）
   *        → girl_edit_form（読み直して照合）→ 終わり
   *   ★ apply が無ければ【読んで「何が変わるか」を記録するだけ】（★ 1文字も送らない）
   *   ★ 決めごとは src/lib/ekichikaGirlEdit.ts（空の欄は触らない・上限超えは送らない・名前は送らない）
   */
  | 'girl_edit'
  /**
   * ★★★ エステ魂のセラピストのプロフィールを更新する（第430便・2026-09-17）。
   *   login → esutama_edit_form → [apply のときだけ] esutama_edit_save → esutama_edit_form（照合）→ まとめてなら次の人
   *   ★ 決めごとは src/lib/esutamaCastEdit.ts（空の欄は触らない・上限超えは送らない・名前と上位表示は送らない）
   */
  | 'cast_edit';

/**
 * 段と段のあいだで持ち回す状態。
 * ★★ cookie は【秘密】。この型のまま平文でDBに置かないこと（context_enc に暗号化して入れる）。
 */
export type RelayFlowContext = {
  v: number;
  /** 同じフローの段を束ねる。監査ログに出して、店舗の画面で1回の処理として読めるようにする */
  flowId: string;
  intent: RelayFlowIntent;
  /** ここまでに畳んだ Cookie（name=value; name=value）。★ 秘密 */
  cookie: string;
  /** ISO文字列。フローが長引いたときに気づくため */
  startedAt: string;

  // ── ここから下は intent='work_push' のときだけ入る（第46便）──
  /**
   * ★★★ 人が画面で見て承認した計画の指紋（workPlan.planFingerprint）。
   *   送る直前に読み直して作った計画の指紋と比べ、**違ったら送らない。**
   *   ★ 指紋だけを持つので文脈が太らない。
   */
  approvedFingerprint?: string;
  /** ★ 第1245便: 自動反映（work_auto）が始まったときの「フクエス側の材料の指紋」。同期できたらこの値を記録する（lib/workInputHash.ts） */
  autoInputHash?: string;
  /** ★ 送った内容（encodeGirlWork の詰めた文字列）。verify_work で照合するのに要る */
  sentPacked?: string;
  /** 送った人数。★ 切り捨て（max_input_vars）の主症状はここに出る */
  sentCount?: number;
  /** 送信前の日付見出し。送信の前後で日がずれていないかを見る */
  expectedDateLabels?: string[];
  /** 変更した件数（監査ログの文面に使う） */
  changeCount?: number;
  /** ★ 第1270便: 書き込み（write_work）の応答の番号。照合が合わなかったときの記録に残す（原因を追う材料） */
  writeHttpStatus?: number;
  /** ★ 第1270便: 書き込みの応答が転送だったときの行き先（パスだけ）。同上 */
  writeRedirect?: string;

  // ── ここから下は intent='article_*' のときだけ入る（第155便）──
  /**
   * 書き換える枠（1〜5）。★ **1つだけ。** ★ 店舗様が選んでいない枠には触らない。
   */
  articleSlot?: number;
  /** 送るタイトル。★ 検査は ekichikaArticle.checkArticleTitle が持つ */
  articleTitle?: string;
  /** 送る本文（HTML） */
  articleBody?: string;
  /** 誰の紹介か（駅ちかの girl_id）。★ 入れなければ読んだページの選択のまま */
  articleGirlId?: string;
  /** 画像をどうするか。'keep'（既定）＝読んだページのまま ／ 'girl'＝女の子の写真を使う */
  articleImage?: 'keep' | 'girl' | 'upload';
  /**
   * ★★★ フクエスから送る画像の在処（第162便）。★ 画像そのものは通さない（第106便・案B）。
   *   ★ VPS が fukues.com の口へ取りに行く。★ width/height は実寸（★ 切り抜きの物差し）
   */
  articleFile?: {
    bucket: string; path: string; filename: string; contentType: string; width: number; height: number;
    /**
     * ★★★ 取りに来た口で JPEG へ直してもらう（第165便）。
     *   ★ 駅ちかの記事の画像は JPEG のみ（実測）。★ 元が PNG のときだけ立てる。
     *   ★ 元の写真は触らない。★ 直すのはこの1回ぶんだけ
     */
    as?: 'jpeg';
  };
  /** ★ 編集ページから拾った値（第161便）。★ ①②に要る */
  articleCsrf?: string;

  // ── ここから下は intent='girl_delete' のときだけ入る（第228便）──
  /** ★★★ 消す相手（駅ちかの castId）。★ **1人だけ。** ★ 空なら何もせず終わる */
  /**
   * ★★★ 第1279便: この流れ（girl_delete / cast_hide）は、店舗様が「サイトからも一緒に消す」で押した削除の一部。
   *   各サイトから消えたことを確かめ終わったら、コネックエフ・フクエス側の本人を消す（app/lib/conecf/girlDeleteFinish.ts）。
   *   ★ 入っていなければ、今までどおり相手サイトの削除だけ（運営の口など）。
   *   ★ 形は lib/girlDeleteFinish.ts の DeleteAfter。
   */
  deleteAfter?: { therapistId: number; requestedAt: string; waitFor: Array<{ provider: string; slot: number; castId: string }> };
  deleteCastId?: string;
  /** 段。undefined＝これから消す ／ 'verify'＝消したあとの照合 */
  deleteStage?: 'verify';
  /** 消す前に一覧で確かめた表示名（★ 記録に残して「誰を消したか」が後から読めるように） */
  deleteName?: string;
  /** 消す前の在籍人数（★ 照合で「1人だけ減ったか」を見る） */
  deleteBefore?: number;

  // ── ここから下は intent='cast_hide' のときだけ入る（第229便）──
  /** ★★★ 非表示にする相手（エステ魂の cast_id）。★ **1人だけ。** ★ 空なら何もせず終わる */
  hideCastId?: string;
  /** 段。undefined＝これから非表示にする ／ 'verify'＝押したあとの照合 */
  hideStage?: 'verify';
  /** 押す前に一覧で確かめた表示名（★ 記録に残して「誰を非表示にしたか」が後から読めるように） */
  hideName?: string;

  // ── ここから下は intent='cast_create' のときだけ入る（第232便）──
  /** ★ フクエス側のセラピストID。★ 登録できたあと、番号を結びつける相手 */
  createTherapistId?: number;
  /** ★★★ 送る内容。★ DB を読むのは呼び出し側の仕事（このファイルは DB を知らない） */
  createValues?: EsutamaCastCreateValues;
  /** 段。undefined＝これから登録する ／ 'verify'＝送ったあとの照合 */
  createStage?: 'verify';
  /** ★★★ 送る前に居た cast_id ぜんぶ。★ 「増えた1人」を名前ではなく**番号の差**で特定する */
  createBeforeIds?: string[];

  // ── ここから下は intent='girl_create' のときだけ入る（第234便）──
  /** ★★★ 駅ちかへ送る内容。★ DB を読むのは呼び出し側の仕事 */
  createGirlValues?: EkichikaGirlCreateValues;
  /**
   * ★★★★ 送り先の決め方（第235便・設計メモ §17-8）。
   *   'action'（既定）… **読んだフォームの action** へ送る（★ 動いている出勤と同じ作法）
   *   'fixed'        … これまでどおり決め打ちの URL（★ 切り分け用に残してある）
   */
  createPostTo?: 'action' | 'fixed';
  /**
   * ★★★ `rookie_flg=1` を混ぜるか（既定 true）。
   *   ★ §2-7b は1回だけの確認。★ 疑うときに**コードを直さずに**外せるようにした。
   */
  createRookie?: boolean;
  /**
   * ★★★★★ 【第250便】写真を**送らなかった理由**。★ 既定で写真まで送るようになったので、
   *   「入っていない」ときに **なぜ入っていないのか**が記録に残らないと、あとで追えない。
   *   ★ 例: 「この子のプロフィール写真が therapist-photos に無い」「300×400 より小さい」
   *   ★★ 入っていても流れは止めない（★ 登録は成功している）。★ 記録にだけ残す。
   */
  createPhotoSkip?: string;
  /**
   * ★★★★★ 【第270便】登録（＋写真）が通ったあと、**名簿を読み直す段**に居る印。
   *   ★ なぜ要るか … 登録の流れは「名簿を読む → 作る → 写真」の順なので、画面が見ている名簿の写しは
   *     **作る前**のまま。★ 店舗様が開き直すと「いません」に見える（2026-09-11 16:15 に実際に見えた）。
   *   ★ この印が付いていると、名簿の段（afterEsutamaRoster）は記録を「登録のあと、名簿を読み直しました」の1行にする
   *     （★ 「ログインしました」をもう一度書かない）。★ 写しの保存は今までどおり呼び出し側（saveEsutamaRoster）。
   */
  createRosterRefresh?: boolean;
  /**
   * ★★★★ **実際に送った中身**（第235便）。★ 記録に残すためだけに持ち回す。
   *   ★ 設計メモ §17-5「ブラウザの全文とこちらの全文を1組ずつ突き合わせる」を、
   *     実弾のたびにコードを直さなくてもできるようにするため。
   *   ★ 2026-09-09 は送った本文がどこにも残っておらず、失敗のたびに推測になった。
   */
  createSent?: { url: string; sentTo: string; formAction: string | null; rookie: boolean; pairs: number; body: string };
  /** ★★★ 削除で実際に送った中身（第235便）。★ 記録のためだけ */
  deleteSent?: { url: string; sentTo: string; formAction: string | null; body: string };

  // ── ここから下は intent='cast_photo' のときだけ入る（第243便）──
  /** ★★★ 写真を送る相手（エステ魂の cast_id）。★ **1人だけ。** ★ 空なら何もせず終わる */
  castPhotoCastId?: string;
  /** ★ フクエス側のセラピストID。★ 記録に残すためだけ（★ 判断には使わない） */
  castPhotoTherapistId?: number;
  /**
   * ★★★ 送る写真の在処。★ 画像そのものはジョブに載せない（第106便・案B）。
   *   ★ VPS が fukues.com の取り出し口から取りに行く。★ 寸法もその口で合わせる（第241便）
   */
  castPhotoFile?: { bucket: string; path: string };
  /** ★★ 第431便: 登録の流れ（cast_create）で2枚目以降。★ 1枚照合が通るたびに先頭を取り出す */
  castPhotoQueue?: Array<{ bucket: string; path: string }>;
  /**
   * ★★★★★★ 【第245便】枠の指名は **もう効かない**（2026-09-10 実弾3発で確定）。
   *   ★ エステ魂は `cast_icon_<枠>-imgupload` の枠番号を見ておらず、**いちばん小さい空き枠へ詰める**。
   *     ★ 枠6を指名した2発が、実際には枠4・枠5に入った（★ 照合は枠6を見て `not_saved` と申告）。
   *   → ★★★ この欄が入っていたら **黙って無視せず、止める**（★ 嘘の指名を通さない）。
   *   ★ 欄を消さずに残しているのは、**止めるために要る**から。★ 消すと黙って通ってしまう。
   */
  castPhotoSlotWanted?: number;
  /**
   * ★★★★★★ 【第245便】エステ魂では **差し替えにならない**（★ 上と同じ理由）。
   *   ★ 埋まった枠を指名しても、その枠は差し替わらず、空き枠が1つ埋まるだけ。
   *   → ★★★ この欄が入っていたら **止める**。★ 差し替えは店舗様の画面から。
   *   ★★★★★★ 【第247便で直した】前は「★★ 駅ちかの写真（第107便）の `replace` とは事情が違う」と書いてあった。
   *     → ★★★ **駅ちかに `replace` は無い。** ★ 探しても見つからない（第107便 §6「上書きは入れなかった」のまま）。
   *     ★ `replace` が在るのは **エステ魂だけ**。★ 比べる相手が無いので、比べる文も要らない。
   *   ★★ 「事情が違う」と書くと、在るはずのないものを在ると思って探しに行く（★ 2026-09-10 に実際そうなった）。
   *     → ★★★★★ **無いものは「無い」と書く。**
   */
  castPhotoReplace?: boolean;
  /** 段。undefined＝枠を選ぶ ／ 'save'＝保存する ／ 'verify'＝照合する */
  castPhotoStage?: 'save' | 'verify';
  /**
   * ★ 実際に送った枠（★ 照合で見るのはこの番号）。
   *   ★★★ 第245便: 送り先は **いちばん小さい空き枠**に固定した。
   *     ★ 相手が詰める先と同じなので、「送った枠」と「入る枠」が一致する。
   *   ★★ 照合で外れたら、**人が同じ画面を同時に触った**可能性がある（★ 詰める先がずれる）。
   */
  castPhotoSlot?: number;
  /** ★★★ 仮置きの結果。★ **保存に足すのはこの1組**（★ 読み直しても付いてこない） */
  castPhotoTmp?: { field: string; value: string; slot: number };
  /** ★ 仮置きの応答の正体。★ 記録のためだけ（第236便の作法） */
  castPhotoNote?: string;
  /**
   * ★★★ 編集ページが飛ばされた（3xx）ときに追いかけた回数（第243便b）。
   *   ★ **2回まで。** ★ しかも「同じ方の編集ページ」へ飛ばされたときだけ追う。
   *   ★ 追わない相手（別の場所・別の castId）は、追いかけずに止めて記録に残す。
   *   ★ 非公開の方の編集ページは ?disabled=true へ飛ぶ ── これが 307 の正体（実測）。
   */
  castPhotoHops?: number;
  /**
   * ★★★★ 実際に編集ページが在った URL（第243便b）。
   *   ★ 飛ばされて追いついた先を覚えておき、**保存もそこへ返す**。
   *   ★★ 使う前に必ず「エステ魂 ＋ その castId の編集ページ」だと確かめる
   *     （esutamaPhotoFlow.safeCastEditUrl）。★ ここを緩めると別人を上書きしに行く。
   */
  castPhotoPageUrl?: string;
  /**
   * ★★ 保存の応答の番号と行き先（第243便b）。
   *   ★★★ **判定には使わない。** ★ 判定は読み直しての照合（第46便 §35）。
   *   ★ 照合で外れたときに「保存はどこへ飛んだのか」が分かるように、記録のためだけに持ち回す。
   */
  castPhotoSaveStatus?: number;
  castPhotoSaveTo?: string;
  /**
   * ★★ 編集ページを **どう開いたか**（第243便d）。★ 記録のためだけ。
   *   'normal' ふつうに開けた ／ 'disabled' ★ `?disabled=true` で開き直した（＝ 非表示の方）
   *   ／ 'followed' 同じ方の別の住所へ飛ばされたので追いかけた
   *   ★ 2026-09-10 13:05 の実弾は記録が `read_photo_page / ok` だけで、
   *     **「開き直したから通った」ことが残らなかった**。★ その穴を塞ぐためのもの。
   */
  castPhotoOpenedAs?: 'normal' | 'disabled' | 'followed';
  /**
   * ★★★★ 書き込みの応答に出ていた画面のメッセージ（第234便の修正）。
   *   ★ 設計メモ §2-6「**書き込みのあとは必ず画面のメッセージを読むこと**」。
   *   ★★ **記録のためだけに持ち回す。** ★ 成否の判定には使わない（判定は読み直しての照合）。
   */
  createMessage?: string;
  /**
   * ★★★★ 書き込みの応答の正体（HTTPの番号・題・差し戻しかどうか）。★ 記録のためだけ。
   *   ★ 2026-09-09 の実弾で「届いたが登録されない・メッセージも無い」に当たり、
   *     そこから先が推測になったので足した。
   */
  createDiag?: string;

  // ── ここから下は intent='girl_edit' のときだけ入る（第415便）──
  /** ★★★ 更新する相手（駅ちかの castId）。★ **1人だけ。** ★ 空なら何もせず終わる */
  editCastId?: string;
  /** 記録に出す名前（フクエス側） */
  editName?: string;
  /** ★ 送る内容（呼び出し側が DB から作る） */
  editValues?: EkichikaGirlEditValues;
  /** ★ true のときだけ送る。★ 無ければ試し打ち */
  editApply?: boolean;
  /** 段。undefined＝これから読む ／ 'verify'＝送ったあとの読み直し */
  editStage?: 'verify';
  /** ★ 送った組と変わる欄（★ 照合に使う） */
  editPlan?: EditPlan;
  /**
   * ★ 第1548便: プロフィールを送った直後の駅ちかの応答（★ 保存を断ったときの理由を記録に残すため）。
   *   ★ ラビリンス様のみさきさんで、10欄とも保存されず理由が分からなかった（2026-10-17）。
   */
  editPostStatus?: number;
  editPostLocation?: string;
  editPostMessage?: string | null;
  /**
   * ★★ 第1549便: プロフィールが断られたあとに写真を入れに行った（＝写真が入ったら、プロフィールをもう1回だけ送る）。
   *   ★ 駅ちかは1枚目の写真が無い子のプロフィールを保存しないのに、こちらは「プロフィール → 写真」の順で送っていた。
   */
  editRetryAfterPhoto?: boolean;
  /** ★ 第1549便: もう1回送ったあと（★ 2回目は送り直さない＝回り続けない） */
  editRetried?: boolean;
  /**
   * ★★ 第420便: まとめて更新の残り（★ 1回のログインで順に回す）。★ 1人終わるたびに先頭を取り出す
   *   ★ 1人が止まっても次の人へ進む。★ ログイン・セッション切れは全体を止める
   */
  editQueue?: Array<{ castId: string; name: string; values: EkichikaGirlEditValues; therapistId?: number; photos?: PhotoSyncOp[]; photoSkipped?: string[] }>;
  /** ★ 第421便: フクエス側の番号（★ 写真を送った記録に使う） */
  editTherapistId?: number;
  /** ★★ 第421便: プロフィールのあとに合わせる写真の枠（★ 変わった枠だけ・呼び出し側が記録と比べて作る） */
  editPhotos?: PhotoSyncOp[];
  /** ★ 第421便: 用意できず送らない写真の理由（★ 黙って落とさない） */
  editPhotoSkipped?: string[];
  /** ★★ 第421便: いま写真を合わせている最中（★ read_photo_page の段を photoSync の道へ回す） */
  photoSync?: boolean;
  /** ★ まだ合わせていない枠 */
  photoSyncOps?: PhotoSyncOp[];
  /** ★ いま合わせている枠 */
  photoSyncCur?: PhotoSyncOp;
  /** ★ この人で消した枠（★ まとめの記録のため） */
  photoRemoved?: number[];
  /** ★★ 第426便: 駅ちかにしか無い写真のため触らなかった枠（★ まとめの記録のため） */
  photoKept?: number[];

  // ── ここから下は intent='cast_edit' のときだけ入る（第430便）──
  /** ★★★ 更新する相手（エステ魂の cast_id）。★ 1人だけ */
  castEditCastId?: string;
  castEditName?: string;
  castEditTherapistId?: number;
  castEditValues?: EsutamaCastEditValues;
  /** ★ true のときだけ送る。★ 無ければ試し打ち */
  castEditApply?: boolean;
  /** ★ 第434便: 'photo'＝写真を合わせるために読む／'photo_deleted'＝消したあとの読み直し */
  castEditStage?: 'verify' | 'photo' | 'photo_deleted';
  /** ★★ 第434便: 写真を合わせる材料（★ コネックエフの並び・送った記録・消す許可） */
  castEditPhotos?: EsutamaEditPhotos;
  /** ★ 第434便: いま写真の段にいる（★ プロフィールの段へ戻らない） */
  castEditInPhoto?: boolean;
  castEditPhotoPlan?: { keep: number; deleteSlots: number[]; addFrom: number };
  castEditPlan?: EsutamaEditPlan;
  /** ★ 飛ばされた先（★ 同じ方の編集ページだと言い切れるときだけ使う） */
  castEditPageUrl?: string;
  castEditHops?: number;
  castEditOpenedAs?: 'normal' | 'disabled' | 'followed';
  castEditSaveStatus?: number;
  /** ★ まとめて更新の残り */
  castEditQueue?: Array<{ castId: string; name: string; values: EsutamaCastEditValues; therapistId?: number; photos?: EsutamaEditPhotos }>;
  articleShopId?: string;
  /** ★ ①article_image.json が返した識別子 */
  articleImgB?: string;
  /**
   * ★ ②article_crop.json が返した識別子。
   * ★★★ **これが入っていることが「もう上げ終わった」の印**（★ 編集ページを読み直しても二度上げない）
   */
  articleImgS?: string;
  /**
   * ★★★ 送ったタイトル。★ **読み返しで突き合わせるために持ち回す。**
   *   ★ 「送った」と「載った」を分けるのに要る（第136便）。
   */
  articleSentTitle?: string;
  /**
   * ★ 相手の言葉のカテゴリー名（速報NEWS・新人速報…）。★ 一覧から拾う。
   *   ★★ 記録に「駅ちかの新人速報」と書くために持ち回す（第156便）。
   */
  articleWhere?: string;
  /**
   * ★★★ その枠が公開ページに出るか（第156便・2026-09-05 に実弾で分かった）。
   *   ★ true / false のときだけ入れる。★ 分からなければ**入れない**（undefined）。
   *   ★★ 非表示の枠に送っても公開ページには出ない。★ そのことを読み返しの記録に必ず出す。
   */
  articleVisible?: boolean;

  // ── ここから下は intent='diary_read' のときだけ入る（第94便）──
  /** いま読みに行っている一覧のページ番号（1始まり）。★ ページ送りで遡るときに使う */
  diaryPage?: number;
  /**
   * これから開く日記の残り。★ 先頭から1件ずつ開く。★ 空になったら終わり。
   * ★★ 投稿日時を一緒に持ち回すのは、**詳細ページに投稿日時が無いから**。
   *   ★ 記録（salon_diary_imports.posted_at）に残すには、一覧で見た値を運ぶしかない。
   */
  diaryQueue?: DiaryQueueItem[];
  /** いま開いている日記の投稿日時（一覧で見た値）。★ 記録に残すために詳細の段まで運ぶ */
  diaryPostedAt?: string | null;
  /** 初回の遡り範囲。★ これより古い投稿は開かない。★ 通常運転では入れない（1ページ目だけ） */
  diarySince?: string | null;
  /** あと何ページ遡ってよいか。★ 暴走の歯止め */
  diaryPagesLeft?: number;
  /**
   * ★ 第897便: この時刻【より前】に書かれた日記だけ開く（★ 途中で「フクエスで書く」に切り替えた店）。
   *   ★ 切り替えた後の日記は、フクエスから駅ちかへ送ったもの＝取り込むと二重になる。
   */
  diaryUntil?: string | null;
  /** ★ 第897便: 自動の遡り（salons.diary_backfill_since）の周か。★ 入りきったら列を空に戻す */
  diaryBackfill?: boolean;
  /**
   * ★ 第1140便: 移行期間の取り込み（salons.diary_mixed_since）。★ 入口が 'fukues' の店で、駅ちかで書かれた日記だけ取り込む周。
   *   ★ 入っているときだけ、日記を保存する前に「フクエスで書いたものの写しか」をセラピストごとに見る。
   */
  diaryMixedSince?: string | null;
  /**
   * ★★★ いま開きに行っている日記ID。
   *   ★ 応答を読むときに **パーサへ渡して突き合わせる**。★ 別の日記が返っていたら止めるため。
   */
  diaryId?: string;

  // ── ここから下は intent='photo_push' のときだけ入る（第107便）──
  /** 駅ちかの girl_id（= castId） */
  photoGirlId?: string;
  /** 画像の枠（image_set_id 1〜8） */
  photoSlot?: number;
  /** 送る写真の在処（フクエスの Storage）と寸法。★ VPS はここから取る */
  photoFile?: { bucket: string; path: string; filename: string; contentType: string; width: number; height: number };
  /** ②大画像の 3:4 の範囲（実寸）。無ければ中央 */
  photoMainRect?: Rect;
  /** ③サムネイルの正方形（300×400 の空間）。無ければ駅ちかの既定（中央 180×180） */
  photoThumbRect?: Rect;
  /** いまどの段のために編集ページを読みに行っているか。★ 'verify' は第246便・'probe' は第248便で足した */
  photoStage?: 'probe' | 'upload' | 'crop_main' | 'crop_thumb' | 'verify' | 'sync' | 'sync_deleted';
  /**
   * ★★★★★★ 【第248便】**枠1（トップ画像）へ入れてよい**という明示。
   *   ★ 既定は無し ＝ 今までどおり枠1へは入れない（★ 何も書かなければ振る舞いは1つも変わらない）。
   *   ★★ 入っていても、通すのは **8枠すべてが空き**のときだけ（＝登録直後の方）。★ そこは読み直して確かめる。
   *     ★ 「枠1だけ空き」では通さない。★ その方は**写真を持っている既存の方**かもしれず、
   *       トップ画像をこちらの判断で決めてしまわないため（設計メモ 追記 K-5）。
   *   ★★★ 枠1以外を指名しているときは効かせない（K-5 の3）。★ 入口でも中継でも両方で弾く。
   */
  photoTop?: boolean;
  /** 直近の応答の src（①の大画像 → ②の 3:4 → ③のサムネイル） */
  photoSrc?: string;
  /**
   * ★★★★★★ 【第246便】**送る前の枠の状態**。★ 照合の相手はこれ。
   *   ★ 第107便のままだと、最後の申告は `ctx.photoSlot`（送った枠）を書き写しているだけだった。
   *     ★★ つまり相手が別の枠へ入れても気づけない。★ エステ魂で嘘の申告を止めたのは照合だった（第244便）。
   *   ★★★ 「送った枠が入ったか」だけでなく **他の枠が変わっていないか**も見る。
   *     ★ そのために、真偽ではなく `image` の生の値ごと覚えておく（★ 差し替えを見つけるため）。
   */
  photoSlotsBefore?: PhotoSlotState[];
  /**
   * ★★★★★★ 【第253便】**まだ送っていない写真の列**（★ 2枚目以降）。
   *   ★ 先頭から1枚ずつ。★ 1枚ぶんの流れ（read → upload → crop → read → verify）が
   *     ok で終わるたびに、ここから次を取り出して**もう一周**する。
   *   ★★★ 対応づけは【番号固定】… `profile_images` の N枚目 → 駅ちかの枠N（設計メモ §0 ①）。
   *     ★ 詰めない。★ ずらさない。★ その枠が埋まっていたら**その1枚だけ飛ばす**。
   *   ★★★★★ **この列が無いときは、今までと1文字も振る舞いが変わらない。** ★ それがこの便の安全装置。
   */
  photoQueue?: Array<{
    slot: number;
    file: { bucket: string; path: string; filename: string; contentType: string; width: number; height: number };
    mainRect?: Rect;
    thumbRect?: Rect;
  }>;
  /**
   * ★★★★★★ 【第253便】**複数枚のつもりで走っている**という明示（`all=true`）。
   *   ★ これが立っているときだけ「埋まっている枠は飛ばして次へ」になる。
   *   ★★★ 単発（1枠を指名して送る）では、今までどおり `slot_occupied` で**止める**。
   *     ★ 「この枠へ入れて」と言った人に、黙って別の枠の話を続けない（設計メモ §4 ④）。
   */
  photoMulti?: boolean;
  /** ★ この流れで入れ終わった枠（★ まとめの記録のため） */
  photoPut?: number[];
  /** ★★ 既に写真が入っていて**送らなかった**枠。★ 黙って落とさないために必ず残す（第250便 §2 と同じ考え） */
  photoSkippedSlots?: number[];

  // ── ここから下は intent='diary_push' のときだけ入る（第130便・エステ魂）──
  /**
   * ★★★ 送る相手（フクエス側の therapist_id・第133便）。
   *   ★ 運営の口が【1人だけ】指定する。★ 一覧を読んだあと、DB 側がこの人だけを選ぶ。
   *   ★★ 入っていなければ何も送らない（＝ここが実弾の安全装置）。
   */
  esutamaDiaryTherapistId?: number;
  /** 送る相手（エステ魂の cast_id）。★ 数字だけ */
  esutamaDiaryCastId?: string;
  /** ★★★ 送る相手の名前。★ 代理ログイン後に画面と突き合わせる（別人に入っていないか） */
  esutamaDiaryCastName?: string;
  /** フクエス側の日記ID。★ 送った印を書く相手を取り違えないため、最後まで運ぶ */
  esutamaDiaryPostId?: string;
  /** 送る中身。★ 題名と本文とカテゴリ。★ 秘密ではない（店舗様が書いたもの） */
  esutamaDiaryDraft?: { title: string; content: string; categoryId?: string };
  /**
   * ★ 第1941便: エステ魂の写メNote（決めた間隔で1件ずつ・lib/esutamaNote.ts）。intent は diary_auto・provider='esutama'。
   *   ★ これがあるときは、魂セラピスト一覧を読んだあと planEsutamaNote が相手を決める（写メ日記の転送 planEsutamaDiary には行かない）。
   *   ★ 結果は conecf_esutama_notes に書く。images は salon-images の置き場（公開 URL は流れの中で作る）
   */
  esutamaNote?: { index: number; nextIndex: number; therapistId: number; title: string; body: string; categoryId: string; images: string[] };
  /**
   * ★ 第2036便: 写メNote を送れたあと、同じ方の「同じ題名・同じ本文」の前の写メNote を消すか（conecf_esutama_notes.dedupe）。
   *   ★ 段の並びと決まりは lib/esutamaNoteDedupe.ts。
   */
  esutamaNoteDedupe?: boolean;
  /** ★ 第2036便: 前の写メNote を消す段の途中の状態（lib/esutamaNoteDedupe.ts の NoteDedupeState） */
  esutamaNoteDd?: import('./esutamaNoteDedupe').NoteDedupeState;
  /**
   * ★★★ 第1284便: この日記に付ける写真の【場所】（フクエスの保管庫の公開 URL・先頭から3枚まで）。
   *   ★ 写真の中身（base64）は文脈に入れない。★ 投稿の段を積む直前に、呼び出し側（app/lib/media/relayFlow.ts）が
   *     取ってきて整え、その1回の送信の本文にだけ載せる（文脈は段ごとに保存されるので、重いものを持ち回らない）。
   */
  esutamaDiaryPhotoUrls?: string[];
  /** ★ 第1284便: いま送った投稿に付けた写真の枚数（投稿の段を積むときに入る） */
  esutamaDiaryPhotoCount?: number;
  /** ★ 第1284便: 用意できなかった・入り切らなかった写真の枚数 */
  esutamaDiaryPhotoSkipped?: number;
  /** ★ 第1284便: 写真つきで断られたので、文章だけで送り直している（★ 1回だけ。写真はもう付けない） */
  esutamaDiaryPhotoRetried?: boolean;
  /** 投稿ページで拾った ctk。★ POST を組むまでの間だけ持つ */
  esutamaDiaryCtk?: string;
  /**
   * ★★★ 代理ログインに入ったか。★ true なら【何があっても end_proxy を通す】。
   *   ★ 本人のセッションを残さない。★ 失敗しても、途中で止めても、必ず戻す。
   */
  esutamaProxyOpen?: boolean;
  /** ★ 途中で止めた理由。★ end_proxy を通したあとで stop に落とすために運ぶ */
  esutamaDiaryStopNote?: string;
  /** ★ 投稿の POST が通ったか。★ 「載ったか」は読み返しで確かめる（ここでは決めつけない） */
  esutamaDiaryPosted?: boolean;
  /**
   * ★★★ 投稿の判定（第137便）。★ 印の状態をここから決める。
   *   'sent' … 送れた ／ 'rejected' … 送れていない（★ あとで再挑戦する）
   *   'unknown' … 判定できない（★ 二度と送らない）
   * ★ 入っていなければ【POST まで届かなかった】＝ rejected として扱う（何も送っていない）。
   */
  esutamaDiaryVerdict?: 'sent' | 'rejected' | 'unknown';
  /**
   * ★★★ 送った印（diary_post_sent）を【立てたか】（第133便）。
   *   ★ 印は送る【前】に立てる（消せない相手に二度送らないため）。
   *   ★★ だから **送れずに終わったら消す**。★ この旗が無いと、消してよいか判断できない。
   *   ★ 「指定された diaryId が文脈にある」だけでは足りない（まだ立てていないかもしれない）。
   */
  esutamaDiaryMarked?: boolean;

  // ── ここから下は intent='sokuhime_*' のときだけ入る（第214便）──
  /** 試し打ちか実弾か。★ 既定 false（読んで計画を記録するだけ・駅ちかを触らない） */
  sokuhimeApply?: boolean;
  /** 運営／店舗が1人だけ試すときの相手（フクエス側の therapist_id）。★ auto では入れない */
  sokuhimeTherapistId?: number;
  /**
   * いま何をしているか。★ read_sokuhime の応答をどう扱うかを決める。
   *   'verify_batch' … ★ 第327便。6人ぶん送り終えたあとの【1回だけの】読み直し。まとめて照合する。
   *   'verify_set' / 'verify_del' … ★ 第327便より前の形（1人ずつ照合）。★ 積み残しの job が通り抜けるために残す。
   */
  sokuhimeStage?: 'plan' | 'verify_set' | 'verify_del' | 'verify_batch';
  /** 押す相手（計画で決まる）。★ いま扱っている1人 */
  sokuhimeTarget?: { therapistId: number; name: string; castId: string; slotIndex: number; oldGirlId: string | null; oldSokuikuId: string | null; untilUnix: number | null };
  /**
   * ★★★ まだ押していない人の列（第327便）。★ sokuhimeTarget の【次】から。
   *   ★ 1人ぶん（確認→設定）が終わるたびに先頭を取り出して sokuhimeTarget に移す。
   */
  sokuhimeQueue?: Array<{ therapistId: number; name: string; castId: string; slotIndex: number; oldGirlId: string | null; oldSokuikuId: string | null; untilUnix: number | null }>;
  /** ★★★ 設定の POST が通った人（第327便）。★ 最後の読み直しでまとめて照合し、通った人だけ記録に残す */
  sokuhimeSetDone?: Array<{ therapistId: number; name: string; castId: string; slotIndex: number; untilLabel: string }>;
  /** 消す相手（計画で決まる）。★ いま扱っている1件 */
  sokuhimeDel?: { castId: string; slotIndex: number; sokuikuId: string | null; expiresAtUnix: number | null };
  /** ★★★ まだ消していない枠の列（第327便）。★ sokuhimeDel の【次】から */
  sokuhimeDelQueue?: Array<{ castId: string; slotIndex: number; sokuikuId: string | null; expiresAtUnix: number | null }>;
  /** ★★★ 解除の POST が通った枠（第327便）。★ 最後の読み直しでまとめて照合する */
  sokuhimeDelDone?: Array<{ castId: string; slotIndex: number }>;
  /** #hide_shop_id・#preceding_flg・回数（ページから） */
  sokuhimeShopId?: string;
  // ── ここから下は intent='bump_auto' / 'bump_push' のときだけ入る（第1305便）──
  /** 自動の設定（bump_auto のとき・周が DB から入れる）。★ 読んだ最終更新日で押すかを決め直すのに使う */
  bumpSetting?: BumpSetting;
  /** 店舗様がコネックエフで押した（bump_push）。★ 間隔は見ない。残り0回なら押さない */
  bumpForce?: boolean;
  /** 押す前に読んだ値（トップから）。★ 押したあとの記録に使う */
  bumpBefore?: { remaining: number | null; quota: number | null; lastAt: string | null };
  /** ★ 第1798便: エステ魂の集客ワンクリックアピールで、いま押している行（既定は店舗情報）と、このあと続けて押す行 */
  esutamaAppealRow?: string;
  esutamaAppealQueue?: string[];
  /** その行を押す前に読んだ値（クーポン・体験談の成否に使う） */
  esutamaAppealRowBefore?: { remaining: number | null; lastAt: string | null };
  /** 店舗情報の結果（押せた／押せなかった）と、続けて押せた行の名前 */
  esutamaAppealShop?: { ok: boolean; remaining: number | null; lastAt: string | null };
  esutamaAppealExtra?: string[];
  /**
   * ★ 第1930便（2026-11-11・カッキーさん「店舗情報・クーポン情報・お店体験談を3つに分けて」）: 行ごとの設定で押すとき、押す行だけ。
   *   入っていれば「店舗情報で決めてほかを続けて押す」作りは使わず、ここの行（残りがあるもの）だけを順に押す
   */
  esutamaAppealOnly?: string[];
  /** ★ 第2089便: 時刻指定の上位表示・集客アピールが順番待ちのまま取りやめになったとき、「済み」の印を元に戻すための控え（書いた値 → 戻す値） */
  waitUndo?: { rows: Array<{ rowKey: string | null; wrote: string; timesDoneAt: string | null; autoAt: string | null }> };
  /** その流れで押した行の結果（行ごと） */
  esutamaAppealResults?: Record<string, { ok: boolean; remaining: number | null; lastAt: string | null }>;
  // ── ここから下は エステ魂【オプション】（第1799便）のときだけ入る（intent は bump_push / bump_auto）──
  /** 押すオプション（shop_boost / cast_appeal / job_appeal）。force … 店舗様がコネックエフで押した */
  esutamaOpt?: { key: string; force?: boolean };
  /** 押す前に読んだ値（残り回数・押すセラピスト） */
  esutamaOptBefore?: { remaining: number | null; castId: string | null; castName: string | null; lastAt: string | null };
  /** ★ 求人ワンクリックアピール: いま押している行・このあと押す行・押せた行の名前 */
  esutamaOptRow?: string;
  esutamaOptQueue?: string[];
  esutamaOptDone?: string[];
  // ── ここから下は エステ魂【オプション】の投稿（第1811便・リアルタイム集客）のときだけ入る（intent は bump_push / bump_auto）──
  /** 投稿の種類・送る文章。force … 店舗様がコネックエフで押した */
  esutamaPost?: { key: string; title: string; body: string; force?: boolean; image?: { path: string; index: number }; images?: Array<{ path: string; index: number }> };
  /** 送る前に画面を読んだ時刻（履歴で今回のものか見分ける） */
  esutamaPostSentAt?: string;
  /** ★ 第1812便: 画像を付けるときの、投稿の画面の中身（ctk・brws_shop_id・欄）と、切り抜いた画像の場所 */
  esutamaPostPage?: { ctk: string | null; shopId: string | null; fields: Array<[string, string]>; problems: string[] };
  esutamaPostImageUrl?: string;
  /** ★ 第1822便: 切り抜けた画像（順に）と、試した画像の数 */
  esutamaPostImageUrls?: string[];
  esutamaPostImgTried?: number;
  /** ★ 第1814便: 画像を付けられなかった理由（結果に残して原因を見る） */
  esutamaPostImageProblem?: string;
  // ── ここから下は intent='sort_push' のときだけ入る（第1557便）──
  /** コネックエフの並び（上から順の、そのサイトの番号） */
  sortWant?: string[];
  /** 'verify' … 送ったあとの読み直し */
  sortStage?: 'verify';
  /** 並びに入れた（サイトにいた）人数 */
  sortMatched?: number;
  sokuhimePrecedingFlg?: string;
  sokuhimeRemaining?: number | null;
  /** 相手が返した終了時刻の文字（"HH:MM"）。★ 照合の段で記録に残す */
  sokuhimeToppriorityTime?: string;

  // ── ここから下は intent='sokusera_*' のときだけ入る（第143便）──
  /** 即セラをONにする相手（フクエス側の therapist_id）。★ 周が1人だけ選ぶ */
  esutamaSokuseraTherapistId?: number;
  /** エステ魂の cast_id */
  esutamaSokuseraCastId?: string;
  /** ★★★ 突き合わせに使う名前。★ 【エステ魂側の名前】（第134便の教訓） */
  esutamaSokuseraCastName?: string;
  /**
   * ★★★ 送った「ひとこと呼びかけ」。★ 読み返しで消えていないか見る。
   *   ★ 2026-09-04 に空で送って本人の呼びかけを消した事故がある。
   */
  esutamaSokuseraSentMessage?: string;
  /** ★ 読み返しでONを確かめられたか */
  esutamaSokuseraOn?: boolean;
  /** ★ 途中で止めた理由。★ end_proxy を通したあとで stop に落とすために運ぶ */
  esutamaSokuseraStopNote?: string;

  // ── ここから下は エステ魂（provider='esutama'）のときだけ入る（第109便）──
  /** ログイン画面で拾った csrf。★ ログイン POST を組むまでの間だけ持つ */
  esutamaCsrf?: string;
  /** 送る人と日付ごとの範囲（esutamaPlan.planEsutamaWork の people）。★ 名簿を読んだあと DB 側が入れる */
  esutamaPeople?: EsutamaPerson[];
  /** いま何人目を処理しているか（0始まり） */
  esutamaIndex?: number;
  /** 保存したあと照合で確かめる「変えた日とその見た目」 */
  esutamaExpect?: Array<{ dateISO: string; after: string }>;
  /** 変更があった人数／保存できた人数（done のまとめ用） */
  esutamaChanged?: number;
  esutamaSaved?: number;
  /**
   * ★ 第1274便: 自動（work_auto）で「出勤がすべて無くなる書き換え」を止めるか（lib/esutamaPlan.ts の shouldHoldEsutamaClears）。
   *   true のときだけ止める。★ フクエス側の出勤が全員ぶん空のときだけ true になる。
   */
  esutamaHoldClears?: boolean;
  // ── 第110便: 店舗の画面「出勤を送る」に出すための材料 ──
  /** 計画の窓（14日の 'YYYY-MM-DD'）。diff の dayIndex はこの添え字 */
  esutamaWindow?: string[];
  /** ここまでに見つかった「変わるところ」（人ごとに足していく） */
  esutamaDiffs?: EsutamaDiffRow[];
  /** 送らない人の理由（計画の段で決まる） */
  esutamaBlocked?: string[];
  /** 時刻を寄せた等の注記 */
  esutamaNotes?: string[];
  /**
   * ★★ 第1696便（A-1・エステ魂の幽霊出勤）: この流れで読んだ方のうち、終わった時点でエステ魂に出勤（○）が1つでも残っている方の castId。
   *   読んだときに控え（workingBefore > 0）、送って照合できたら照合後の表で付け直す。計画と一緒に保存され、次の計画が使う
   */
  esutamaActive?: string[];
  /**
   * ★★ 人が画面で見て承認した内容（castId → その人の変更の鍵）。work_push で店舗が押したときだけ入る。
   *   ★ 読み直した結果がこれと違えば、その人は送らない（駅ちかの指紋と同じ守り・人ごと）。
   *   ★ undefined は「運営の口」（照合しない）。★ 空 {} とは別物
   */
  esutamaApproved?: Record<string, string>;

  /** ★ 第2174便: 公式HP（すぐるくん）のお店のドメイン（lib/suguruHosts.ts の表にあるものだけ）。provider='suguru' のときだけ入る */
  suguruHost?: string;
  /** ★ 第2176便: 公式HP（すぐるくん）の出勤を読んで比べるための材料（読むだけ）。日付の並び／日付 → 番号 → 'HH:MM-HH:MM' か '─'／番号 → 名前 */
  suguruWindow?: string[];
  suguruWant?: Record<string, Record<string, string>>;
  suguruNames?: Record<string, string>;
  suguruPeople?: number;
  suguruBlocked?: string[];
  suguruNotes?: string[];
  /** ★ 第2178便: 出勤を送るとき（work_push / work_auto）。まだ送っていないマスの列（先頭から1つずつ）・送る予定の数・送れた数・送れなかったマス・自動で止めた「消すだけ」の数 */
  suguruQueue?: Array<{ castId: string; date: string; attend: boolean; start: string; end: string; name: string; dayIndex: number; before: string; after: string }>;
  suguruChanged?: number;
  suguruSaved?: number;
  suguruSaveFailed?: string[];
  suguruHeld?: number;
  /** フクエス側の出勤が全員空のとき true（自動の周では「消すだけ」を送らない） */
  suguruHoldClears?: boolean;
  /** ★ 第2177便: 保存の試し（運営だけ・1マス送って戻す）。入っているときだけ、一覧のあと試しの道に入る。castId・date は選んだマス */
  suguruTest?: { castId?: string; date?: string; setStatus?: number; setBody?: string; entered?: boolean; enteredLabel?: string; clearStatus?: number };
  // ── ここから下は 全国エステランキング（provider='zenkoku'）のときだけ入る（第1769便）──
  /** 送る日（営業日の 'YYYY-MM-DD'・7日分） */
  zenkokuWindow?: string[];
  /** ★ 第1810便: 待機中の周（その日の出勤時間に入った方を全員待機中にする）。営業日と、このあと押す方 */
  zenkokuWait?: { dateISO: string; queue?: Array<{ gid: string; rowId: string; name: string }>; done?: string[]; failed?: string[]; already?: number };
  /**
   * ★ 第1831便: ニュース・おすすめセラピスト（lib/zenkokuOptionFlow.ts）。
   *   news … item（この時刻に送る1件）／ recommend … items（入れ替えるリスト）と nextIndex。target は段の途中で入る
   */
  /**
   * ★ 第1840便: 駅ちかの動画投稿（lib/ekichikaMovieFlow.ts）。videoUrl は conecf-videos の署名付き URL（VPS が直接取る）。
   *   csrf・girlId・deleted は段の途中で入る
   */
  ekichikaMovie?: { index: number; girlName: string; title: string; body: string; deleteSame: boolean; videoUrl: string; videoType: string; csrf?: string; girlId?: string; deleted?: number };
  /** ★ 第1844便: 駅ちかのプラチナムマガジン（lib/ekichikaMagazineFlow.ts）。at（配信日時の表示）は段の途中で入る */
  ekichikaMagazine?: { index: number; title: string; body: string; at?: string };
  /** ★ 第1917便: ココアの店長ブログ「動画の記事」（lib/cocoaMovieFlow.ts）。slot＝ココアのアカウント（A=1・B=2・C=3＝駅ちかの枠）。ck 以降は段の途中で入る */
  cocoaMovie?: { slot: number; ck?: string; lid?: string; sourceId?: string; title?: string; remaining?: number; postedMsg?: boolean; followed?: boolean; newId?: string; deleteQueue?: CocoaBlogRow[]; deleted?: number };
  /** ★ 第1846便: 駅ちかの店舗メイン／ランキングの入れ替え（lib/ekichikaRankImageFlow.ts）。plan・step は段の途中で入る */
  ekichikaRankImage?: { index: number; nextIndex: number; main: string; ranking: string; plan?: Array<{ target: 'main' | 'ranking'; id: string; old: string; name: string }>; step?: number };
  /** ★ 第1865便: 全国エステランキングへ1人登録（lib/zenkokuGirlCreateFlow.ts）。before・gid・slots・photoAt・verify は段の途中で入る */
  zenkokuCreate?: { therapistId: number; values: { nickname: string; age: string; tall: string; bust: string; waist: string; hip: string; cup: string }; photos: Array<{ bucket: string; path: string }>; before?: string[]; gid?: string; slots?: number[]; photoAt?: number; verify?: boolean; /** ★ 第2027便: 保存の応答（断られた理由を記録に残すため） */ saveStatus?: number; saveMsg?: string };
  /** ★ 第2064便: 全国エステランキングの写真の差し替え（lib/zenkokuPhotoFlow.ts・intent='girl_edit'）。1回のログインで選んだ方を順に */
  zenkokuPhotos?: ZenkokuPhotosCtx;
  zenkokuOpt?: { key: 'news' | 'recommend'; force?: boolean; readAt?: string; item?: { title: string; body: string; image: string | null }; items?: Array<{ name: string }>; nextIndex?: number; target?: { gid: string; name: string; index: number } };
  // ── ここから下は バニラ（provider='vanilla'）のときだけ入る（第1903便）──
  /** ログインの印（URL の entry_sid・entry_time）。★ ログインの応答で入る。以後のページはこの2つを付けて開く */
  vanilla?: { sid: string; time: string };
  /** 店長ブログの1本（lib/vanillaBlogFlow.ts）。index … items の何番目か／prevId … 前にコネックエフが出した記事（消す相手）／newId … 今出した記事 */
  vanillaBlog?: { item: { title: string; body: string; image: string | null }; index: number; deleteOld: boolean; prevId: string | null; force?: boolean; readAt?: string; newId?: string };
  // ── ここから下は はじめての風俗アルバイト（provider='job109'）のときだけ入る（第2073便）──
  /** 上位表示ボタン（lib/job109BumpFlow.ts）。before … 押す前の残り回数と前回の操作時間（押したあとに比べる） */
  job109Bump?: { force?: boolean; readAt?: string; before?: { remaining: number; lastTime: string } };
  /** いま何日目か（zenkokuWindow の添字） */
  zenkokuDayIndex?: number;
  /** 日付 → girl id → あるべき姿（'HH:MM-HH:MM' ／ '─'）。★ DB 側が名簿を読んだあと入れる。★ ここに無い人は触らない */
  zenkokuWant?: Record<string, Record<string, string>>;
  /** 計画に入った人数（結びついている方） */
  zenkokuPeople?: number;
  /** 残っている違い（読むだけなら「送ると変わる所」、送ったあとなら「送れずに残った所」） */
  zenkokuDiffs?: EsutamaDiffRow[];
  zenkokuChanged?: number;
  zenkokuSaved?: number;
  zenkokuBlocked?: string[];
  zenkokuNotes?: string[];
  /** 保存した日の「こうなっているはず」（照合に使う） */
  zenkokuExpect?: Record<string, string>;
  /** 自動のとき「出勤を消すだけ」の変更を止めるか（フクエス側が全員空のとき） */
  zenkokuHoldClears?: boolean;
  /** 止めた数（記録のため） */
  zenkokuHeld?: number;
};

/** 店舗の画面に出す「変わるところ」1行（第110便）。★ media_work_plans.diff と同じ形（girlId=castId） */
export type EsutamaDiffRow = { castId: string; name: string; dayIndex: number; before: string; after: string };

/** エステ魂の流れが終わったときのまとめ（第110便）。DB 側が media_work_plans に書く */
export type EsutamaPlanSummary = {
  /** 'work_dryrun' なら「これから送る内容」、送ったあとなら「送らずに残った内容」 */
  window: string[];
  diffs: EsutamaDiffRow[];
  blocked: string[];
  notes: string[];
  people: number;
  changed: number;
  saved: number;
  /** 人が押して送ってよいか（送らない理由が無く、変更がある） */
  sendable: boolean;
  fingerprint: string;
  /** ★ 第1696便: 終わった時点でエステ魂に出勤（○）が残っている方の castId（RelayFlowContext.esutamaActive） */
  activeCastIds?: string[];
};

export type FlowAudit = {
  event: MediaAuditEvent;
  outcome: MediaAuditOutcome;
  /** 省略すると defaultAuditSummary が店舗向けの1行を組み立てる */
  summary?: string;
  detail?: AuditDetail;
};

/** ★ 第421便: 駅ちかの画像の枠へ合わせ終えた1件 */
export type PhotoSynced = { therapistId: number; imageSlot: number; sourceUrl: string | null };
/** ★★ 第434便: エステ魂の写真を合わせる材料（★ want はコネックエフの並び・had は 枠→送った写真） */
export type EsutamaEditPhotos = { want: Array<{ bucket: string; path: string }>; had: Record<number, string>; allowRemove: boolean };

export type FlowNextRequest = {
  purpose:
    | 'read_work' | 'write_work' | 'verify_work' | 'read_girls' | 'read_maillist'
    // ★ 即ヒメ設定画面（第213便）。★ 読むだけ
    | 'read_sokuhime'
    // ★★★ 駅ちかから1人削除する（第228便）。★ 取り返しがつかない
    | 'girl_delete'
    // ★★ 駅ちかにセラピストを1人 登録する（第234便）。★ girl_create だけが相手に人を増やす
    | 'girl_create_form' | 'girl_create'
    // ★★★★ 突き返された先を読んで、赤字をそのまま記録に残す段（第234便の修正5）
    | 'girl_create_msg'
    // ★★★ 駅ちかの女の子プロフィールを更新する（第415便）。★ girl_edit だけが書き換える
    | 'girl_edit_form' | 'girl_edit'
    // ★★★ エステ魂のプロフィール更新（第430便）。★ esutama_edit_save だけが書き換える
    | 'esutama_edit_form' | 'esutama_edit_save'
    // ★ 即ヒメを押す／消す（第214便）。★ ajax 3本
    | 'sokuhime_check' | 'sokuhime_set' | 'sokuhime_del'
    // ★ 駅ちかの新着情報（第155便）。★ 名前を分けることで、既存の段の判定に一切触らない
    | 'article_list' | 'article_read' | 'article_save' | 'article_verify'
    // ★ 写メ日記の段（第94便）。★ 読むだけ
    | 'read_diary_list' | 'read_diary_detail'
    // ★ エステラブの段（第78便）。★ 名前を分けることで、駅ちかの段の判定に一切触れない
    | 'esulove_therapists'
    // ★ 写真の段（第107便）。★ upload_photo だけがファイル付き
    | 'read_photo_page' | 'upload_photo' | 'crop_photo'
    // ★★ 第421便: コネックエフの写真に合わせて1枠消す。★ girl_edit の写真の道からだけ
    | 'delete_photo'
    // ★ 新着情報の画像（第162便）★ ①上げる → ②切る
    | 'article_image' | 'article_crop'
    // ★ エステ魂の段（第109便）。★ 名前を分けることで、駅ちか・エステラブの段の判定に一切触れない
    | 'esutama_login_page' | 'esutama_login' | 'esutama_roster'
    // ★★ エステ魂のセラピスト設定（第229便）。★ 名簿（出勤）とは別の画面。★ 名前を分けて既存の段に触れない
    | 'esutama_cast_list' | 'esutama_cast_hide' | 'esutama_cast_delete' | 'zenkoku_del_list' | 'zenkoku_girl_delete'
    | 'zenkoku_create_list' | 'zenkoku_create_form' | 'zenkoku_create_save' | 'zenkoku_create_find' | 'zenkoku_create_detail' | 'zenkoku_create_photo'
    | 'zenkoku_photo_read' | 'zenkoku_photo_upload' | 'zenkoku_photo_delete' | 'zenkoku_photo_verify' | 'zenkoku_profile_save'  // ★ 第2064便・第2066便: 全国エステランキングの写真の差し替え
    // ★★ セラピストの新規登録（第232便）。★ esutama_cast_create だけが相手に人を増やす
    | 'esutama_cast_form' | 'esutama_cast_create'
    // ★★ エステ魂へ写真を送る（第243便）。★ esutama_photo_save だけが相手の設定を書き換える
    | 'esutama_photo_form' | 'esutama_photo_tmp' | 'esutama_photo_save'
    | 'esutama_work_read' | 'esutama_work_save' | 'esutama_work_verify'
    // ★ エステ魂の写メ日記（第130便）。★ 代理ログインを通るので段が多い
    | 'esutama_sokusera_token' | 'esutama_sokusera_proxy' | 'esutama_sokusera_page'
    | 'esutama_sokusera_start' | 'esutama_sokusera_verify' | 'esutama_sokusera_end'
    | 'esutama_therapist_list' | 'esutama_diary_token' | 'esutama_diary_proxy'
    | 'esutama_diary_page' | 'esutama_diary_post' | 'esutama_diary_end'
    // ★ 第2036便: 写メNote の前の同じ内容を消す。★ esutama_note_delete だけが相手の日記を消す（戻せない）
    | 'esutama_note_list' | 'esutama_note_edit' | 'esutama_note_delete' | 'esutama_note_verify'
    // ★ 第1305便: 駅ちかの上位表示。★ bump_set だけが相手の回数を減らす
    | 'read_bump' | 'bump_set'
    // ★ 第1314便: エステ魂の集客ワンクリックアピール（店舗情報）。★ esutama_appeal_set だけが相手の回数を減らす
    | 'esutama_appeal_read' | 'esutama_appeal_set' | 'esutama_appeal_verify'
    // ★ 第1799便: エステ魂【オプション】（集客ブースト・セラピストアピール）。★ esutama_opt_set だけが相手の回数を減らす
    | 'esutama_opt_read' | 'esutama_opt_set' | 'esutama_opt_verify'
    // ★ 第1811便: エステ魂【オプション】の投稿（リアルタイム集客）。★ esutama_post_set だけが相手に1件増やす
    | 'esutama_post_read' | 'esutama_post_set' | 'esutama_post_verify'
    | 'esutama_post_img_up' | 'esutama_post_img_crop'
    // ★ 第1557便: セラピストの並び順。★ girls_sort / esutama_sort_save だけが相手の並びを書き換える
    | 'girls_sort' | 'esutama_sort_read' | 'esutama_sort_save'
    // ★ 第2026便: 全国エステランキングの並び順。★ zenkoku_sort_save だけが相手の並びを書き換える
    | 'zenkoku_sort_read' | 'zenkoku_sort_save'
    // ★ 第1769便: 全国エステランキング。★ zenkoku_day_save だけが相手を書き換える
    | 'zenkoku_login_page' | 'zenkoku_login' | 'zenkoku_roster' | 'zenkoku_day_read' | 'zenkoku_day_save' | 'zenkoku_day_verify'
    // ★ 第2174便: 公式HP（すぐるくん）。★ この3つは読むだけ（ログインと、セラピスト一覧）
    | 'suguru_login_page' | 'suguru_login' | 'suguru_roster' | 'suguru_sch_read'
    // ★ 第2178便: 出勤を送る。★ suguru_cell_save だけが相手を書き換える（違うマスを1つずつ）
    | 'suguru_cell_save' | 'suguru_sch_verify'
    // ★ 第2177便: 保存の試し。★ suguru_test_set と suguru_test_clear だけが相手を書き換える（選んだ1マスだけ）
    | 'suguru_test_read' | 'suguru_test_set' | 'suguru_test_verify' | 'suguru_test_clear' | 'suguru_test_final'
    // ★ 第1810便: 全国エステランキングの待機中。★ zenkoku_wait_set だけが相手を書き換える
    | 'zenkoku_wait_read' | 'zenkoku_wait_set'
    // ★ 第1831便: 全国エステランキングのニュース・おすすめセラピスト。★ *_set だけが相手を書き換える
    | 'zenkoku_news_read' | 'zenkoku_news_set' | 'zenkoku_news_verify' | 'zenkoku_rec_read' | 'zenkoku_rec_set' | 'zenkoku_rec_verify'
    // ★ 第1840便: 駅ちかの動画投稿。★ ekimovie_delete / ekimovie_post だけが相手を書き換える
    | 'ekimovie_form' | 'ekimovie_list' | 'ekimovie_delete' | 'ekimovie_post' | 'ekimovie_verify'
    // ★ 第1844便: 駅ちかのプラチナムマガジン。★ ekimag_post だけが相手を書き換える
    | 'ekimag_form' | 'ekimag_post' | 'ekimag_verify'
    // ★ 第1917便: ココアの動画の記事。★ cocomov_post / cocomov_delete だけが相手を書き換える
    | 'cocomov_admin' | 'cocomov_login' | 'cocomov_list' | 'cocomov_copy' | 'cocomov_post' | 'cocomov_verify' | 'cocomov_delete'
    // ★ 第1846便: 駅ちかの店舗メイン／ランキング。★ ekirank_set だけが相手を書き換える
    | 'ekirank_read' | 'ekirank_set' | 'ekirank_verify'
    // ★ 第1903便: バニラ（ログイン・店長ブログ）。★ vanilla_blog_post / vanilla_blog_delete だけが相手を書き換える
    | 'vanilla_login' | 'vanilla_top' | 'vanilla_blog_form' | 'vanilla_blog_confirm' | 'vanilla_blog_post' | 'vanilla_blog_list' | 'vanilla_blog_delete'
    // ★ 第2073便: はじめての風俗アルバイト（ログイン・上位表示）。★ job109_boost_push だけが相手を書き換える
    | 'job109_login' | 'job109_boost_read' | 'job109_boost_push' | 'job109_boost_verify';
  method: 'GET' | 'POST';
  url: string;
  headers: Record<string, string>;
  body: string;
  /** ★ ファイル付き POST（第106便）。upload_photo のときだけ。★ 付けるときは body を空にする */
  multipart?: RelayMultipart;
  context: RelayFlowContext;
};

export type FlowOutcome =
  | {
      kind: 'next'; next: FlowNextRequest; audits: FlowAudit[]; note: string;
      /**
       * ★★★★★★ 【第249便】**まだ流れが続くのに、番号だけ先に書いてほしい**とき。
       *   ★ 登録のあと写真まで送る流れ（`withPhoto`）で要る。★ 相手にはもう人が居るのに、
       *     写真の段で止まると **結びつきが書かれないまま終わる** ＝ 次の周でもう1人作る（禁則269）。
       *   ★★★ だから **castId が分かった時点で書く**。★ 流れの終わりを待たない。
       *   ★ 呼び出し側は 'done' と同じ扱いで書く（★ 書き方は1か所のまま）。
       */
      mediaCreated?: { therapistId: number; castId: string; name: string };
      /** ★★ 第421便: 写真を合わせ終えた枠（★ 記録の表に書くのは呼び出し側。sourceUrl=null は行を消す） */
      photoSynced?: PhotoSynced[];
    }
  | {
      kind: 'done'; audits: FlowAudit[]; note: string;
      photoSynced?: PhotoSynced[];
      /** ★ エステ魂の流れの終わりだけ（第110便） */
      esutamaPlan?: EsutamaPlanSummary;
      /**
       * ★ 第1305便: 駅ちかの上位表示の状態（管理画面トップ・押した応答から）。★ 表（salon_import_sources.bump_*）に書くのは呼び出し側。
       *   pressed … この流れで押せたか
       */
      ekichikaBump?: { remaining: number | null; quota: number | null; lastAt: string | null; readAt: string; pressed: boolean };
      /**
       * ★ 第1930便: エステ魂の集客ワンクリックアピールの【行ごと】の状態（読み直した画面の3行ぶん）。
       *   ★ 表（conecf_esutama_appeal_rows）に書くのは呼び出し側。pressed … この流れでその行を押せたか
       */
      esutamaAppealRows?: { readAt: string; rows: Array<{ row: string; remaining: number | null; lastAt: string | null; pressed: boolean }> };
      /** ★ 第1799便: エステ魂【オプション】の結果。★ 表（conecf_esutama_options）に書くのは呼び出し側 */
      esutamaOpt?: { key: string; remaining: number | null; readAt: string; pressed: boolean; outcome: string; lastAt: string | null };
      /** ★ 第1811便: エステ魂【オプション】の投稿の結果。★ 表（conecf_esutama_posts）に書くのは呼び出し側 */
      esutamaPost?: { key: string; readAt: string; posted: boolean; outcome: string; lastAt: string | null; imageIndex: number | null };
      /** ★ 第1831便: 全国エステランキングのニュース・おすすめの結果。★ 表（conecf_zenkoku_options）に書くのは呼び出し側 */
      /** ★ 第1840便: 駅ちかの動画投稿の結果。★ 表（conecf_ekichika_movies）に書くのは呼び出し側 */
      ekichikaMovie?: { index: number; done: boolean; outcome: string; lastAt: string | null; deleted: number };
      /** ★ 第1844便: 駅ちかのプラチナムマガジンの結果。★ 表（conecf_ekichika_magazines）に書くのは呼び出し側 */
      ekichikaMagazine?: { index: number; done: boolean; outcome: string; lastAt: string | null };
      /** ★ 第1917便: ココアの動画の記事の結果。★ 表（conecf_cocoa_accounts の movie_*）に書くのは呼び出し側 */
      cocoaMovie?: { done: boolean; outcome: string; lastAt: string | null; deleted: number };
      /** ★ 第1846便: 駅ちかの店舗メイン／ランキングの結果。★ 表（conecf_ekichika_rankimgs）に書くのは呼び出し側 */
      ekichikaRankImage?: { index: number; nextIndex: number; done: boolean; outcome: string; lastAt: string | null };
      zenkokuOpt?: { key: string; readAt: string; done: boolean; outcome: string; lastAt: string | null; nextIndex: number | null; remaining: number | null };
      /** ★ 第1903便: バニラの店長ブログの結果。★ 表（conecf_vanilla_blog）に書くのは呼び出し側 */
      vanillaBlog?: { readAt: string; done: boolean; outcome: string; lastAt: string | null; nextIndex: number | null; blogId: string | null; deleted: boolean };
      /** ★ 第2073便: はじめての風俗アルバイトの上位表示の結果。★ 表（conecf_job109_bump）に書くのは呼び出し側 */
      job109Bump?: { readAt: string; done: boolean; outcome: string; lastAt: string | null; remaining: number | null };
      /**
       * ★★★ 媒体に1人 登録できた（第232便＝エステ魂／第234便＝駅ちか）。★ **番号を表に書くのは呼び出し側**。
       *   ★ このファイルは DB を知らない。★ 「誰の番号がいくつか」を返すところまでが仕事。
       *   ★★ ここを書き落とすと **次の周でまた同じ人を作る**（二重掲載を自分で作る・禁則269）。
       */
      mediaCreated?: { therapistId: number; castId: string; name: string };
      /**
       * ★★★ 第1495便（2026-10-15・カッキーさん）: 登録しようとしたら、**同じ名前の人がもう媒体に居た**。
       *   ★ 店舗様が駅ちか・エステ魂で先に登録してから「サイトへ登録」を押す、はよくある順番。
       *   ★★ 10/14 の事件と同じ形: 番号が結びつかないままだと、投稿用アドレスも出勤も写真もその方には届かず、
       *     「登録しませんでした」の記録だけが残る。
       *   → 「誰の番号がいくつか」を返す。★ **結ぶかどうか（番号が空いているか）を決めて書くのは呼び出し側**
       *     （このファイルは DB を知らない。★ mediaCreated と同じ分け方）。
       *   ★ mediaName … 媒体側の表示名（記録に出す）。
       */
      mediaFound?: { therapistId: number; castId: string; name: string; mediaName: string };
      /**
       * ★★★★★ 媒体からその人が**居なくなった**（第239便＝駅ちかの削除）。
       *   ★ `mediaCreated` の裏返し。★ **結びつき（therapist_media_ids）を外すのは呼び出し側**。
       *   ★ このファイルは DB を知らない。★ 「どの番号が居なくなったか」を返すところまでが仕事。
       *
       * ★★★ 返す条件（★ ここを緩めない）: **一覧を読み直して、その castId がもう居ない**とき。
       *   ★ 書き込みの応答では判定しない（第46便 §35）。
       *
       * ★★ reason … 'deleted'＝こちらが消した ／ 'not_listed'＝行ったらもう居なかった
       *   ★ 後者も外す。★ 2026-09-10 に、手で消された方の結びつきが残って 409 で詰まった。
       */
      mediaRemoved?: { castId: string; name: string | null; reason: 'deleted' | 'not_listed' };
    }
  | { kind: 'stop'; audits: FlowAudit[]; note: string; photoSynced?: PhotoSynced[] }
  /**
   * ★★★ 読めた。ここから先は【DBを読まないと決められない】（第43便）。
   *   フクエスの出勤は DB にあり、このファイルは DB を触らない約束なので、
   *   ページを持ったまま呼び出し側へ返す。★ 判断そのものは workPlan.ts（これも純粋関数）が持つ。
   *   ★ ここで「次のジョブ」を返さないのが大事: **返さない＝駅ちかへ何も飛ばない。**
   */
  | {
      kind: 'plan_work'; page: WorkPage; audits: FlowAudit[]; note: string;
      /**
       * ★★★ 第1270便: 出勤ページを読んだ応答の Set-Cookie を足した Cookie。★ 書き込み（write_work）はこれで送る。
       *   呼び出し側（app/lib/media/relayFlow.ts の planWork）が、文脈の cookie の代わりにこれを使う。
       */
      cookie?: string;
    }
  /**
   * ★ 媒体側の名簿を読めた（第50便）。plan_work と同じ理由でここでは保存しない
   *   （このファイルは DB を触らない約束）。呼び出し側が写しを1件だけ上書きで残す。
   *   ★ ここで「次のジョブ」を返さない＝**駅ちかへ何も飛ばない。**
   */
  | { kind: 'roster'; page: EkichikaGirlsPage; audits: FlowAudit[]; note: string }
  /**
   * ★ 即ヒメ設定画面を読めた（第213便）。roster と同じ理由でここでは保存しない。
   *   ★ ここで「次のジョブ」を返さない＝**駅ちかへ何も飛ばない。**
   */
  | {
      kind: 'sokuhime'; page: EkichikaSokuhimePage; audits: FlowAudit[]; note: string;
      /**
       * ★ 第1281便: 即ヒメ設定画面を読んだ応答の Set-Cookie を足した Cookie（plan_work の cookie と同じ役目）。
       *   呼び出し側（app/lib/media/relayFlow.ts）が、文脈の cookie の代わりにこれを使って 確認 → 設定 → 解除 を組む。
       */
      cookie?: string;
    }
  /**
   * ★★★ ニュースの一覧を読めた（第158便）。roster と同じ理由でここでは保存しない。
   *   ★ 呼び出し側が写しを1件だけ上書きで残す。
   * ★★ next を **持つことがある**のがここの特徴:
   *   article_slots  … 読むだけ → next は無い（★ これで終わり）
   *   article_dryrun / article_push … 読んだうえで編集ページへ進む → next がある
   *   ★ どちらも「読めた事実」は同じなので、写すのは同じ場所。
   */
  | {
      kind: 'article_slots';
      /** 一覧から読めた5枠。★ 編集ページの段では入らない（★ 空配列で上書きしないこと） */
      rows?: EkichikaArticleRow[];
      /**
       * ★★★ 選べる女の子（第160便）。★ 編集ページにしか無いので、そちらの段でだけ入る。
       *   ★ undefined は【この段では読んでいない】。★ [] は【読めたが0人】。混ぜない。
       */
      girls?: Array<{ id: string; name: string }>;
      audits: FlowAudit[];
      note: string;
      next?: FlowNextRequest;
    }
  /**
   * ★ 投稿用メールアドレス一覧を読めた（第53便）。roster と同じ理由でここでは保存しない。
   *   ★★ page.rows には【秘密値（アドレス）】が入っている。
   *     ★ 監査ログにも note にも値を出さないこと。件数とドメインだけ。
   */
  | { kind: 'maillist'; page: EkichikaMailListPage; audits: FlowAudit[]; note: string }
  /**
   * ★ 写メ日記の一覧を読めた（第94便）。maillist と同じ理由でここでは保存しない。
   *   ★★★ ここで「次のジョブ」を返さないのが大事。
   *     どの日記を開くかは **salon_diary_imports を読まないと決められない**（§369・§375）。
   *     ★ 判断そのものは ekichikaDiaryParse.selectDiariesToFetch が持っている（純粋関数）。
   */
  | {
      kind: 'diary_list';
      page: EkichikaDiaryListPage;
      /** 何ページ目を読んだか（1始まり）。★ 遡るときに呼び出し側が使う */
      pageNumber: number;
      audits: FlowAudit[];
      note: string;
    }
  /**
   * ★ 写メ日記を1件開いた（第94便）。
   *
   * ★★★ **読めなかったときも、この kind で返す（stop にしない）。**
   *   ★ 1件おかしいだけで、その店の取り込みが永久に止まるのを避けるため。
   *     ★ stop にすると、次の周も同じ日記で止まり、以降ずっと1件も入らなくなる。
   *   ★ 呼び出し側は **必ず diaryDetailUsable(detail) を見ること**。
   *     読めなかったものは `skipped:unreadable` として記録し、§375 のとおり1日1回だけ開き直す。
   *   ★ ログインが切れた・ページの形が変わった等、**全件に効く**failure は stop で返す。
   */
  | {
      kind: 'diary_detail';
      detail: EkichikaDiaryDetail;
      /** 開きに行った日記ID。★ 記録を書く相手を取り違えないため、返り値にも入れる */
      diaryId: string;
      audits: FlowAudit[];
      note: string;
    }
  /**
   * ★ エステラブの名簿を読めた（第78便）。roster と同じ理由でここでは保存しない。
   *   ★ ここで「次のジョブ」を返さない＝**エステラブへ何も飛ばない。**
   *   ★ warnings は必ず呼び出し側が人に見せること（黙って捨てない）。
   */
  | { kind: 'esulove_roster'; rows: EsuloveTherapistRow[]; warnings: string[]; audits: FlowAudit[]; note: string }
  /**
   * ★ エステ魂のログイン画面を読めた（第109便）。★ ログイン POST には認証情報が要るので、ここでは組まない。
   *   DB 側（startRelayFlow と同じ場所）が復号して積む。★ パスワードを文脈に入れない。
   */
  | { kind: 'esutama_login_needed'; csrf: string; context: RelayFlowContext; audits: FlowAudit[]; note: string }
  // ★ 第1769便: 全国エステランキング。★ ログイン POST は DB 側が組む／名簿のあとの計画も DB 側
  | { kind: 'zenkoku_login_needed'; form: ZenkokuLoginForm; context: RelayFlowContext; audits: FlowAudit[]; note: string }
  | { kind: 'zenkoku_roster'; rows: ZenkokuGirl[]; warnings: string[]; context: RelayFlowContext; audits: FlowAudit[]; note: string }
  // ★ 第2174便: 公式HP（すぐるくん）。★ ログイン POST は DB 側が組む／一覧の写しも DB 側
  | { kind: 'suguru_login_needed'; form: SuguruLoginForm; context: RelayFlowContext; audits: FlowAudit[]; note: string }
  | { kind: 'suguru_roster'; rows: SuguruCast[]; warnings: string[]; context: RelayFlowContext; audits: FlowAudit[]; note: string }
  /**
   * ★ エステ魂の名簿を読めた（第109便）。誰に何を送るかは DB（フクエスの出勤）を読まないと決められない。
   *   DB 側が planEsutamaWork で people を作って文脈に入れ、1人目の出勤表 GET を積む。
   *   ★ connect_test / roster_read のときは次を積まない＝ここで終わり。何も書き換えていない。
   */
  | { kind: 'esutama_roster'; rows: EsutamaRosterRow[]; warnings: string[]; context: RelayFlowContext; audits: FlowAudit[]; note: string }
  /**
   * ★ 魂セラピスト一覧を読めた（第130便）。★ 誰に送るかは DB（了承・名簿の結び・送った印）を
   *   読まないと決められないので、ここでは次を積まない＝**エステ魂へ何も飛ばない。**
   *   ★ rows に入るのは【代理ログインできる人（active）】だけ。
   */
  | {
      kind: 'esutama_therapists';
      rows: Array<{ castId: string; name: string; state: string }>;
      /** ★ 一覧ページで拾った ctk。★ token 発行 POST に要る */
      ctk: string | null;
      context: RelayFlowContext;
      audits: FlowAudit[];
      note: string;
    };

// ────────────────────────── フローの入口（login を組み立てる） ──────────────────────────

export function newFlowContext(input: {
  flowId: string;
  intent: RelayFlowIntent;
  startedAt: string;
}): RelayFlowContext {
  return {
    v: RELAY_FLOW_VERSION,
    flowId: input.flowId,
    intent: input.intent,
    cookie: '',
    startedAt: input.startedAt,
  };
}

/**
 * ★★★ 送信ボタンの value（2026-08-28 実機確認）。
 *   空で送ると「ボタンを押していない」扱いになり、ログイン画面がそのまま返る。
 *   ★ 実際にそれで3回失敗した。**空に戻さないこと。**
 */
export const EKICHIKA_LOGIN_SUBMIT_VALUE = 'ログイン';

/**
 * ログインの POST を組み立てる。
 *
 * ★★★ 2026-08-28 の訂正 — 送るのは【2点】。設計メモ §17-9 の「3点」は誤りだった。
 *   実機のログイン画面を読んだ結果:
 *     <form> の中にあるのは email / password / submit の3つだけ。
 *     ★ `shopid` は hidden で存在するが **<form> の外（body直下）** にあり、
 *       ブラウザは送っていない（値も空）。
 *   ★ 誤りの原因: HTML を検索して `name="shopid"` を見つけただけで
 *     「フォームの項目」と判断した。**送られるかどうかは form の中にあるかで決まる。**
 *   → こちらが余計に shopid を送っていた。ブラウザと同じものだけ送る。
 *
 * ★ shopId は引数に残してあるが**送らない**（DBには保管し続ける。画面に出して
 *   「どのアカウントを登録したか」を店舗が確かめるために使う）。
 */
export function buildLoginRequest(cred: {
  shopId?: string;
  loginId: string;
  password: string;
}): { method: 'POST'; url: string; headers: Record<string, string>; body: string } {
  if (!cred.loginId || !cred.password) {
    throw new Error('ログインに要る2点（ログインID / パスワード）のどちらかが空');
  }
  // ★ 並びもブラウザと同じにする（email → password → submit）
  const body = encodePayload([
    ['email', cred.loginId],
    ['password', cred.password],
    ['submit', EKICHIKA_LOGIN_SUBMIT_VALUE],
  ]);
  return {
    method: 'POST',
    url: EKICHIKA_LOGIN_URL,
    headers: {
      'user-agent': RELAY_USER_AGENT,
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'ja,en-US;q=0.9,en;q=0.8',
      referer: EKICHIKA_LOGIN_URL,
      origin: EKICHIKA_ORIGIN,
    },
    body,
  };
}

/** 出勤ページを読む GET。★ 読むだけ。ここまでは何も書き換えない。 */
export function buildReadWorkRequest(cookie: string): FlowNextRequest['headers'] {
  return {
    'user-agent': RELAY_USER_AGENT,
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'accept-language': 'ja,en-US;q=0.9,en;q=0.8',
    referer: EKICHIKA_LOGIN_URL,
    cookie,
  };
}

/**
 * ★★★ 出勤の書き込み（第46便）。**このプロジェクトで唯一、相手を書き換えるリクエスト。**
 *
 * ★ 宛先は【読んだページの form action】をそのまま使う（.../girlswork/<番号>/）。
 *   こちらで組み立てない。番号なしの検索フォームへ投げると静かに何も起きない（§17-2）。
 *   ★ parseWorkPage / checkWorkPage が action の形を検査済み。
 *
 * ★★ assertWithinInputVars をここでも通す。計画の時点でも数えているが、
 *   **送る直前にもう一度数える。** 超えた分は相手に黙って捨てられ、全件上書きなので出勤が消える。
 */
export function buildWriteWorkRequest(
  page: WorkPage,
  sent: GirlWork[],
  cookie: string,
): { url: string; method: 'POST'; headers: Record<string, string>; body: string } {
  const fields = buildPayload(page, sent);
  assertWithinInputVars(fields);
  return {
    url: page.action,
    method: 'POST',
    headers: {
      'user-agent': RELAY_USER_AGENT,
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'ja,en-US;q=0.9,en;q=0.8',
      origin: EKICHIKA_ORIGIN,
      referer: EKICHIKA_WORK_URL,
      cookie,
    },
    body: encodePayload(fields),
  };
}

// ────────────────────────── ログイン画面かどうか ──────────────────────────

/**
 * 返ってきたHTMLが【ログイン画面】か。
 *
 * ★★★ 2026-08-28 の訂正 — 最初の実装は【誤検知していた】。
 *   （誤）`name="password"` と `name="shopid"` が両方あればログイン画面
 *   → **ログイン済みの出勤ページも両方を満たす**:
 *       ・`shopid` は <form> の外にあるページ共通のテンプレート ＝ 全ページに入っている
 *       ・`name="password"` は管理画面に埋め込まれた求人サイトの自動ログインフォーム（設計メモ §17-6）
 *   → 実際に「ログインは302で成功しているのに、ログイン失敗と記録する」事故になった。
 *
 * ★★★ 教訓（同じ日に2回踏んだ）: **HTMLに文字列が在るかどうかで構造を判断しない。**
 *   朝の `shopid`（<form> の外にあるのに「フォームの項目」と判断した）とまったく同じ形。
 *
 * → いまは【駅ちかのログインへ POST する form があるか】で見る。
 *   ★ 他社ドメイン（cocoa-job など）へ POST する埋め込みフォームは拾わない。
 * ★ そもそもこの判定は**保険**になった。成否はまず「出勤ページとして読めたか」で決める（afterReadWork）。
 */
export function looksLikeEkichikaLoginPage(html: string): boolean {
  const h = String(html ?? '');
  // <form ... action="(https://ranking-deli.jp)?/admin/login" ...>
  const form = /<form[^>]+action=["']?(?:https?:\/\/ranking-deli\.jp)?\/admin\/login\/?["'\s>]/i;
  if (form.test(h)) return true;
  // 念のため題名でも見る（駅ちかランキング|ログイン）
  return /<title>[^<]*\|\s*ログイン\s*<\/title>/i.test(h);
}

// ────────────────────────── 状態遷移 ──────────────────────────

function stop(audits: FlowAudit[], note: string): FlowOutcome {
  return { kind: 'stop', audits, note };
}

/**
 * ★★★ 第1281便（2026-10-07）: いま受け取った応答が配った Cookie（Set-Cookie）を足した文脈を返す。
 *   ★ 出勤の障害（第1270便）と同じ形 ―― 応答の Set-Cookie を捨てて、前の段の Cookie のまま次を送る ―― が、
 *     駅ちかの 写真（アップロード・切り抜き）・削除・即ヒメ の段に残っていた。ブラウザと同じ動きに揃える。
 *   ★ 何も配られなければ、いまの文脈をそのまま返す（Cookie を空にしない）。
 */
function withResponseCookie(
  ctx: RelayFlowContext,
  input: { headers: Record<string, string | string[]> },
): RelayFlowContext {
  const cookie = mergeCookies(ctx.cookie ?? '', input.headers['set-cookie'] as string | string[] | undefined) || ctx.cookie;
  return cookie === ctx.cookie ? ctx : { ...ctx, cookie };
}

/**
 * ★★★ 状態遷移の本体。
 * 「いま閉じたジョブの purpose と応答」から「次に積むもの・監査に残すもの」を決める。
 * ★ ここは純粋関数。DBもネットワークも触らない＝テストで固定できる。
 */
export function advanceFlow(input: {
  purpose: string;
  status: number;
  headers: Record<string, string | string[]>;
  /** 展開済みの本文。login では使わないので空でよい（2.3MBを無駄に展開しないため） */
  body: string;
  context: RelayFlowContext;
}): FlowOutcome {
  const ctx = input.context;
  const out = advanceFlowStep(input, ctx);

  // ★★★★★ 【第271便】駅ちかの登録の流れ（girl_create）が **通って終わる**ときは、そのまま名簿を読み直す。
  //   ★ なぜ … 登録の流れは「名簿を読む → 作る → 写真」の順。★ 画面（セラピスト一覧）が見ている写しは**作る前**のまま。
  //     ★ 店舗様が開き直すと「いません」に見える（2026-09-11 16:15・エステ魂で実際に見えた。★ 駅ちかも同じ形）。
  //   ★ ここ（出口）で1回だけ挟む理由 … 写真なし／写真1枚／複数枚／埋まった枠を飛ばして終わり、と**終わり方が4つ**ある。
  //     ★ それぞれの return に足すと1つ漏れる。★ 出口で「通って終わった girl_create」だけを拾えば漏れない。
  //   ★★ 条件:
  //     ・kind が 'done'（★ stop は止まったまま。★ 止まったものに GET を重ねない）
  //     ・createStage が 'verify'（★ 登録の照合を通ったあと。★ 「同じ名前がもう居た」の done は 1回目なので拾わない）
  //     ・まだ読み直していない（createRosterRefresh が無い）
  //   ★ `mediaCreated` はそのまま持ち上げる（★ 番号は先に表に書く・第249便 §2）。
  //   ★ エステ魂（cast_create）は第270便で各 return に書いてある（★ 終わり方が2つだけ）。★ ここでは触らない。
  // ★★★ 第421便: プロフィールの段が終わったら（done/stop）、同じ人の写真を合わせに行く。
  //   ★ 送る（apply）ときだけ。★ ログインが切れていたら行かない。★ 写真の道の終わり（photoSync）ではもう入らない
  if (
    ctx.intent === 'girl_edit'
    && ctx.editApply === true
    && ctx.photoSync !== true
    && (out.kind === 'done' || out.kind === 'stop')
    && !out.audits.some((a) => a.event === 'login' && a.outcome === 'failed')
    && ((ctx.editPhotos?.length ?? 0) > 0 || (ctx.editPhotoSkipped?.length ?? 0) > 0)
  ) {
    const castId = String(ctx.editCastId ?? '');
    const who = String(ctx.editName ?? '').trim() || 'castId ' + castId;
    const skippedAudits: FlowAudit[] = (ctx.editPhotoSkipped ?? []).length > 0
      ? [{ event: 'push_photo', outcome: 'stopped', summary: who + 'さんの写真で送れないものがありました（' + (ctx.editPhotoSkipped ?? []).join('・').slice(0, 90) + '）', detail: { castId, reason: 'not_ready', count: (ctx.editPhotoSkipped ?? []).length, flowId: ctx.flowId } }]
      : [];
    const ops = ctx.editPhotos ?? [];
    if (ops.length > 0 && /^\d{1,12}$/.test(castId)) {
      const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined) || ctx.cookie;
      // ★ 第1549便: プロフィールが断られていて、写真を入れる枠がある → 写真が入ったらプロフィールを送り直す
      const editFailed = out.audits.some((a) => a.event === 'edit_girl' && a.outcome === 'failed');
      const willPut = ops.some((o) => o.action === 'put');
      const syncCtx: RelayFlowContext = {
        ...ctx, cookie,
        editRetryAfterPhoto: editFailed && willPut && ctx.editRetried !== true,
        editPhotos: undefined, editPhotoSkipped: undefined,
        photoSync: true, photoSyncOps: ops, photoSyncCur: undefined, photoRemoved: [], photoPut: [], photoKept: [],
        photoGirlId: castId, photoStage: 'sync',
        photoSlot: undefined, photoFile: undefined, photoSrc: undefined, photoSlotsBefore: undefined,
        photoMainRect: undefined, photoThumbRect: undefined,
      };
      return {
        kind: 'next',
        audits: [...out.audits, ...skippedAudits],
        note: out.note + '。★ 続けて写真（' + ops.map((o) => '枠' + o.slot + (o.action === 'put' ? '入れる' : '消す')).join('・') + '）',
        next: buildReadPhotoPageRequest(syncCtx),
      };
    }
    // ★ 送れる写真が無い（理由だけ残す）。★ 次の人へは下の段が進める
    return advanceQueueOrEnd(input, { ...ctx, editPhotoSkipped: undefined, editPhotos: undefined }, { ...out, audits: [...out.audits, ...skippedAudits] });
  }
  // ★★ 第1549便: 写真を入れ終えたら、断られていたプロフィールをもう1回だけ送る（同じ人・同じ内容）。
  //   ★ 写真の段がうまくいったとき（done）だけ。★ 送り直しは1回まで（editRetried）。★ 写真はもう送らない（editPhotos なし）
  if (
    ctx.intent === 'girl_edit'
    && ctx.editApply === true
    && ctx.photoSync === true
    && ctx.editRetryAfterPhoto === true
    && ctx.editRetried !== true
    && out.kind === 'done'
    && /^\d{1,12}$/.test(String(ctx.editCastId ?? ''))
  ) {
    const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined) || ctx.cookie;
    const req = buildEkichikaGirlEditFormRequest(cookie, String(ctx.editCastId));
    return {
      kind: 'next',
      audits: out.audits,
      note: out.note + '。★ 写真が入ったので、プロフィールをもう1回送ります',
      ...(out.photoSynced && out.photoSynced.length > 0 ? { photoSynced: out.photoSynced } : {}),
      next: {
        purpose: 'girl_edit_form', method: req.method, url: req.url, headers: req.headers, body: '',
        context: {
          ...ctx, cookie,
          editStage: undefined, editPlan: undefined, editRetried: true, editRetryAfterPhoto: undefined,
          editPostStatus: undefined, editPostLocation: undefined, editPostMessage: undefined,
          editPhotos: undefined, editPhotoSkipped: undefined,
          photoSync: undefined, photoSyncOps: undefined, photoSyncCur: undefined, photoRemoved: undefined, photoPut: undefined, photoKept: undefined,
          photoGirlId: undefined, photoStage: undefined, photoSlot: undefined, photoFile: undefined, photoSrc: undefined,
          photoSlotsBefore: undefined, photoMainRect: undefined, photoThumbRect: undefined,
        },
      },
    };
  }
  return advanceQueueOrEnd(input, ctx, out);
}

function advanceQueueOrEnd(
  input: { headers: Record<string, string | string[]> },
  ctx: RelayFlowContext,
  out: FlowOutcome,
): FlowOutcome {
  // ★★ 第420便: まとめて更新（girl_edit ＋ editQueue）。★ 1人ぶんが終わったら（done/stop）次の人の編集ページを読みに行く
  if (
    ctx.intent === 'girl_edit'
    && (out.kind === 'done' || out.kind === 'stop')
    && Array.isArray(ctx.editQueue) && ctx.editQueue.length > 0
    && !out.audits.some((a) => a.event === 'login' && a.outcome === 'failed')
  ) {
    const [head, ...rest] = ctx.editQueue;
    const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined) || ctx.cookie;
    try {
      const req = buildEkichikaGirlEditFormRequest(cookie, String(head.castId));
      return {
        kind: 'next',
        audits: out.audits,
        note: out.note + '。★ 続けて ' + head.name + 'さん（残り' + rest.length + '名）',
        ...(out.photoSynced && out.photoSynced.length > 0 ? { photoSynced: out.photoSynced } : {}),
        next: {
          purpose: 'girl_edit_form', method: req.method, url: req.url, headers: req.headers, body: '',
          context: {
            ...ctx, cookie,
            editCastId: String(head.castId), editName: head.name, editValues: head.values,
            editStage: undefined, editPlan: undefined, editQueue: rest, editPostStatus: undefined, editPostLocation: undefined, editPostMessage: undefined,
            editRetryAfterPhoto: undefined, editRetried: undefined,
            // ★★ 第421便: 前の人の写真の道を持ち越さない
            editTherapistId: head.therapistId, editPhotos: head.photos, editPhotoSkipped: head.photoSkipped,
            photoSync: undefined, photoSyncOps: undefined, photoSyncCur: undefined, photoRemoved: undefined, photoPut: undefined, photoKept: undefined,
            photoGirlId: undefined, photoStage: undefined, photoSlot: undefined, photoFile: undefined, photoSrc: undefined,
            photoSlotsBefore: undefined, photoMainRect: undefined, photoThumbRect: undefined,
          },
        },
      };
    } catch {
      return { ...out, note: out.note + '。★ 次の人の番号が不正なため、まとめて更新をここで終えます' };
    }
  }
  if (
    out.kind === 'done'
    && ctx.intent === 'girl_create'
    && ctx.createStage === 'verify'
    && ctx.createRosterRefresh !== true
  ) {
    // ★ 第1281便: いま終わった段の応答が配った Cookie を足して読み直す
    const cookie = mergeCookies(ctx.cookie ?? '', input.headers['set-cookie'] as string | string[] | undefined) || (ctx.cookie ?? '');
    return {
      kind: 'next',
      audits: out.audits,
      note: out.note + '。★ 続けて名簿を読み直します',
      next: {
        purpose: 'read_girls',
        method: 'GET',
        url: EKICHIKA_GIRLS_URL,
        headers: buildReadWorkRequest(cookie),
        body: '',
        context: { ...ctx, cookie, createRosterRefresh: true },
      },
      ...(out.mediaCreated ? { mediaCreated: out.mediaCreated } : {}),
      ...(out.photoSynced && out.photoSynced.length > 0 ? { photoSynced: out.photoSynced } : {}),
    };
  }
  // ★★ 第434便: エステ魂の写真の段（esutamaPhotoFlow）が終わったら、まとめて更新の次の人へ
  if (ctx.intent === 'cast_edit' && ctx.castEditInPhoto === true && (out.kind === 'done' || out.kind === 'stop')) {
    return continueCastEditQueue(ctx, ctx.cookie ?? '', out);
  }
  return out;
}

/** ★ 段ごとの本体（★ 第271便で advanceFlow から切り出した。★ 中身は同じ・switch のまま） */
function advanceFlowStep(
  input: { purpose: string; status: number; headers: Record<string, string | string[]>; body: string; context: RelayFlowContext },
  ctx: RelayFlowContext,
): FlowOutcome {
  if (ctx.v !== RELAY_FLOW_VERSION) {
    // ★ 版が違う＝こちらが知らない形。黙って進めない
    return stop([], 'フロー文脈の版が違うので進めない（' + ctx.v + ' / いまは ' + RELAY_FLOW_VERSION + '）');
  }

  switch (input.purpose) {
    case 'login':
      return afterLogin(input, ctx);
    case 'read_work':
      return afterReadWork(input, ctx);
    case 'read_girls':
      return afterReadGirls(input, ctx);
    case 'read_sokuhime':
      return afterReadSokuhime(input, ctx);
    // ── 駅ちかの上位表示（第1305便）★ 段名で分けている ──
    case 'read_bump':
      return afterReadBump(input, ctx);
    case 'bump_set':
      return afterBumpSet(input, ctx);
    // ── セラピストの並び順（第1557便）──
    case 'girls_sort':
      return afterEkichikaGirlsSort(input, ctx);
    case 'esutama_sort_read':
      return afterEsutamaSortRead(input, ctx);
    case 'esutama_sort_save':
      return afterEsutamaSortSave(input, ctx);
    case 'zenkoku_sort_read':
      return afterZenkokuSortRead(input, ctx);
    case 'zenkoku_sort_save':
      return afterZenkokuSortSave(input, ctx);
    // ── 駅ちかから1人削除（第228便）★ 段名で分けている。既存の case には触れていない ──
    case 'girl_delete':
      return afterGirlDelete(input, ctx);
    // ── 駅ちかにセラピストを1人 登録（第234便）★ 段名で分けている ──
    case 'girl_create_form':
      return afterGirlCreateForm(input, ctx);
    case 'girl_create':
      return afterGirlCreate(input, ctx);
    case 'girl_create_msg':
      return afterGirlCreateMsg(input, ctx);
    // ── 駅ちかの女の子プロフィール更新（第415便）★ 段名で分けている ──
    case 'girl_edit_form':
      return afterGirlEditForm(input, ctx);
    // ── エステ魂のプロフィール更新（第430便）──
    case 'esutama_edit_form':
      return afterEsutamaEditForm(input, ctx);
    case 'esutama_edit_save':
      return afterEsutamaEditSave(input, ctx);
    case 'girl_edit':
      return afterGirlEdit(input, ctx);
    case 'sokuhime_check':
      return afterSokuhimeCheck(input, ctx);
    case 'sokuhime_set':
      return afterSokuhimeSet(input, ctx);
    case 'sokuhime_del':
      return afterSokuhimeDel(input, ctx);
    case 'read_maillist':
      return afterReadMailList(input, ctx);
    // ── 駅ちかの新着情報（第155便）★ 段名で分けている。既存の case には触れていない ──
    case 'article_list':
      return afterArticleList(input, ctx);
    case 'article_read':
      return afterArticleRead(input, ctx);
    case 'article_save':
      return afterArticleSave(input, ctx);
    case 'article_verify':
      return afterArticleVerify(input, ctx);
    // ── 写メ日記（第94便）★ 段名で分けている。既存の case には触れていない ──
    case 'read_diary_list':
      return afterReadDiaryList(input, ctx);
    case 'read_diary_detail':
      return afterReadDiaryDetail(input, ctx);
    case 'write_work':
      return afterWriteWork(input, ctx);
    case 'verify_work':
      return afterVerifyWork(input, ctx);
    // ── エステラブ（第78便）★ 段名で分けている。駅ちかの case には触っていない ──
    case 'esulove_login':
      return afterEsuloveLogin(input, ctx);
    case 'esulove_therapists':
      return afterEsuloveTherapists(input, ctx);
    // ── 写真（第107便）★ 段名で分けている。既存の case には触れていない ──
    case 'read_photo_page':
      return afterReadPhotoPage(input, ctx);
    // ── 新着情報の画像（第162便）──
    case 'article_image':
      return afterArticleImage(input, ctx);
    case 'article_crop':
      return afterArticleCrop(input, ctx);
    case 'upload_photo':
      return afterUploadPhoto(input, ctx);
    case 'crop_photo':
      return afterCropPhoto(input, ctx);
    case 'delete_photo':
      return afterDeletePhoto(input, ctx);
    // ── エステ魂（第109便）★ 段名で分けている。既存の case には触れていない ──
    // ── 全国エステランキング（第1769便）★ 段名で分けている。既存の case には触れていない ──
    // ── 公式HP すぐるくん（第2174便）★ 段名で分けている。既存の case には触れていない ──
    case 'suguru_login_page':
      return afterSuguruLoginPage(input, ctx);
    case 'suguru_login':
      return afterSuguruLogin(input, ctx);
    case 'suguru_roster':
      return afterSuguruRoster(input, ctx);
    case 'suguru_sch_read':
      return afterSuguruSchRead(input, ctx);
    case 'suguru_cell_save':
      return afterSuguruCellSave(input, ctx);
    case 'suguru_sch_verify':
      return afterSuguruSchVerify(input, ctx);
    case 'suguru_test_read':
      return afterSuguruTestRead(input, ctx);
    case 'suguru_test_set':
      return afterSuguruTestSet(input, ctx);
    case 'suguru_test_verify':
      return afterSuguruTestVerify(input, ctx);
    case 'suguru_test_clear':
      return afterSuguruTestClear(input, ctx);
    case 'suguru_test_final':
      return afterSuguruTestFinal(input, ctx);
    case 'zenkoku_login_page':
      return afterZenkokuLoginPage(input, ctx);
    case 'zenkoku_login':
      return afterZenkokuLogin(input, ctx);
    case 'zenkoku_roster':
      return afterZenkokuRoster(input, ctx);
    case 'zenkoku_day_read':
      return afterZenkokuDayRead(input, ctx);
    case 'zenkoku_day_save':
      return afterZenkokuDaySave(input, ctx);
    case 'zenkoku_day_verify':
      return afterZenkokuDayVerify(input, ctx);
    case 'zenkoku_wait_read':
      return afterZenkokuWaitRead(input, ctx);
    case 'zenkoku_wait_set':
      return afterZenkokuWaitSet(input, ctx);
    case 'ekimovie_form':
      return afterEkimovieForm(input, ctx);
    case 'ekimovie_list':
      return afterEkimovieList(input, ctx);
    case 'ekimovie_delete':
      return afterEkimovieDelete(input, ctx);
    case 'ekimovie_post':
      return afterEkimoviePost(input, ctx);
    case 'ekimovie_verify':
      return afterEkimovieVerify(input, ctx);
    case 'ekimag_form':
      return afterEkimagForm(input, ctx);
    case 'ekimag_post':
      return afterEkimagPost(input, ctx);
    case 'ekimag_verify':
      return afterEkimagVerify(input, ctx);
    case 'cocomov_admin':
      return afterCocomovAdmin(input, ctx);
    case 'cocomov_login':
      return afterCocomovLogin(input, ctx);
    case 'cocomov_list':
      return afterCocomovList(input, ctx);
    case 'cocomov_copy':
      return afterCocomovCopy(input, ctx);
    case 'cocomov_post':
      return afterCocomovPost(input, ctx);
    case 'cocomov_verify':
      return afterCocomovVerify(input, ctx);
    case 'cocomov_delete':
      return afterCocomovDelete(input, ctx);
    case 'ekirank_read':
      return afterEkirankRead(input, ctx);
    case 'ekirank_set':
      return afterEkirankSet(input, ctx);
    case 'ekirank_verify':
      return afterEkirankVerify(input, ctx);
    // ── バニラ（第1903便）★ 段名で分けている。既存の case には触れていない ──
    case 'vanilla_login':
      return afterVanillaLogin(input, ctx);
    case 'vanilla_top':
      return afterVanillaTop(input, ctx);
    case 'vanilla_blog_form':
      return afterVanillaBlogForm(input, ctx);
    case 'vanilla_blog_confirm':
      return afterVanillaBlogConfirm(input, ctx);
    case 'vanilla_blog_post':
      return afterVanillaBlogPost(input, ctx);
    case 'vanilla_blog_list':
      return afterVanillaBlogList(input, ctx);
    case 'vanilla_blog_delete':
      return afterVanillaBlogDelete(input, ctx);
    // ── はじめての風俗アルバイト（第2073便）★ 段名で分けている ──
    case 'job109_login':
      return afterJob109Login(input, ctx);
    case 'job109_boost_read':
      return afterJob109BoostRead(input, ctx);
    case 'job109_boost_push':
      return afterJob109BoostPush(input, ctx);
    case 'job109_boost_verify':
      return afterJob109BoostVerify(input, ctx);
    case 'zenkoku_news_read':
      return afterZenkokuNewsRead(input, ctx);
    case 'zenkoku_news_set':
      return afterZenkokuNewsSet(input, ctx);
    case 'zenkoku_news_verify':
      return afterZenkokuNewsVerify(input, ctx);
    case 'zenkoku_rec_read':
      return afterZenkokuRecRead(input, ctx);
    case 'zenkoku_rec_set':
      return afterZenkokuRecSet(input, ctx);
    case 'zenkoku_rec_verify':
      return afterZenkokuRecVerify(input, ctx);
    case 'esutama_login_page':
      return afterEsutamaLoginPage(input, ctx);
    case 'esutama_login':
      return afterEsutamaLogin(input, ctx);
    case 'esutama_roster':
      return afterEsutamaRoster(input, ctx);
    // ── エステ魂のセラピスト設定（第229便）★ 段名で分けている。既存の case には触れていない ──
    case 'esutama_cast_list':
      return afterEsutamaCastList(input, ctx);
    // ── エステ魂の集客ワンクリックアピール（第1314便）──
    case 'esutama_appeal_read':
      return afterEsutamaAppealRead(input, ctx);
    case 'esutama_appeal_set':
      return afterEsutamaAppealSet(input, ctx);
    // ── エステ魂【オプション】（第1799便）──
    case 'esutama_opt_read':
      return afterEsutamaOptRead(input, ctx);
    case 'esutama_opt_set':
      return afterEsutamaOptSet(input, ctx);
    case 'esutama_opt_verify':
      return afterEsutamaOptVerify(input, ctx);
    // ── エステ魂【オプション】の投稿（第1811便）──
    case 'esutama_post_read':
      return afterEsutamaPostRead(input, ctx);
    case 'esutama_post_set':
      return afterEsutamaPostSet(input, ctx);
    case 'esutama_post_verify':
      return afterEsutamaPostVerify(input, ctx);
    case 'esutama_post_img_up':
      return afterEsutamaPostImgUp(input, ctx);
    case 'esutama_post_img_crop':
      return afterEsutamaPostImgCrop(input, ctx);
    case 'esutama_appeal_verify':
      return afterEsutamaAppealVerify(input, ctx);
    case 'esutama_cast_hide':
      return afterEsutamaCastHide(input, ctx);
    // ★ 第1864便: エステ魂・全国エステランキングからの削除
    case 'esutama_cast_delete':
      return afterEsutamaCastDelete(input, ctx);
    case 'zenkoku_del_list':
      return afterZenkokuDelList(input, ctx);
    case 'zenkoku_girl_delete':
      return afterZenkokuGirlDelete(input, ctx);
    // ★ 第1865便: 全国エステランキングへの新規登録
    case 'zenkoku_create_list':
      return afterZenkokuCreateList(input, ctx);
    case 'zenkoku_create_form':
      return afterZenkokuCreateForm(input, ctx);
    case 'zenkoku_create_save':
      return afterZenkokuCreateSave(input, ctx);
    case 'zenkoku_create_find':
      return afterZenkokuCreateFind(input, ctx);
    case 'zenkoku_create_detail':
      return afterZenkokuCreateDetail(input, ctx);
    case 'zenkoku_create_photo':
      return afterZenkokuCreatePhoto(input, ctx);
    // ★ 第2064便: 全国エステランキングの写真の差し替え
    case 'zenkoku_photo_read':
      return afterZenkokuPhotoRead(input, ctx);
    case 'zenkoku_photo_upload':
      return afterZenkokuPhotoUpload(input, ctx);
    case 'zenkoku_photo_delete':
      return afterZenkokuPhotoDelete(input, ctx);
    case 'zenkoku_photo_verify':
      return afterZenkokuPhotoVerify(input, ctx);
    case 'zenkoku_profile_save':
      return afterZenkokuProfileSave(input, ctx);
    // ── セラピストの新規登録（第232便）★ 段名で分けている。既存の case には触れていない ──
    case 'esutama_cast_form':
      return afterEsutamaCastForm(input, ctx);
    case 'esutama_cast_create':
      return afterEsutamaCastCreate(input, ctx);
    // ── エステ魂へ写真を送る（第243便）★ 段名で分けている。既存の case には触れていない ──
    case 'esutama_photo_form':
      return afterEsutamaPhotoForm(input, ctx);
    case 'esutama_photo_tmp':
      return afterEsutamaPhotoTmp(input, ctx);
    case 'esutama_photo_save':
      return afterEsutamaPhotoSave(input, ctx);
    case 'esutama_work_read':
      return afterEsutamaWorkRead(input, ctx);
    case 'esutama_work_save':
      return afterEsutamaWorkSave(input, ctx);
    case 'esutama_work_verify':
      return afterEsutamaWorkVerify(input, ctx);
    // ── エステ魂の写メ日記（第130便の段・第133便で接続）★ 段名で分けている ──
    case 'esutama_therapist_list':
      return afterEsutamaTherapistList(input, ctx);
    case 'esutama_diary_token':
      return afterEsutamaDiaryToken(input, ctx);
    case 'esutama_diary_proxy':
      return afterEsutamaDiaryProxy(input, ctx);
    case 'esutama_diary_page':
      return afterEsutamaDiaryPage(input, ctx);
    case 'esutama_diary_post':
      return afterEsutamaDiaryPost(input, ctx);
    case 'esutama_diary_end':
      return afterEsutamaDiaryEnd(input, ctx);
    // ── 第2036便: 写メNote の前の同じ内容を消す ──
    case 'esutama_note_list':
      return afterEsutamaNoteList(input, ctx);
    case 'esutama_note_edit':
      return afterEsutamaNoteEdit(input, ctx);
    case 'esutama_note_delete':
      return afterEsutamaNoteDelete(input, ctx);
    case 'esutama_note_verify':
      return afterEsutamaNoteVerify(input, ctx);
    // ── 即セラ（第143便）★ 段名で分けている ──
    case 'esutama_sokusera_token':
      return afterEsutamaSokuseraToken(input, ctx);
    case 'esutama_sokusera_proxy':
      return afterEsutamaSokuseraProxy(input, ctx);
    case 'esutama_sokusera_page':
      return afterEsutamaSokuseraPage(input, ctx);
    case 'esutama_sokusera_start':
      return afterEsutamaSokuseraStart(input, ctx);
    case 'esutama_sokusera_verify':
      return afterEsutamaSokuseraVerify(input, ctx);
    case 'esutama_sokusera_end':
      return afterEsutamaSokuseraEnd(input, ctx);
    default:
      return stop([], '知らない段: ' + String(input.purpose));
  }
}

/**
 * ログインの応答。
 * ★★ ここでは【監査ログを書かない】。まだ成否が分からないから（このファイル冒頭）。
 *   分からないことを書かない、が第39便からの一貫した作法。
 */
function afterLogin(
  input: { status: number; headers: Record<string, string | string[]> },
  ctx: RelayFlowContext,
): FlowOutcome {
  if (input.status >= 400) {
    return stop(
      [
        {
          event: 'login',
          outcome: 'failed',
          detail: { httpStatus: input.status, reason: 'http_error', flowId: ctx.flowId },
        },
      ],
      'ログインの応答が ' + input.status + ' だった',
    );
  }

  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);
  if (!cookie) {
    // ★ これは解釈の余地なく失敗と言える。セッションが無ければ次の GET は必ずログイン画面になる
    return stop(
      [
        {
          event: 'login',
          outcome: 'failed',
          summary: '駅ちかにログインできませんでした（セッションが発行されませんでした）',
          detail: { httpStatus: input.status, reason: 'no_cookie', flowId: ctx.flowId },
        },
      ],
      'ログインの応答にセッションCookieが無かった',
    );
  }

  // ★★ 何を読みに行くかは intent で決まる（第50便）。
  //   ★ 「ログインの成否は、次に読むページが読めたかで判定する」という作法は変えない。
  //     出勤の用事なら出勤ページ、名簿の用事なら女の子一覧。どちらも「読めた＝ログインできた」。
  if (ctx.intent === 'mail_dryrun' || ctx.intent === 'mail_apply') {
    return {
      kind: 'next',
      next: {
        purpose: 'read_maillist',
        method: 'GET',
        url: EKICHIKA_MAILLIST_URL,
        headers: buildReadWorkRequest(cookie),
        body: '',
        context: { ...ctx, cookie },
      },
      audits: [],
      note: 'ログインの応答を受け取った。★ 成否はメールアドレス一覧が読めるかどうかで判定する',
    };
  }

  if (ctx.intent === 'diary_read') {
    return {
      kind: 'next',
      next: buildReadDiaryListRequest({ ...ctx, cookie }, 1),
      audits: [],
      note: 'ログインの応答を受け取った。★ 成否は写メ日記の一覧が読めるかどうかで判定する',
    };
  }

  if (ctx.intent === 'photo_push') {
    return {
      kind: 'next',
      next: buildReadPhotoPageRequest({ ...ctx, cookie, photoStage: ctx.photoStage ?? 'upload' }),
      audits: [],
      note: 'ログインの応答を受け取った。★ 成否は女の子の編集ページが読めるかどうかで判定する',
    };
  }

  if (ctx.intent === 'article_dryrun' || ctx.intent === 'article_push'
    || ctx.intent === 'article_slots' || ctx.intent === 'article_auto') {
    // ★★★ 第156便: 編集ページより先に【一覧】を読む。
    //   ★ その枠に記事があるか・公開ページに出るかは、**一覧にしか書いていない**（2026-09-05 実測）。
    const next = buildArticleListStep({ ...ctx, cookie });
    // ★ 枠が入っていなければ進めない（★ どこを書き換えるか決まっていないまま先へ行かない）
    if (next === null) return stop([], '書き換える枠（1〜5）が文脈に入っていないので進めない');
    return {
      kind: 'next',
      next,
      audits: [],
      note: 'ログインの応答を受け取った。★ 成否はニュースの一覧が読めるかどうかで判定する',
    };
  }

  // ★ 第1840便: 駅ちかの動画投稿は、動画投稿の画面だけを読む（読めた＝ログインできた）
  if (ctx.ekichikaMovie && (ctx.intent === 'bump_auto' || ctx.intent === 'bump_push')) return ekichikaMovieFirstStep(ctx, cookie);
  // ★ 第1844便: プラチナムマガジンは、新規作成の画面だけを読む（読めた＝ログインできた）
  if (ctx.ekichikaMagazine && (ctx.intent === 'bump_auto' || ctx.intent === 'bump_push')) return ekichikaMagazineFirstStep(ctx, cookie);
  // ★ 第1917便: ココアの動画の記事は、駅ちかの管理画面トップ（ココアへ入るフォーム）から
  if (ctx.cocoaMovie && (ctx.intent === 'bump_auto' || ctx.intent === 'bump_push')) return cocoaMovieFirstStep(ctx, cookie);
  // ★ 第1846便: 店舗メイン／ランキングは、女の子一覧だけを読む（読めた＝ログインできた）
  if (ctx.ekichikaRankImage && (ctx.intent === 'bump_auto' || ctx.intent === 'bump_push')) return ekichikaRankImageFirstStep(ctx, cookie);

  if (ctx.intent === 'bump_auto' || ctx.intent === 'bump_push') {
    // ★ 第1305便: まず管理画面トップを読む（残り回数・最終更新日・店舗番号）。★ 読めた＝ログインできた
    return {
      kind: 'next',
      next: {
        purpose: 'read_bump',
        method: 'GET',
        url: EKICHIKA_ADMIN_TOP_URL,
        headers: buildReadWorkRequest(cookie),
        body: '',
        context: { ...ctx, cookie },
      },
      audits: [],
      note: 'ログインの応答を受け取った。★ 成否は管理画面トップが読めるかどうかで判定する',
    };
  }

  if (ctx.intent === 'sokuhime_read' || ctx.intent === 'sokuhime_push' || ctx.intent === 'sokuhime_auto') {
    return {
      kind: 'next',
      next: {
        purpose: 'read_sokuhime',
        method: 'GET',
        url: EKICHIKA_SOKUHIME_URL,
        headers: buildReadWorkRequest(cookie),
        body: '',
        context: { ...ctx, cookie },
      },
      audits: [],
      note: 'ログインの応答を受け取った。★ 成否は即ヒメ設定画面が読めるかどうかで判定する',
    };
  }

  if (ctx.intent === 'girl_edit') {
    // ★★★ 第415便: 相手は1人だけ。★ 番号が無ければ何もせず終わる
    const castId = String(ctx.editCastId ?? '');
    if (!/^\d{1,12}$/.test(castId)) {
      return stop([{ event: 'edit_girl', outcome: 'stopped', summary: '更新する方の駅ちかの番号が無いため、何もしませんでした', detail: { reason: 'no_cast_id', flowId: ctx.flowId } }], '更新する相手の番号が無い');
    }
    const req = buildEkichikaGirlEditFormRequest(cookie, castId);
    return {
      kind: 'next',
      next: { purpose: 'girl_edit_form', method: req.method, url: req.url, headers: req.headers, body: '', context: { ...ctx, cookie } },
      audits: [],
      note: 'ログインの応答を受け取った。★ まだ1文字も送っていない（先に編集ページを読む）',
    };
  }

  if (ctx.intent === 'girl_delete' || ctx.intent === 'girl_create' || ctx.intent === 'sort_push') {
    // ★ 第1557便: 並び順（sort_push）も先に一覧を読む（今の並びとトークン）
    // ★ 消す前・作る前に必ず一覧を読む。★ 相手が居るか（居ないか）の確認と、使い捨てトークンの取得を兼ねる
    return {
      kind: 'next',
      next: {
        purpose: 'read_girls',
        method: 'GET',
        url: EKICHIKA_GIRLS_URL,
        headers: buildReadWorkRequest(cookie),
        body: '',
        context: { ...ctx, cookie },
      },
      audits: [],
      note: 'ログインの応答を受け取った。★ まだ1文字も消していない（先に一覧を読む）',
    };
  }

  if (ctx.intent === 'roster_read') {
    return {
      kind: 'next',
      next: {
        purpose: 'read_girls',
        method: 'GET',
        url: EKICHIKA_GIRLS_URL,
        // ★ ヘッダは出勤ページを読むときと同じでよい（GET・Cookie・Referer だけ）
        headers: buildReadWorkRequest(cookie),
        body: '',
        context: { ...ctx, cookie },
      },
      audits: [],
      note: 'ログインの応答を受け取った。★ 成否は女の子一覧が読めるかどうかで判定する',
    };
  }

  return {
    kind: 'next',
    next: {
      purpose: 'read_work',
      method: 'GET',
      url: EKICHIKA_WORK_URL,
      headers: buildReadWorkRequest(cookie),
      body: '',
      context: { ...ctx, cookie },
    },
    audits: [],
    note: 'ログインの応答を受け取った。★ 成否は出勤ページが読めるかどうかで判定する',
  };
}

// ───────────── ★★★ 即ヒメを押す／消す（第214便） ─────────────
//   girls.js（駅ちか）の droppable→setbox4 の枝と #imgdel_toppriority の click をそのまま写した。
//   ① POST ajaxgirlinfo/create.json        { id, sokuikuSetIndex, shopId }            → 在籍・出勤中の確認・名前
//   ② POST ajaxgirlinforegist/create.json  { id, idname:"setbox4", oldid, sokuikunum, preceding_flg, sokuikuSetIndex, sokuikuid, is_sokuiku:true }
//   ③ POST ajaxgirlinfodel/create.json     { id, boxname:"setbox4", preceding_flg, sokuikuSetIndex, expired_at, shopId, sokuikuid }
//   ★ jQuery の $.ajax と同じ形（x-www-form-urlencoded・X-Requested-With）。★ undefined は空文字で送る（jQuery.param と同じ）。

function sokuhimeHeadersPost(ctx: RelayFlowContext): Record<string, string> {
  return {
    'user-agent': RELAY_USER_AGENT,
    accept: 'application/json, text/javascript, */*; q=0.01',
    'accept-language': 'ja,en-US;q=0.9,en;q=0.8',
    'content-type': 'application/x-www-form-urlencoded',
    origin: EKICHIKA_ORIGIN,
    referer: EKICHIKA_SOKUHIME_URL,
    'x-requested-with': 'XMLHttpRequest',
    cookie: ctx.cookie,
  };
}

/** ① 在籍・出勤中の確認。★ 押す前に相手側でも見る（二重） */
export function buildSokuhimeCheckStep(ctx: RelayFlowContext): FlowNextRequest {
  const t = ctx.sokuhimeTarget;
  if (!t) throw new Error('sokuhimeTarget が無い');
  const fields: Array<[string, string]> = [
    ['id', t.castId],
    ['sokuikuSetIndex', String(t.slotIndex)],
    ['shopId', ctx.sokuhimeShopId ?? ''],
  ];
  return { purpose: 'sokuhime_check', method: 'POST', url: EKICHIKA_SOKUHIME_CHECK_URL, headers: sokuhimeHeadersPost(ctx), body: encodePayload(fields), context: ctx };
}

/** ② 即ヒメに設定 */
export function buildSokuhimeSetStep(ctx: RelayFlowContext): FlowNextRequest {
  const t = ctx.sokuhimeTarget;
  if (!t) throw new Error('sokuhimeTarget が無い');
  const fields: Array<[string, string]> = [
    ['id', t.castId],
    ['idname', 'setbox4'],
    ['oldid', t.oldGirlId ?? ''],
    ['sokuikunum', ctx.sokuhimeRemaining == null ? '' : String(ctx.sokuhimeRemaining)],
    ['preceding_flg', ctx.sokuhimePrecedingFlg ?? ''],
    ['sokuikuSetIndex', String(t.slotIndex)],
    ['sokuikuid', t.oldSokuikuId ?? ''],
    ['is_sokuiku', 'true'],
  ];
  return { purpose: 'sokuhime_set', method: 'POST', url: EKICHIKA_SOKUHIME_SET_URL, headers: sokuhimeHeadersPost(ctx), body: encodePayload(fields), context: ctx };
}

/** ③ 即ヒメを消す */
export function buildSokuhimeDelStep(ctx: RelayFlowContext): FlowNextRequest {
  const d = ctx.sokuhimeDel;
  if (!d) throw new Error('sokuhimeDel が無い');
  const fields: Array<[string, string]> = [
    ['id', d.castId],
    ['boxname', 'setbox4'],
    ['preceding_flg', ctx.sokuhimePrecedingFlg ?? ''],
    ['sokuikuSetIndex', String(d.slotIndex)],
    ['expired_at', d.expiresAtUnix == null ? '' : String(d.expiresAtUnix)],
    ['shopId', ctx.sokuhimeShopId ?? ''],
    ['sokuikuid', d.sokuikuId ?? ''],
  ];
  return { purpose: 'sokuhime_del', method: 'POST', url: EKICHIKA_SOKUHIME_DEL_URL, headers: sokuhimeHeadersPost(ctx), body: encodePayload(fields), context: ctx };
}

/** 照合のために即ヒメ設定画面を読み直す */
export function buildSokuhimeVerifyStep(ctx: RelayFlowContext, stage: 'verify_set' | 'verify_del' | 'verify_batch'): FlowNextRequest {
  return {
    purpose: 'read_sokuhime', method: 'GET', url: EKICHIKA_SOKUHIME_URL,
    headers: buildReadWorkRequest(ctx.cookie), body: '',
    context: { ...ctx, sokuhimeStage: stage },
  };
}

/** ★ 駅ちかの ajax の JSON を読む。★ 配列でも {"0":{…}} でも受ける（決めつけない） */
export function parseSokuhimeJson(body: string): { empty: boolean; first: Record<string, unknown> | null; obj: Record<string, unknown> | null; problems: string[] } {
  let v: unknown;
  try { v = JSON.parse(String(body ?? '')); } catch { return { empty: true, first: null, obj: null, problems: ['JSON として読めない（ログイン画面などが返った可能性）'] }; }
  if (v === null || typeof v !== 'object') return { empty: true, first: null, obj: null, problems: ['JSON がオブジェクトではない'] };
  const obj = v as Record<string, unknown>;
  const keys = Array.isArray(v) ? v.map((_, i) => String(i)) : Object.keys(obj);
  if (keys.length === 0) return { empty: true, first: null, obj, problems: [] };
  const first0 = Array.isArray(v) ? v[0] : obj['0'];
  const first = first0 && typeof first0 === 'object' ? (first0 as Record<string, unknown>) : null;
  return { empty: false, first, obj, problems: [] };
}

/**
 * ★★★ 次の一手を決める（第327便）。★ 1人ぶんが終わるたびにここへ来る。
 *   ① まだ押していない人が居る → その人の「在籍・出勤中の確認」へ
 *   ② 押す人がもう居なくて、消す枠が残っている → 「解除」へ
 *   ③ どちらも無い → ★ 画面を【1回だけ】読み直して、送った全員をまとめて照合する
 * ★ 送る順は「押す」が先、「消す」があと。★ 途中で切れても、価値のある側（露出を増やす側）は済んでいる。
 */
function sokuhimeAdvanceQueue(ctx: RelayFlowContext): FlowNextRequest {
  const queue = ctx.sokuhimeQueue ?? [];
  if (queue.length > 0) {
    const [head, ...rest] = queue;
    return buildSokuhimeCheckStep({ ...ctx, sokuhimeTarget: head, sokuhimeQueue: rest, sokuhimeDel: undefined });
  }
  const dels = ctx.sokuhimeDelQueue ?? [];
  if (dels.length > 0) {
    const [head, ...rest] = dels;
    return buildSokuhimeDelStep({ ...ctx, sokuhimeDel: head, sokuhimeDelQueue: rest, sokuhimeTarget: undefined });
  }
  return buildSokuhimeVerifyStep({ ...ctx, sokuhimeTarget: undefined, sokuhimeDel: undefined }, 'verify_batch');
}

/** ★ この周でまだやることが残っているか（照合すべき済みぶんも含む） */
function sokuhimeHasMore(ctx: RelayFlowContext): boolean {
  return (ctx.sokuhimeQueue?.length ?? 0) > 0
    || (ctx.sokuhimeDelQueue?.length ?? 0) > 0
    || (ctx.sokuhimeSetDone?.length ?? 0) > 0
    || (ctx.sokuhimeDelDone?.length ?? 0) > 0;
}

/**
 * ★★★ 1人がだめでも、周ごと落とさない（第327便）。
 *   ★ その人ぶんの理由は【いまここで】記録に残し、残りの人へ進む。
 *   ★ 残りが誰も居なければ、これまで通り止める（＝1人だけのときの動きと同じ）。
 */
function sokuhimeSkipOrStop(ctx: RelayFlowContext, audit: FlowAudit, note: string): FlowOutcome {
  if (!sokuhimeHasMore(ctx)) return stop([audit], note);
  return { kind: 'next', next: sokuhimeAdvanceQueue(ctx), audits: [audit], note: note + '。★ この人は飛ばして次へ進む' };
}

/** ①の応答。★ 空＝在籍していない／is_working=false＝出勤中でない → 止める。★ 通れば ② */
function afterSokuhimeCheck(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const lost = diaryLoginLost(input, ctx, '即ヒメの確認の応答');
  if (lost) return lost;
  ctx = withResponseCookie(ctx, input);   // ★ 第1281便: この応答が配った Cookie を足してから次の段へ
  const j = parseSokuhimeJson(input.body);
  const name = ctx.sokuhimeTarget?.name ?? '';
  // ★★★ 第327便: 1人がだめでも周ごと落とさない。★ その人ぶんを記録して次の人へ。
  const skip = (reason: string, summary: string, note: string, extra?: Record<string, string | number | boolean | null>) =>
    sokuhimeSkipOrStop(
      ctx,
      { event: 'write_sokuhime', outcome: 'stopped', summary, detail: { reason, castId: ctx.sokuhimeTarget?.castId ?? null, flowId: ctx.flowId, ...(extra ?? {}) } },
      note,
    );
  if (input.status !== 200 || j.problems.length > 0) {
    return skip('check_bad_response', name + 'さんの即ヒメの確認で想定外の応答がありました', 'check の応答が読めない: ' + (j.problems[0] ?? input.status), responseClue(input));
  }
  if (j.empty) {
    return skip('not_registered', name + 'さんは駅ちかに在籍していないため、即ヒメにできませんでした', '駅ちかが空を返した（在籍していない）');
  }
  const working = j.obj?.['is_working'];
  if (!(working === true || working === 1 || working === '1')) {
    return skip('not_working', name + 'さんは駅ちかの即ヒメの対象に出ていませんでした。待機中・接客中の表示が付いている方は即ヒメにできません（駅ちかで出勤中でない方も同じです）', '駅ちかが is_working=false を返した');
  }
  return {
    kind: 'next',
    next: buildSokuhimeSetStep(ctx),
    audits: [],
    note: '駅ちかで在籍・出勤中を確かめた（' + String(j.first?.['name'] ?? name) + '）。★ 次は即ヒメに設定する',
  };
}

/** ②の応答。★ 読めたら照合へ（画面を読み直して枠に居るかを見る） */
function afterSokuhimeSet(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const lost = diaryLoginLost(input, ctx, '即ヒメの設定の応答');
  if (lost) return lost;
  ctx = withResponseCookie(ctx, input);   // ★ 第1281便: この応答が配った Cookie を足してから次の段へ
  const j = parseSokuhimeJson(input.body);
  const t = ctx.sokuhimeTarget;
  const name = t?.name ?? '';
  if (input.status !== 200 || j.problems.length > 0) {
    return sokuhimeSkipOrStop(
      ctx,
      { event: 'write_sokuhime', outcome: 'stopped', summary: name + 'さんの即ヒメの設定で想定外の応答がありました', detail: { reason: 'set_bad_response', castId: t?.castId ?? null, flowId: ctx.flowId, ...responseClue(input) } },
      'set の応答が読めない: ' + (j.problems[0] ?? input.status),
    );
  }
  const tt = j.first?.['topprioritytime'];
  // ★★★ 第327便: 送れた人を控えに積み、次の人へ。★ 読み直しは全員ぶんが済んでから【1回だけ】。
  const done = [
    ...(ctx.sokuhimeSetDone ?? []),
    ...(t ? [{ therapistId: t.therapistId, name: t.name, castId: t.castId, slotIndex: t.slotIndex, untilLabel: typeof tt === 'string' ? tt : '' }] : []),
  ];
  // ★ 回数制のとき、次の人へ渡す残り回数を1つ減らす（★ 画面を読み直さずに続けて送るため）
  const remaining = ctx.sokuhimeRemaining == null ? ctx.sokuhimeRemaining : Math.max(0, ctx.sokuhimeRemaining - 1);
  const nextCtx: RelayFlowContext = {
    ...ctx,
    sokuhimeSetDone: done,
    sokuhimeRemaining: remaining,
    sokuhimeToppriorityTime: typeof tt === 'string' ? tt : undefined,
    sokuhimeTarget: undefined,
  };
  const left = (nextCtx.sokuhimeQueue?.length ?? 0) + (nextCtx.sokuhimeDelQueue?.length ?? 0);
  return {
    kind: 'next',
    next: sokuhimeAdvanceQueue(nextCtx),
    audits: [],
    note: name + 'さんの即ヒメの設定を送った（相手の返事: ' + (typeof tt === 'string' ? '～' + tt + ' 迄' : '時刻なし') + '）。'
      + (left > 0 ? '★ 残り ' + left + ' 件を続けて送る' : '★ 次は画面を読み直して ' + done.length + '名まとめて照合'),
  };
}

/** ③の応答。★ 読めたら照合へ */
function afterSokuhimeDel(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const lost = diaryLoginLost(input, ctx, '即ヒメの解除の応答');
  if (lost) return lost;
  ctx = withResponseCookie(ctx, input);   // ★ 第1281便: この応答が配った Cookie を足してから次の段へ
  const j = parseSokuhimeJson(input.body);
  const d = ctx.sokuhimeDel;
  if (input.status !== 200 || j.problems.length > 0) {
    return sokuhimeSkipOrStop(
      ctx,
      { event: 'delete_sokuhime', outcome: 'stopped', summary: '即ヒメの解除で想定外の応答がありました', detail: { reason: 'del_bad_response', castId: d?.castId ?? null, flowId: ctx.flowId, ...responseClue(input) } },
      'del の応答が読めない: ' + (j.problems[0] ?? input.status),
    );
  }
  // ★★★ 第327便: 解除も控えに積んで次へ。★ 読み直しは最後の1回にまとめる。
  const delDone = [...(ctx.sokuhimeDelDone ?? []), ...(d ? [{ castId: d.castId, slotIndex: d.slotIndex }] : [])];
  const nextCtx: RelayFlowContext = { ...ctx, sokuhimeDelDone: delDone, sokuhimeDel: undefined };
  const left = nextCtx.sokuhimeDelQueue?.length ?? 0;
  return {
    kind: 'next',
    next: sokuhimeAdvanceQueue(nextCtx),
    audits: [],
    note: '即ヒメの解除を送った（枠' + ((d?.slotIndex ?? 0) + 1) + '）。'
      + (left > 0 ? '★ 残り ' + left + ' 枠を続けて消す' : '★ 次は画面を読み直してまとめて照合'),
  };
}

/**
 * 即ヒメ設定画面の応答（第213便）。★ afterReadGirls と同じ順序の作法（まず「読めるか」を試す）。
 */
function afterReadSokuhime(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;
  if (input.status >= 300 && input.status < 400) {
    const location = String(input.headers['location'] ?? '');
    if (location.includes('/admin/login')) {
      return stop(
        [{
          event: 'login', outcome: 'failed',
          summary: '駅ちかにログインできませんでした（ログイン画面へ戻されました）。店舗ID・ログインID・パスワードをご確認ください',
          detail: { httpStatus: input.status, reason: 'back_to_login', flowId },
        }],
        'ログイン後の即ヒメ設定画面がログイン画面へ戻された＝ログインできていない',
      );
    }
    return stop(
      [{ event: 'read_sokuhime', outcome: 'failed', summary: '駅ちかの即ヒメ設定画面を開けませんでした（別の場所へ転送されました）', detail: { httpStatus: input.status, reason: 'redirected', flowId } }],
      '即ヒメ設定画面が想定外の場所へ転送された',
    );
  }
  if (input.status !== 200) {
    return stop(
      [{ event: 'read_sokuhime', outcome: 'failed', detail: { httpStatus: input.status, reason: 'http_error', flowId } }],
      '即ヒメ設定画面の応答が ' + input.status + ' だった',
    );
  }
  const page = parseEkichikaSokuhime(input.body);
  if (sokuhimePageUsable(page)) {
    return {
      kind: 'sokuhime',
      page,
      audits: [
        { event: 'login', outcome: 'ok', detail: { flowId } },
        {
          event: 'read_sokuhime', outcome: 'ok',
          detail: { slots: page.boxes.length, used: sokuhimeUsed(page), working: page.working.length, flowId },
        },
      ],
      note: '即ヒメ設定画面を読めた（枠 ' + sokuhimeUsed(page) + '/' + page.boxes.length + '・出勤中 ' + page.working.length + '名）',
      cookie: withResponseCookie(ctx, input).cookie,   // ★ 第1281便: 読んだ画面の Cookie を足したもの
    };
  }
  if (looksLikeEkichikaLoginPage(input.body)) {
    return stop(
      [{
        event: 'login', outcome: 'failed',
        summary: '駅ちかにログインできませんでした（ログイン画面が返りました）。店舗ID・ログインID・パスワードをご確認ください',
        detail: { httpStatus: input.status, reason: 'login_page', flowId },
      }],
      '即ヒメ設定画面の代わりにログイン画面が返った',
    );
  }
  return stop(
    [{
      event: 'read_sokuhime', outcome: 'failed',
      summary: '駅ちかの即ヒメ設定画面を読み取れませんでした（画面の形が変わった可能性があります）',
      detail: { httpStatus: input.status, reason: 'unparseable', problems: page.problems.slice(0, 5).join(' / '), flowId },
    }],
    '即ヒメ設定画面として読めなかった: ' + page.problems.join(' / '),
  );
}

/**
 * 女の子一覧の応答（第50便）。★ afterReadWork とまったく同じ順序の作法で判定する。
 *
 * ★★★ 順序が大事。**まず「一覧として読めるか」を試す。**
 *   読めた ＝ ログインできている。ログイン画面らしさの判定（誤検知しうるもの）を先に置かない。
 *   ★ 2026-08-28 に踏んだ形（302で成功しているのに失敗と記録した）を繰り返さない。
 */
// ───────────── ★★★ 駅ちかから1人削除する（第228便・2026-09-09） ─────────────
//
// ★★★ 使う口は【一括削除のフォーム】。★ 個別の削除リンクは使わない。
//   POST https://ranking-deli.jp/admin/girls/
//     chck_girls_id[<castId>]=<castId>   ← ★ 1人だけ
//     girls_list_action=delete_girl
//     girls_btn_batch_del=（押したボタン）
//     fuel_csrf_token=<一覧ページから拾った使い捨て>
//
// ★★★★★ 【訂正・第238便 2026-09-10】**この POST では消えなかった。**
//   ブラウザで手押し削除したときの実物（実測）:
//     GET https://ranking-deli.jp/admin/girls/delete/<castId>&gl=XXXX → 302 → /admin/girls
//   ★ 駅ちかの削除は **GET**。★ 一括削除フォームの POST は（少なくともこの画面では）効かない。
//   ★★ だからいまは **一覧の削除リンク（href）をそのまま GET する**。★ `&gl=` は毎回変わる（§2-5）
//     ので、**番号から URL を組み立てない**。★ 読んだ href 以外を叩かない。
//   ★★★ 押した瞬間に消える（確認ダイアログが無い）。★ だから見張りを2つ置いてある:
//     ① ホストが駅ちかであること ② パスが**消すつもりの castId** の削除リンクであること
//
// ★★ 消したかどうかは【応答では判定しない】（第46便 §35 の作法）。
//   もう一度一覧を読み、その castId が消えていることを確かめる。

/**
 * 一括削除の POST を組み立てる。★ 1人ぶんしか入れない。
 *
 * ★★★★ 送り先は【読んだ一覧ページの form action】（第235便・設計メモ §17-8）。
 *   ★ 2026-09-09 の切り分けで、駅ちかへの書き込みのうち**動いているのは出勤だけ**で、
 *     出勤だけが「読んだフォームの action」へ送っていた。★ 削除と登録は URL を決め打ちしていた。
 *   ★★ 読めなければ、これまでどおりの決め打ちへ落とす（★ 黙って落とさず、記録に残す）。
 *   ★★★ ホストが ranking-deli.jp でなければ**使わない**（★ Cookie を他所へ飛ばさない）。
 */
export function buildGirlDeleteStep(ctx: RelayFlowContext, deleteHref: string): FlowNextRequest {
  const castId = String(ctx.deleteCastId ?? '');
  const href = String(deleteHref ?? '').trim();
  // ★★★★★ 見張り（★ ここを緩めない）:
  //   ① ホストが駅ちかであること ② パスが **消すつもりの castId** の削除リンクであること
  //   ★ 一覧の別の行の href を掴んでいたら、**別人を消す**。★ 取り返しがつかない。
  const host = /^https?:\/\/([^/?#]+)/.exec(href)?.[1]?.toLowerCase() ?? null;
  if (host !== 'ranking-deli.jp' && host !== 'www.ranking-deli.jp') {
    throw new Error('削除リンクの行き先が駅ちかではありません（' + String(host) + '）。★ 消しません');
  }
  if (!new RegExp('/admin/girls/delete/' + castId + '(?![0-9])').test(href)) {
    throw new Error('削除リンクが castId ' + castId + ' のものではありません。★ 消しません');
  }
  return {
    purpose: 'girl_delete',
    method: 'GET',
    url: href,
    headers: {
      'user-agent': RELAY_USER_AGENT,
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'ja,en-US;q=0.9,en;q=0.8',
      cookie: ctx.cookie,
      referer: EKICHIKA_GIRLS_URL,
    },
    body: '',
    context: {
      ...ctx,
      deleteStage: 'verify',
      // ★★★★ 何をどこへ送ったかを記録のために持ち回す（第235便・第238便）
      deleteSent: { url: href, sentTo: 'link', formAction: null, body: '' },
    },
  };
}

/**
 * 一覧を読み終えたときの、削除の流れの分岐。
 * ★ 1回目（deleteStage が無い）… 相手が居るか・トークンが取れたかを確かめて POST を積む
 * ★ 2回目（deleteStage='verify'）… 本当に消えたかを照合して終わる
 */
function girlDeleteAfterGirls(page: EkichikaGirlsPage, ctx: RelayFlowContext): FlowOutcome {
  const flowId = ctx.flowId;
  const castId = String(ctx.deleteCastId ?? '');
  const found = page.rows.find((r) => r.castId === castId) ?? null;

  // ── 2回目: 照合 ──────────────────────────────────────────────
  if (ctx.deleteStage === 'verify') {
    const who = ctx.deleteName ? ctx.deleteName + 'さん' : 'castId ' + castId;
    if (found !== null) {
      // ★ まだ居る＝消えていない。★ 「消しました」と言わない
      return stop(
        [{
          event: 'delete_girl', outcome: 'failed',
          summary: who + 'を駅ちかから削除できませんでした（一覧にまだ残っています）',
          detail: {
            castId, name: ctx.deleteName ?? null, people: page.rows.length, reason: 'still_listed',
            // ★★★★ **送った全文**（第235便／第236便で入れ方を直した）。★ 推測で追わないため
            sentTo: ctx.deleteSent?.sentTo ?? null,
            sentPath: pathOfUrl(ctx.deleteSent?.url) ?? null,
            actionPath: pathOfUrl(ctx.deleteSent?.formAction) ?? null,
            ...(ctx.deleteSent?.body ? splitBodyForAudit(ctx.deleteSent.body) : {}),
            flowId,
          },
        }],
        '削除を送ったが、一覧にまだ castId ' + castId + ' が残っている',
      );
    }
    const before = typeof ctx.deleteBefore === 'number' ? ctx.deleteBefore : null;
    const after = page.rows.length;
    // ★★ 1人だけ減ったか。★ 2人以上減っていたら「消しました」と言い切らない
    const diff = before === null ? null : before - after;
    const suspicious = diff !== null && diff !== 1;
    return {
      kind: 'done',
      audits: [{
        event: 'delete_girl',
        outcome: suspicious ? 'failed' : 'ok',
        summary: suspicious
          ? who + 'を削除しましたが、在籍が' + String(diff) + '名ぶん変わっています（お確かめください）'
          : who + 'を駅ちかから削除しました',
        detail: { castId, name: ctx.deleteName ?? null, before, after, diff, flowId },
      }],
      note: suspicious
        ? '削除は通ったが在籍の増減が1名ではない（before=' + String(before) + ' after=' + after + '）'
        : '削除を確認した（' + String(before) + '名 → ' + after + '名）',
      // ★★★★★ 相手から居なくなった。★ 結びつきを外すのは呼び出し側（第239便）
      mediaRemoved: { castId, name: ctx.deleteName ?? null, reason: 'deleted' },
    };
  }

  // ── 1回目: これから消す ───────────────────────────────────────
  if (!/^\d{1,12}$/.test(castId)) {
    return stop(
      [{ event: 'delete_girl', outcome: 'stopped', summary: '削除する相手が指定されていないため、何もしませんでした', detail: { reason: 'no_cast_id', flowId } }],
      '消す相手（castId）が文脈に入っていない',
    );
  }
  if (found === null) {
    // ★ 既に居ない。★ これは失敗ではない（同じ相手をもう一度消すだけ・§81）
    return {
      kind: 'done',
      audits: [{
        event: 'delete_girl', outcome: 'stopped',
        summary: 'castId ' + castId + ' は駅ちかの一覧に居ないため、何もしませんでした',
        detail: { castId, people: page.rows.length, reason: 'not_listed', flowId },
      }],
      note: '一覧に居ないので削除しない（' + page.rows.length + '名を読んだ）',
      // ★★★★★ 行ったらもう居なかった。★ **結びつきは外す**（第239便）。
      //   ★ 2026-09-10、手で消された方の行が残っていて、同じ方を送ろうとして 409 で詰まった。
      //   ★★ 一覧は読めている（problems が空でなければここまで来ない）ので、
      //     「読めなかったから居ない」ではない。★ 確かに居ない。
      mediaRemoved: { castId, name: ctx.deleteName ?? null, reason: 'not_listed' },
    };
  }
  // ★★★★★ 削除は【一覧の削除リンクを GET する】（第238便・2026-09-10 実測）。
  //   ★ 一括削除フォームの POST では消えなかった（実弾で確認）。
  //   ★★ リンクには毎回変わる `&gl=` が付く（§2-5）。★ だから**読んだ href をそのまま使う。**
  const href = found.deleteHref;
  if (!href) {
    return stop(
      [{ event: 'delete_girl', outcome: 'failed', summary: '駅ちかの一覧から削除リンクを読み取れなかったため、削除しませんでした', detail: { castId, reason: 'no_delete_link', flowId } }],
      '一覧ページから削除リンク（/admin/girls/delete/…）を拾えなかった（画面の作りが変わった疑い）',
    );
  }
  let step: FlowNextRequest;
  try {
    step = buildGirlDeleteStep({ ...ctx, deleteName: found.name, deleteBefore: page.rows.length }, href);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return stop(
      [{ event: 'delete_girl', outcome: 'stopped', summary: '削除を止めました（' + why + '）', detail: { castId, reason: 'blocked', note: why, flowId } }],
      '組み立てが止めた: ' + why,
    );
  }

  return {
    kind: 'next',
    next: step,
    audits: [
      { event: 'login', outcome: 'ok', detail: { flowId } },
      { event: 'read_girls', outcome: 'ok', detail: { people: page.rows.length, flowId } },
    ],
    note: found.name + 'さん（castId ' + castId + '）を削除します。★ 在籍 ' + page.rows.length + '名を読んだうえで1人だけ送ります',
  };
}

/**
 * 削除の POST の応答。
 * ★★ ここでは成否を判定しない。★ もう一度一覧を読んで照合する（第46便 §35）。
 */
function afterGirlDelete(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;
  const location = String(input.headers['location'] ?? '');
  if (location.includes('/admin/login')) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: '駅ちかのセッションが切れました（削除は行われていません）', detail: { httpStatus: input.status, reason: 'back_to_login', flowId } }],
      '削除の応答がログイン画面へ戻された',
    );
  }
  if (input.status >= 400) {
    return stop(
      [{ event: 'delete_girl', outcome: 'failed', summary: '駅ちかの削除で想定外の応答がありました', detail: { castId: ctx.deleteCastId ?? null, httpStatus: input.status, reason: 'http_error', flowId } }],
      '削除の応答が ' + input.status + ' だった',
    );
  }
  // ★ 200 でも 302 でも、判定は次の読み直しで行う
  // ★ 第1281便: 削除の応答が配った Cookie を足して読み直す（読み直しがログイン画面へ戻されないように）
  const c = withResponseCookie(ctx, input);
  return {
    kind: 'next',
    next: {
      purpose: 'read_girls',
      method: 'GET',
      url: EKICHIKA_GIRLS_URL,
      headers: buildReadWorkRequest(c.cookie),
      body: '',
      context: { ...c, deleteStage: 'verify' },
    },
    audits: [],
    note: '削除を送った。★ 成否は一覧を読み直して確かめる（応答では判定しない）',
  };
}

/**
 * ★★★★ **送った本文を監査記録に載せられる形にする**（第236便・2026-09-10）。
 *
 * ★★★ なぜ要るか（★ 2026-09-10 未明に踏んだ）
 *   `sentBody` をそのまま detail に入れたら、監査の見張り（`scrubAuditDetail`）が**丸ごと落とした**。
 *   ★ 見張りの決まり: 値が URL に見える／`fuel_csrf_token` を含む／**120字を超える** ものは残さない。
 *   ★★ 見張りは正しい（店舗様が読む記録に秘密を流さないため）。★ 直すのは**入れ方**のほう。
 *
 * ★ やること: ① 使い捨てトークンの**名前ごと**伏せる ② 110字ずつに分ける
 *   → `b01` `b02` … に入れる。★ 順に繋げば元の本文に戻る。
 * ★★ 上限20枚（＝2200字）。★ 超えたぶんは切って `bCut` に残す（★ 黙って切らない）。
 */
/**
 * ★★★ URL から **パスだけ**を取り出す（第236便）。
 *   ★ 監査の見張りは「値が `http(s)://` で始まる」ものを丸ごと落とす。★ ホストを外せば残せる。
 *   ★ 送り先が `/admin/girls/create/` なのか `/admin/girls/create_exe/` なのかが読めれば足りる。
 *   ★ 取れなければ null（★ 推測しない）。
 */
export function pathOfUrl(url: string | null | undefined): string | null {
  const u = String(url ?? '').trim();
  if (!u) return null;
  const m = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/?#]+(\/[^\s]*)?$/.exec(u);
  if (!m) return u.slice(0, 110);
  return (m[1] ?? '/').slice(0, 110);
}

export function splitBodyForAudit(body: string, prefix = 'b'): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  // ★★★ 使い捨てトークンは【名前ごと】置き換える。★ 見張りは名前で弾くので、値を伏せるだけでは通らない
  const masked = String(body ?? '').replace(/fuel_csrf_token=[^&]*/g, 'csrftk=(伏せた)');
  const size = 110;
  const max = 20;
  let n = 0;
  for (let i = 0; i < masked.length && n < max; i += size) {
    n += 1;
    out[prefix + String(n).padStart(2, '0')] = masked.slice(i, i + size);
  }
  const kept = n * size;
  if (masked.length > kept) out[prefix + 'Cut'] = masked.length - kept;
  return out;
}

// ───────────── ★★★ 駅ちかにセラピストを1人 登録する（第234便・2026-09-09） ─────────────
//
// ★★★ 段: login → read_girls（もう居ないか＋いまの顔ぶれ）→ girl_create_form（110部品）
//            → girl_create → read_girls（照合＋castId 回収）
//
// ★★★ **相手に人を増やす。** ★ 作法はエステ魂の登録（第232便）とそろえてある。
//   ★★ 保存に成功すると `/admin/girls/edit/<castId>` へ飛ぶが、**そこから castId を取らない**。
//     ★ 第46便 §35「書き込みの成否を書き込みの応答で判定しない」。★ 一覧を読み直して裏取りする。
//   ★★ 新しい人は **名前ではなく「前に無かった castId」** で特定する。★ 同名の取り違えを避ける。

/** ★ 1回目: もう居ないかを見て、登録フォームを読みに行く */
function girlCreateAfterGirls(
  page: EkichikaGirlsPage,
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;
  const want = String(ctx.createGirlValues?.name ?? '').trim();

  // ── 2回目: 照合して castId を回収 ──────────────────────────
  if (ctx.createStage === 'verify') {
    const before = new Set(ctx.createBeforeIds ?? []);
    const fresh = page.rows.filter((r) => !before.has(r.castId));
    if (fresh.length === 0) {
      return stop(
        [{
          event: 'create_girl', outcome: 'failed',
          // ★★★★ 駅ちかが出した文言をそのまま見せる（§2-6「画面のメッセージを読む」）
          summary: want + 'さんを駅ちかに登録できませんでした（一覧に増えていません）'
            + (ctx.createMessage ? '。駅ちかの画面には「' + ctx.createMessage + '」と出ていました' : ''),
          detail: {
            name: want, people: page.rows.length, reason: 'not_created',
            note: ctx.createMessage ?? null,
            // ★★★★ 応答の正体。★ 「届いたのに登録されない」ときの次の一手はここから決める
            response: ctx.createDiag ?? null,
            // ★★★★ **送った全文**（第235便・設計メモ §17-5／第236便で入れ方を直した）。
            //   ★ URL は **パスだけ**にする（★ 値が URL に見えると見張りが落とす）
            //   ★ 本文は b01… に分けて入れる（★ 120字超も見張りが落とす）
            sentTo: ctx.createSent?.sentTo ?? null,
            sentPath: pathOfUrl(ctx.createSent?.url) ?? null,
            actionPath: pathOfUrl(ctx.createSent?.formAction) ?? null,
            rookie: ctx.createSent?.rookie ?? null,
            pairs: ctx.createSent?.pairs ?? null,
            ...(ctx.createSent?.body ? splitBodyForAudit(ctx.createSent.body) : {}),
            flowId,
          },
        }],
        '登録を送ったが、読み直しても人数が増えていない'
          + (ctx.createMessage ? '（画面のことば: ' + ctx.createMessage + '）' : ''),
      );
    }
    // ★★★ 第1290便（2026-10-07）: 増えたのが1人でも、【名前が合うときだけ】その番号を結ぶ。
    //   ★ 直す前は「増えたのが1人ならその方」。こちらの登録が通らず、同じ数分の間に店舗様が相手サイトで別の方を足していると、
    //     その別の方の番号を結んでいた＝そのあとの更新・削除が別の方に当たる（★ 取り返しがつかないほうへ倒さない）。
    //   ★ 比べ方は、登録の前の「もう居ないか」と同じ normalizeName（★ 物差しを2つ持たない）。
    //   ★ 過去の登録（2026-10-07 までの本番の2件＋試し21件）は、相手サイトの名前がこちらの名前のまま載っていた。
    const byName = fresh.filter((r) => normalizeName(r.name) === normalizeName(want));
    const hit = byName.length === 1 ? byName[0] : null;
    if (hit === null && fresh.length === 1) {
      return stop(
        [{
          event: 'create_girl', outcome: 'failed',
          summary: '駅ちかで1名増えていましたが、名前が「' + fresh[0].name + '」で、登録しようとした「' + want + '」と違うため、連携していません。駅ちかの画面でご確認ください',
          detail: { name: want, added: 1, addedName: fresh[0].name, addedCastId: fresh[0].castId, reason: 'name_mismatch', flowId },
        }],
        '増えた1人の名前が、登録しようとした名前と違う（★ 結ばない）',
      );
    }
    if (hit === null) {
      return stop(
        [{ event: 'create_girl', outcome: 'failed', summary: '駅ちかで増えた方が' + fresh.length + '名あり、どれを登録したのか決められませんでした', detail: { name: want, added: fresh.length, reason: 'ambiguous', flowId } }],
        '増えた人が複数あり、名前でも1人に絞れなかった',
      );
    }
    const createdAudit: FlowAudit = {
      event: 'create_girl', outcome: 'ok',
      summary: hit.name + 'さんを駅ちかに登録しました'
        + (ctx.createSent && ctx.createSent.rookie === false ? '（★ 新人マークなし）' : '（新人マークつき）'),
      detail: {
        name: hit.name, castId: hit.castId, people: page.rows.length,
        // ★ 通ったときの送り方も残す（★ 次に何を守ればよいかが分かるように・第235便）
        sentTo: ctx.createSent?.sentTo ?? null,
        sentPath: pathOfUrl(ctx.createSent?.url) ?? null,
        rookie: ctx.createSent?.rookie ?? null,
        pairs: ctx.createSent?.pairs ?? null,
        // ★★★★★ 第250便: 写真を送らなかったなら、その理由も残す（★ 黙って落とさない）
        ...(ctx.createPhotoSkip ? { photoSkip: String(ctx.createPhotoSkip).slice(0, 120) } : {}),
        flowId,
      },
    };
    const created = { therapistId: Number(ctx.createTherapistId ?? 0), castId: hit.castId, name: hit.name };

    // ★★★★★★ 【第249便】写真の材料が文脈に入っていれば、**そのまま枠1へ1枚送る**。
    //   ★ 入っていなければ今までどおりここで終わり（★ `withPhoto` を書かなければ振る舞いは変わらない）。
    //   ★★ 送り先の girl_id は **いま読み直して確かめた castId**（★ 応答から拾った番号ではない・第46便 §35）。
    //   ★★★ 枠1へ入れてよいのは、中継が編集ページを読み直して **8枠すべて空き**だったときだけ（第248便）。
    //     ★ 登録直後は 00000000 のはず。★ だが「はず」で送らない。★ 読んでから決める。
    //   ★★★★★★ `mediaCreated` を**ここで**返すのが要。★ 写真の段で止まっても番号は表に書かれる。
    //     ★ 書かれないまま終わると、次の周で**もう1人作る**（二重掲載・禁則269）。
    if (ctx.photoFile && ctx.photoTop === true) {
      const cookie2 = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined) || ctx.cookie;
      const next = buildReadPhotoPageRequest({
        ...ctx,
        cookie: cookie2,
        photoGirlId: hit.castId,
        photoSlot: 1,
        photoStage: 'upload',
      });
      return {
        kind: 'next',
        next,
        audits: [createdAudit],
        note: '駅ちかに登録できた（castId ' + hit.castId + '）。★ 続けて枠1へ写真を1枚送ります',
        mediaCreated: created,
      };
    }

    return {
      kind: 'done',
      audits: [createdAudit],
      note: '駅ちかに登録できた（castId ' + hit.castId + '・' + page.rows.length + '名を読み直した）',
      mediaCreated: created,
    };
  }

  // ── 1回目 ──────────────────────────────────────────────
  if (!want) {
    return stop(
      [{ event: 'create_girl', outcome: 'stopped', summary: '登録する方が指定されていないため、何もしませんでした', detail: { reason: 'no_name', flowId } }],
      '登録する名前が文脈に入っていない',
    );
  }
  // ★★★ 同じ名前がもう居たら作らない。★ 二重掲載を自分で作らないための止め
  const same = page.rows.find((r) => normalizeName(r.name) === normalizeName(want)) ?? null;
  if (same) {
    // ★ 第1495便: 同じ名前が【ちょうど1人】なら、番号を呼び出し側へ渡す（結ぶかは呼び出し側が番号の空きを見て決める）。
    //   ★ 2人以上居るときは渡さない（どちらか機械には決められない・mediaMatch の 'ambiguous' と同じ考え）。
    const sameCount = page.rows.filter((r) => normalizeName(r.name) === normalizeName(want)).length;
    const therapistId = Number(ctx.createTherapistId ?? 0);
    const canOffer = sameCount === 1 && therapistId > 0;
    return {
      kind: 'done',
      audits: [{
        event: 'create_girl', outcome: 'stopped',
        summary: want + 'さんは、すでに駅ちかに居ます（castId ' + same.castId + '）。登録しませんでした',
        detail: { name: want, castId: same.castId, reason: 'already_listed', sameCount, flowId },
      }],
      note: 'すでに同じ名前が居るので登録しない' + (canOffer ? '（★ 番号を結びつけられるか、呼び出し側が見る）' : sameCount > 1 ? '（★ 同名が' + sameCount + '人・結ばない）' : ''),
      ...(canOffer ? { mediaFound: { therapistId, castId: same.castId, name: want, mediaName: same.name } } : {}),
    };
  }
  // ★★★ Cookie を畳み直す（第234便の修正3）。★ エステ魂の流れでは各段でやっていたのに、
  //   こちらで書き漏らしていた。★ セッションが更新されると、古いセッションのまま次の段へ行ってしまう。
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);
  const req = buildEkichikaGirlFormRequest(cookie);
  return {
    kind: 'next',
    audits: [
      { event: 'login', outcome: 'ok', detail: { flowId } },
      { event: 'read_girls', outcome: 'ok', detail: { people: page.rows.length, flowId } },
    ],
    note: want + 'さんはまだ居ない。登録フォームを読みます（★ まだ1文字も送っていない）',
    next: {
      purpose: 'girl_create_form',
      method: req.method, url: req.url, headers: req.headers, body: '',
      // ★★★ いまの顔ぶれを控える。★ これが「増えた1人」を見つける物差しになる
      context: { ...ctx, cookie, createBeforeIds: page.rows.map((r) => r.castId) },
    },
  };
}

/**
 * 登録フォームを読んだあと。★ ここで**初めて送る形を組み立てる**。
 * ★★ 組み立てが例外を投げたら【送らない】。★ 文言をそのまま記録に残す（人が読んで直せるように）。
 */
function afterGirlCreateForm(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;
  const want = String(ctx.createGirlValues?.name ?? '').trim();
  const location = String(input.headers['location'] ?? '');
  if (location.includes('/admin/login')) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: '駅ちかのセッションが切れました（登録は行っていません）', detail: { httpStatus: input.status, reason: 'back_to_login', flowId } }],
      '登録フォームがログイン画面へ戻された',
    );
  }
  if (input.status !== 200) {
    return stop(
      [{ event: 'create_girl', outcome: 'failed', summary: '駅ちかの登録フォームを開けませんでした', detail: { name: want, httpStatus: input.status, reason: 'http_error', flowId } }],
      '登録フォームの応答が ' + input.status + ' だった',
    );
  }
  // ★★★★ 土台の URL を渡して action を絶対に直す（第235便）。★ 送り先はここから決まる
  const form = parseEkichikaGirlForm(input.body, EKICHIKA_GIRL_CREATE_URL);
  if (form.fields.length === 0 || form.warnings.length > 0) {
    return stop(
      [{ event: 'create_girl', outcome: 'failed', summary: '駅ちかの登録フォームを読み取れませんでした（画面の作りが変わった可能性があります）', detail: { name: want, reason: 'parse_failed', note: form.warnings[0] ?? null, flowId } }],
      '登録フォームを読めなかった: ' + (form.warnings[0] ?? '欄が1つも無い'),
    );
  }
  const values = ctx.createGirlValues;
  if (!values) {
    return stop(
      [{ event: 'create_girl', outcome: 'stopped', summary: '送る内容が無いため、登録しませんでした', detail: { reason: 'no_values', flowId } }],
      '送る内容が文脈に入っていない',
    );
  }
  // ★★★ ここでも Cookie を畳み直す（第234便の修正3）
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);
  let req;
  try {
    req = buildEkichikaGirlCreateRequest(cookie, form, values, {
      postTo: ctx.createPostTo ?? 'action',
      rookie: ctx.createRookie !== false,
    });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return stop(
      [{ event: 'create_girl', outcome: 'stopped', summary: want + 'さんの登録を止めました（' + why + '）', detail: { name: want, reason: 'blocked', note: why, flowId } }],
      '組み立てが止めた: ' + why,
    );
  }
  const m = req.meta;
  return {
    kind: 'next',
    audits: [],
    note: want + 'さんを駅ちかに登録します（ジャンル ' + (values.genreIds ?? []).join(',') + '）'
      // ★★★★ 何をどこへ送るのかを、送る前に1行で残す（★ 失敗しても後から読めるように・第235便）
      + ' ／ 送り先 ' + req.url + '（' + (m ? m.sentTo : '?') + '）'
      + ' ／ ' + (m ? m.pairs : 0) + '組'
      + ' ／ 新人マーク' + (m && m.rookie ? 'あり' : 'なし')
      + (form.action && form.action !== EKICHIKA_GIRL_CREATE_URL ? ' ／ ★ 決め打ちと action が違っていた（action=' + form.action + '）' : ''),
    next: {
      purpose: 'girl_create',
      method: req.method, url: req.url, headers: req.headers, body: req.body ?? '',
      context: {
        ...ctx, cookie, createStage: 'verify',
        // ★★★★ 送った中身を持ち回す（★ §17-5 の突き合わせを、コードを直さずにできるように）
        ...(m ? { createSent: { url: req.url, sentTo: m.sentTo, formAction: m.formAction, rookie: m.rookie, pairs: m.pairs, body: m.body } } : {}),
      },
    },
  };
}

/**
 * 登録の POST の応答。
 * ★★★ ここでは成否を判定しない。★ 保存に成功すると編集ページへ飛ぶが、**その番号を使わない**（§2-4）。
 *   ★ もう一度一覧を読み、本当に増えたかを照合する。
 */
function afterGirlCreate(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;
  const want = String(ctx.createGirlValues?.name ?? '').trim();
  const location = String(input.headers['location'] ?? '');
  if (location.includes('/admin/login')) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: '駅ちかのセッションが切れました（登録できたか分かりません）', detail: { name: want, httpStatus: input.status, reason: 'back_to_login', flowId } }],
      '登録の応答がログイン画面へ戻された',
    );
  }
  if (input.status >= 400) {
    return stop(
      [{ event: 'create_girl', outcome: 'failed', summary: '駅ちかの登録で想定外の応答がありました', detail: { name: want, httpStatus: input.status, reason: 'http_error', flowId } }],
      '登録の応答が ' + input.status + ' だった',
    );
  }
  // ★★★★ 画面のメッセージを読む（§2-6 の教訓）。★ 判定には使わない。★ 記録に残すためだけ
  const message = readEkichikaMessage(input.body);
  // ★★★★ 応答の正体も残す（第234便の修正3）。★ 「届いたのに登録されない」を推測で追わないため
  const diag = describeEkichikaResponse(input.status, input.body, String(input.headers['location'] ?? ''));
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);
  // ★★★★ 弾かれたとき、赤字は **飛んだ先**に出る（2026-09-09 実測）。★ だから飛んだ先を読む
  const loc = String(input.headers['location'] ?? '');
  if (input.status >= 300 && input.status < 400 && /^https?:\/\/(?:www\.)?ranking-deli\.jp\//.test(loc)) {
    return {
      kind: 'next',
      audits: [],
      note: '登録を送った。★ ' + diag + ' ／ 突き返された先を読みます',
      next: {
        purpose: 'girl_create_msg',
        method: 'GET',
        url: loc,
        headers: buildReadWorkRequest(cookie),
        body: '',
        context: { ...ctx, cookie, createStage: 'verify', createDiag: diag },
      },
    };
  }
  return {
    kind: 'next',
    audits: [],
    note: '登録を送った。★ 成否は一覧を読み直して確かめる（応答では判定しない）'
      + (message ? ' ／ 画面のことば: ' + message : '') + ' ／ ' + diag,
    next: {
      purpose: 'read_girls',
      method: 'GET',
      url: EKICHIKA_GIRLS_URL,
      headers: buildReadWorkRequest(cookie),
      body: '',
      context: { ...ctx, cookie, createStage: 'verify', createDiag: diag, ...(message ? { createMessage: message } : {}) },
    },
  };
}

/**
 * ★★★★ 突き返された先の画面を読む（第234便の修正5・2026-09-09）。
 *
 * ★★★ 駅ちかは弾いたとき **302 で飛ばし、赤字は飛んだ先に出す**（実測）。
 *   ★ だから POST の応答そのものには何も書いていない。★ 飛んだ先を読まないと理由が分からない。
 *   ★★ 2026-09-09 の実弾で、ここを読まずに3回とも理由不明のまま終わった。
 *
 * ★ 実物で見えている2種類（2026-09-09 実測）:
 *   /admin/girls/index/  「ページ遷移が正しくありません」… 使い捨てトークンが合わない
 *   /admin/girls/create/ 「名前は必須入力です。」「ジャンルは最低１つ選択してください。」… 入力の検証
 *
 * ★★★ **判定には使わない。** ★ 判定は今までどおり一覧を読み直しての照合。
 */
function afterGirlCreateMsg(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const message = readEkichikaMessage(input.body);
  // ★ class で拾えないことがあるので、実物で見えている文言も直に探す（★ 記録のためだけ）
  const known = ['ページ遷移が正しくありません', '名前は必須入力です', 'ジャンルは最低１つ選択してください',
    '必ず１枚目の画像を正方形にカットして下さい', 'データを登録しました']
    .filter((w) => input.body.includes(w));
  const said = [message, known.join(' ／ ')].filter((x) => x).join(' ／ ') || null;
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);
  return {
    kind: 'next',
    audits: [],
    note: '突き返された先を読んだ' + (said ? '（画面のことば: ' + said + '）' : '（文言は見つからなかった）'),
    next: {
      purpose: 'read_girls',
      method: 'GET',
      url: EKICHIKA_GIRLS_URL,
      headers: buildReadWorkRequest(cookie),
      body: '',
      context: { ...ctx, cookie, createStage: 'verify', ...(said ? { createMessage: said } : {}) },
    },
  };
}

function afterReadGirls(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;

  if (input.status >= 300 && input.status < 400) {
    const location = String(input.headers['location'] ?? '');
    if (location.includes('/admin/login')) {
      return stop(
        [
          {
            event: 'login',
            outcome: 'failed',
            summary:
              '駅ちかにログインできませんでした（ログイン画面へ戻されました）。' +
              '店舗ID・ログインID・パスワードをご確認ください',
            detail: { httpStatus: input.status, reason: 'back_to_login', flowId },
          },
        ],
        'ログイン後の女の子一覧がログイン画面へ戻された＝ログインできていない',
      );
    }
    return stop(
      [
        {
          event: 'read_girls',
          outcome: 'failed',
          summary: '駅ちかの女の子一覧を開けませんでした（別の場所へ転送されました）',
          detail: { httpStatus: input.status, reason: 'redirected', flowId },
        },
      ],
      '女の子一覧が想定外の場所へ転送された',
    );
  }

  if (input.status !== 200) {
    return stop(
      [
        {
          event: 'read_girls',
          outcome: 'failed',
          detail: { httpStatus: input.status, reason: 'http_error', flowId },
        },
      ],
      '女の子一覧の応答が ' + input.status + ' だった',
    );
  }

  const page = parseEkichikaGirls(input.body);

  if (girlsPageUsable(page)) {
    // ★★★★ 【第271便】登録のあとの読み直し（createRosterRefresh）。★ 記録は1行だけ（★ ログインはもう済んでいる）。
    //   ★ kind は今までどおり 'roster' … 写しの保存は呼び出し側（saveRoster・第50便）がそのまま行う。
    if (ctx.createRosterRefresh === true) {
      return {
        kind: 'roster',
        page,
        audits: [{
          event: 'read_girls', outcome: 'ok',
          summary: '登録のあと、駅ちかの名簿を読み直しました（' + page.rows.length + '人）',
          detail: { people: page.rows.length, afterCreate: true, flowId },
        }],
        note: '登録のあと名簿を読み直した（' + page.rows.length + '名）。★ 駅ちかへは何も書いていない',
      };
    }
    // ★★★ 削除の流れ（第228便）は、ここで終わらずに次の段へ進む。
    //   ★ 既存の roster_read の枝には一切触っていない（下の return がそのまま残る）。
    //   ★ 第1281便: 一覧を読んだ応答の Cookie を足した文脈で渡す（削除リンクの GET をその Cookie で送る）
    if (ctx.intent === 'girl_delete') return girlDeleteAfterGirls(page, withResponseCookie(ctx, input));
    // ★★★ 登録の流れ（第234便）も、ここで終わらずに次の段へ進む
    if (ctx.intent === 'girl_create') return girlCreateAfterGirls(page, input, ctx);
    // ★ 第1557便: 並び順（1回目は送る・2回目は照合）
    if (ctx.intent === 'sort_push') return sortAfterEkichikaGirls(page, withResponseCookie(ctx, input));

    // ★★ ここまで来て初めて「ログインできた」と言える
    return {
      kind: 'roster',
      page,
      audits: [
        { event: 'login', outcome: 'ok', detail: { flowId } },
        {
          event: 'read_girls',
          outcome: 'ok',
          // ★ people は defaultAuditSummary が「（在籍N人）」に使う
          detail: { people: page.rows.length, flowId },
        },
      ],
      note: '女の子一覧を読めた（' + page.rows.length + '名）。★ 駅ちかへは何も書いていない',
    };
  }

  // ★ 読めなかった。ここで初めて「ログイン画面が返ったのか」を疑う
  if (looksLikeEkichikaLoginPage(input.body)) {
    return stop(
      [
        {
          event: 'login',
          outcome: 'failed',
          summary:
            '駅ちかにログインできませんでした（ログイン画面が返りました）。' +
            'ログインID・パスワードをご確認ください',
          detail: { httpStatus: 200, reason: 'login_page', bytes: input.body.length, flowId },
        },
      ],
      'ログイン後の女の子一覧としてログイン画面が返った＝ログインできていない',
    );
  }

  // ★ ログイン画面でもない＝読めたはずのページが読めていない。画面の作りが変わった疑い
  //   ★★ problems の本文には名前が混ざりうる。detail には件数だけ入れる（第44便の作法）
  return stop(
    [
      {
        event: 'read_girls',
        outcome: 'failed',
        summary: '駅ちかの女の子一覧を読み取れませんでした（画面の作りが変わった可能性があります）',
        detail: {
          reason: page.rows.length === 0 ? 'parse_error' : 'page_broken',
          problems: page.problems.length,
          people: page.rows.length,
          bytes: input.body.length,
          flowId,
        },
      },
    ],
    '女の子一覧が読めない: ' + page.problems.join(' / ').slice(0, 300),
  );
}

/**
 * メールアドレス一覧の応答（第53便）。★ afterReadGirls と同じ順序の作法。
 *
 * ★★★ page.rows には【秘密値（投稿用アドレス）】が入る。
 *   ★ 監査ログにも note にも【値を出さない】。件数だけ。
 *   ★ 失敗の理由（problems）にもアドレスは混ざらない作りにしてある（パーサ側で castId しか出さない）。
 */
function afterReadMailList(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;

  if (input.status >= 300 && input.status < 400) {
    const location = String(input.headers['location'] ?? '');
    if (location.includes('/admin/login')) {
      return stop(
        [
          {
            event: 'login',
            outcome: 'failed',
            summary:
              '駅ちかにログインできませんでした（ログイン画面へ戻されました）。' +
              '店舗ID・ログインID・パスワードをご確認ください',
            detail: { httpStatus: input.status, reason: 'back_to_login', flowId },
          },
        ],
        'ログイン後のメールアドレス一覧がログイン画面へ戻された＝ログインできていない',
      );
    }
    return stop(
      [
        {
          event: 'read_maillist',
          outcome: 'failed',
          summary: '駅ちかのメールアドレス一覧を開けませんでした（別の場所へ転送されました）',
          detail: { httpStatus: input.status, reason: 'redirected', flowId },
        },
      ],
      'メールアドレス一覧が想定外の場所へ転送された',
    );
  }

  if (input.status !== 200) {
    return stop(
      [
        {
          event: 'read_maillist',
          outcome: 'failed',
          detail: { httpStatus: input.status, reason: 'http_error', flowId },
        },
      ],
      'メールアドレス一覧の応答が ' + input.status + ' だった',
    );
  }

  const page = parseEkichikaMailList(input.body);

  if (mailListUsable(page)) {
    return {
      kind: 'maillist',
      page,
      audits: [
        { event: 'login', outcome: 'ok', detail: { flowId } },
        {
          event: 'read_maillist',
          outcome: 'ok',
          // ★ 件数だけ。★ アドレスも名前も入れない
          // ★★ applied を入れない。入れないことが「読み取りの段」の目印になっている
          //   （mediaAudit.defaultAuditSummary が applied の有無で文言を分けている）
          detail: { people: page.rows.length, flowId },
        },
      ],
      note: 'メールアドレス一覧を読めた（' + page.rows.length + '名）。★ 駅ちかへは何も書いていない',
    };
  }

  if (looksLikeEkichikaLoginPage(input.body)) {
    return stop(
      [
        {
          event: 'login',
          outcome: 'failed',
          summary:
            '駅ちかにログインできませんでした（ログイン画面が返りました）。' +
            'ログインID・パスワードをご確認ください',
          detail: { httpStatus: 200, reason: 'login_page', bytes: input.body.length, flowId },
        },
      ],
      'ログイン後のメールアドレス一覧としてログイン画面が返った＝ログインできていない',
    );
  }

  return stop(
    [
      {
        event: 'read_maillist',
        outcome: 'failed',
        summary:
          '駅ちかのメールアドレス一覧を読み取れませんでした（画面の作りが変わった可能性があります）',
        detail: {
          reason: page.rows.length === 0 ? 'parse_error' : 'page_broken',
          problems: page.problems.length,
          people: page.rows.length,
          bytes: input.body.length,
          flowId,
        },
      },
    ],
    'メールアドレス一覧が読めない: ' + page.problems.join(' / ').slice(0, 300),
  );
}

/**
 * 出勤ページの応答。★ ここが【ログインの成否そのもの】。
 */
function afterReadWork(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;

  if (input.status >= 300 && input.status < 400) {
    const location = String(input.headers['location'] ?? '');
    if (location.includes('/admin/login')) {
      return stop(
        [
          {
            event: 'login',
            outcome: 'failed',
            summary:
              '駅ちかにログインできませんでした（ログイン画面へ戻されました）。' +
              '店舗ID・ログインID・パスワードをご確認ください',
            detail: { httpStatus: input.status, reason: 'back_to_login', flowId },
          },
        ],
        'ログイン後の出勤ページがログイン画面へ戻された＝ログインできていない',
      );
    }
    return stop(
      [
        {
          event: 'read_work',
          outcome: 'failed',
          summary: '駅ちかの出勤ページを開けませんでした（別の場所へ転送されました）',
          detail: { httpStatus: input.status, reason: 'redirected', flowId },
        },
      ],
      '出勤ページが想定外の場所へ転送された',
    );
  }

  if (input.status !== 200) {
    return stop(
      [
        {
          event: 'read_work',
          outcome: 'failed',
          detail: { httpStatus: input.status, reason: 'http_error', flowId },
        },
      ],
      '出勤ページの応答が ' + input.status + ' だった',
    );
  }

  // ★★★ 順序が大事。**まず「出勤ページとして読めるか」を試す。**
  //   読めた ＝ ログインできている。これがいちばん確かな証拠で、
  //   ログイン画面らしさの判定（誤検知しうるもの）を先に置いてはいけない。
  //   ★ 2026-08-28: 先に置いていたせいで「302で成功しているのに失敗と記録」した。
  let page: ReturnType<typeof parseWorkPage> | null = null;
  let parseError = '';
  try {
    page = parseWorkPage(input.body);
  } catch (e) {
    parseError = (e as Error).message.slice(0, 200);
  }

  const problems = page ? checkWorkPage(page) : ['読み取れなかった: ' + parseError];

  if (page && problems.length === 0) {
    // ★★ ここまで来て初めて「ログインできた」と言える
    const audits: FlowAudit[] = [
      { event: 'login', outcome: 'ok', detail: { flowId } },
      {
        event: 'read_work',
        outcome: 'ok',
        // ★ people は defaultAuditSummary が「（在籍N人）」に使う
        detail: { people: page.girls.length, days: page.dateLabels.length, flowId },
      },
    ];
    // ★★★ 第1270便（2026-10-07）: 出勤ページの応答が返した Cookie を足してから、次（計画 → 書き込み）へ渡す。
    //   ★ 実際に起きた（ラビリンス様）: コネックエフに切り替えてから、駅ちかへの出勤の更新が12回中12回
    //     「更新後に読み直したら一致しない」。送った変更が1件も入っていなかった（合わない件数＝変えたマス＋その日の人数）。
    //   ★ 駅ちかの出勤フォームには fuel_csrf_token（使い捨て・ページを開くたびに変わる。2026-10-07 に実物で確認）が入っている。
    //     相手はフォームの値を【同じ応答で配った Cookie】と突き合わせる作りと読める。
    //     ところがこの段だけ、応答の Set-Cookie を捨てて、ログイン直後の Cookie のまま書き込んでいた。
    //     → 相手は合言葉が合わない書き込みを、エラーも出さずに捨てる（応答は 400 未満・ログイン画面へも戻らない）。
    //   ★ 新着情報・プロフィール更新・新規登録・写真（どれも本番で通っている）は、読んだページの Cookie を毎段足している。
    //     足していなかったのは出勤の流れだけだった。
    const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined) || ctx.cookie;
    return finishRead(audits, { ...ctx, cookie }, page);
  }

  // ★ 読めなかった。ここで初めて「ログイン画面が返ったのか」を疑う
  if (looksLikeEkichikaLoginPage(input.body)) {
    return stop(
      [
        {
          event: 'login',
          outcome: 'failed',
          summary:
            '駅ちかにログインできませんでした（ログイン画面が返りました）。' +
            'ログインID・パスワードをご確認ください',
          detail: { httpStatus: 200, reason: 'login_page', bytes: input.body.length, flowId },
        },
      ],
      'ログイン後の出勤ページとしてログイン画面が返った＝ログインできていない',
    );
  }

  // ★ ログイン画面でもない＝読めたはずのページが読めていない。画面の作りが変わった疑い
  return stop(
    [
      {
        event: 'read_work',
        outcome: 'failed',
        summary: '駅ちかの出勤ページを読み取れませんでした（画面の作りが変わった可能性があります）',
        // ★ problems の文面には駅ちかのURLが混ざる。detail には件数だけ入れる
        detail: {
          reason: page ? 'page_broken' : 'parse_error',
          problems: problems.length,
          bytes: input.body.length,
          flowId,
        },
      },
    ],
    '出勤ページが読めない: ' + problems.join(' / ').slice(0, 300),
  );
}

/** 読み取りまで成功したあと、intent ごとに次を決める。 */
function finishRead(audits: FlowAudit[], ctx: RelayFlowContext, page: WorkPage): FlowOutcome {

  switch (ctx.intent) {
    case 'connect_test':
      return {
        kind: 'done',
        audits,
        note: '接続テストに成功した（ログイン＋出勤ページの読み取りまで。書き換えはしていない）',
      };
    case 'work_dryrun':
      return {
        kind: 'plan_work',
        page,
        audits,
        note: '出勤ページを読めた。★ ここでフクエスの出勤と突き合わせる（送らない）',
        cookie: ctx.cookie,   // ★ 第1270便: 読んだページの Cookie を足したもの（afterReadWork）
      };
    case 'work_push':
      // ★ 送る側も、まず同じ形で計画を立て直す。**承認の時点ではなく、いま読んだページで組む。**
      //   指紋が承認時と違えば呼び出し側が止める（設計メモ §11-3）。
      return {
        kind: 'plan_work',
        page,
        audits,
        note: '出勤ページを読めた。★ 承認された内容と一致するか確かめてから送る',
        cookie: ctx.cookie,   // ★ 第1270便: 読んだページの Cookie を足したもの（afterReadWork）
      };
    case 'mail_dryrun':
    case 'mail_apply':
      // ★ ここへは来ない（メールの用事は出勤ページを読みに行かない）。★ 網羅は外さない
      return stop(audits, 'メールアドレスの取り込みは出勤ページを使わない（ここへは来ないはず）');
    case 'roster_read':
      // ★★ ここへは来ない（roster_read は出勤ページを読みに行かない）。
      //   ★ だが switch は網羅させる。網羅を外すと「足したのに繋いでいない」が静かに通る。
      return stop(audits, '名簿の読み取りは出勤ページを使わない（ここへは来ないはず）');
    case 'sokuhime_read':
    case 'sokuhime_push':
    case 'sokuhime_auto':
      // ★ ここへは来ない（即ヒメは出勤ページを読みに行かない）。★ 網羅は外さない（第213・214便）
      return stop(audits, '即ヒメは出勤ページを使わない（ここへは来ないはず）');
    case 'bump_auto':
    case 'bump_push':
      // ★ 第1305便: 上位表示は管理画面トップを読む（出勤ページは使わない）
      return stop(audits, '上位表示は出勤ページを使わない（ここへは来ないはず）');
    case 'sort_push':
      // ★ 第1557便: 並び順は女の子一覧（エステ魂は表示順の画面）を使う。★ 網羅は外さない
      return stop(audits, '並び順は出勤ページを使わない（ここへは来ないはず）');
    case 'diary_read':
      // ★ ここへは来ない（写メ日記は出勤ページを読みに行かない）。★ 網羅は外さない
      //   ★★ この見張りが、いま実際に働いた: diary_read を足した時点でコンパイルが止まった（第94便）
      return stop(audits, '写メ日記の取り込みは出勤ページを使わない（ここへは来ないはず）');
    case 'photo_push':
      // ★ ここへは来ない（写真の送信は出勤ページを読みに行かない）。★ 網羅は外さない
      //   ★★ この見張りがまた働いた: photo_push を足した時点でコンパイルが止まった（第107便）
      return stop(audits, '写真の送信は出勤ページを使わない（ここへは来ないはず）');
    case 'diary_dryrun':
    case 'diary_push':
    case 'diary_auto':
    case 'sokusera_push':
    case 'sokusera_auto':
      // ★ ここへは来ない（エステ魂の日記は出勤ページを読みに行かない）。★ 網羅は外さない
      //   ★★★ 第130便でもこの見張りが働いた。★ intent を足した時点でコンパイルが止まった。
      return stop(audits, 'エステ魂の写メ日記は出勤ページを使わない（ここへは来ないはず）');
    case 'article_dryrun':
    case 'article_push':
    case 'article_slots':
    case 'article_auto':
      // ★★ ここへは来ない（新着情報は出勤ページを使わない）。
      //   ★ それでも【黙って通さない】。★ 来たら止める
      return stop(audits, '新着情報は出勤ページを使わない（ここへは来ないはず）');
    case 'girl_create':
      // ★ ここへは来ない（駅ちかの登録は女の子一覧しか使わない）。★ 網羅は外さない（第234便）
      //   ★★★ ここへ来たということは、登録の流れが出勤ページへ迷い込んだということ。
      //     ★ 人を増やす前に必ず止める
      return stop(audits, '駅ちかの登録は出勤ページを使わない（ここへは来ないはず）');
    case 'girl_edit':
      // ★ ここへは来ない（プロフィール更新は編集ページしか使わない）。★ 網羅は外さない（第415便）
      return stop(audits, '駅ちかのプロフィール更新は出勤ページを使わない（ここへは来ないはず）');
    case 'cast_create':
      // ★ ここへは来ない（エステ魂の登録は駅ちかの出勤ページを使わない）。★ 網羅は外さない（第232便）
      //   ★★★ 相手の媒体が違う。★ 人を増やす前に必ず止める
      return stop(audits, 'エステ魂の登録は駅ちかの出勤ページを使わない（ここへは来ないはず）');
    case 'cast_edit':
      // ★ ここへは来ない（エステ魂のプロフィール更新は駅ちかの出勤ページを使わない）。★ 網羅は外さない（第430便）
      return stop(audits, 'エステ魂のプロフィール更新は駅ちかの出勤ページを使わない（ここへは来ないはず）');
    case 'cast_photo':
      // ★ ここへは来ない（エステ魂の写真は駅ちかの出勤ページを使わない）。★ 網羅は外さない（第243便）
      //   ★★★ 相手の媒体が違う。★ 1枚も送る前に必ず止める
      return stop(audits, 'エステ魂の写真は駅ちかの出勤ページを使わない（ここへは来ないはず）');
    case 'cast_hide':
      // ★ ここへは来ない（エステ魂の非表示は駅ちかの出勤ページを使わない）。★ 網羅は外さない（第229便）
      //   ★★★ ここへ来たということは、非表示の流れが駅ちかへ迷い込んだということ。
      //     ★ 相手の媒体が違う。★ 押す前に必ず止める
      return stop(audits, 'エステ魂の非表示は駅ちかの出勤ページを使わない（ここへは来ないはず）');
    case 'girl_delete':
      // ★ ここへは来ない（削除は女の子一覧しか使わない）。★ 網羅は外さない（第228便）
      //   ★★★ ここへ来たということは、削除の流れが出勤ページへ迷い込んだということ。
      //     ★ 消す前に必ず止める。★ 「たぶん大丈夫」で先へ進めない
      return stop(audits, '削除は出勤ページを使わない（ここへは来ないはず）');
    case 'work_auto':
      // ★★★ 自動反映（第48便）。組み立てから送信までを1回のフローで閉じる。
      //   ★ 指紋は突き合わせない（人が見た内容が無い・§53）。担保は厳しい方の blockers。
      return {
        kind: 'plan_work',
        page,
        audits,
        note: '出勤ページを読めた。★ 自動反映：厳しい方の見張りを通ったら送る',
        cookie: ctx.cookie,   // ★ 第1270便: 読んだページの Cookie を足したもの（afterReadWork）
      };
    default: {
      // ★★ intent を増やしたらここがコンパイルエラーになる。
      //   「足したのに繋いでいない」を静かに通さないための見張り（第40便 §4 と同じ形）
      const never: never = ctx.intent;
      return stop(audits, '扱い方の決まっていない intent: ' + String(never));
    }
  }
}

// ────────────────────────── 書き込みの応答 ──────────────────────────

/**
 * 出勤を書いたあとの応答（第46便）。
 *
 * ★★★ ここでは【成否を判定しない】。ログインのときとまったく同じ理由（このファイル冒頭）。
 *   駅ちかが更新に成功したとき何を返すか（302か200か・本文に何が出るか）は**未確認**。
 *   推測で「成功」と書くと、書けていないのに「更新しました」という監査ログが残る。
 *   → ★ **読み直して突き合わせた結果を、書き込みの成否そのものとする。**
 *
 * ★★ 失敗しても投げ直さない。全件上書きのフォームを再送するのは危険度が高い。
 *   人が画面を見て、もう一度承認するところからやり直す。
 */
function afterWriteWork(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;

  if (input.status >= 400) {
    return stop(
      [
        {
          event: 'write_work',
          outcome: 'failed',
          summary:
            '駅ちかの出勤を更新できませんでした（応答 ' + input.status + '）。' +
            '更新されたかどうかは確認が必要です',
          detail: { httpStatus: input.status, reason: 'http_error', flowId },
        },
      ],
      '書き込みの応答が ' + input.status + ' だった',
    );
  }

  // ★ ログイン画面へ戻された＝セッションが切れた。書けていない可能性が高いが、
  //   ★★ 「書けていない」と言い切らない。読み直して確かめる術がこの段では無い。
  const location = String(input.headers['location'] ?? '');
  if (input.status >= 300 && input.status < 400 && location.includes('/admin/login')) {
    return stop(
      [
        {
          event: 'write_work',
          outcome: 'failed',
          summary:
            '駅ちかの出勤を更新中にログイン画面へ戻されました。更新されたかどうかは確認が必要です',
          detail: { httpStatus: input.status, reason: 'back_to_login', flowId },
        },
      ],
      '書き込み中にログイン画面へ戻された',
    );
  }

  // ★ ここで「成功」と書かない。次の段（読み直し）だけが成否を知っている。
  // ★ 第1270便: 書き込みの応答が返した Cookie も足す（セッションの入れ替えがあっても、読み直しがログイン画面へ戻されないように）。
  //   応答の番号と転送先（パスだけ）は、照合が合わなかったときの記録に残す（★ これまで何も残らず、原因を追えなかった）。
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined) || ctx.cookie;
  let writeRedirect = '';
  if (location) {
    try { writeRedirect = new URL(location, EKICHIKA_ORIGIN).pathname.slice(0, 80); } catch { writeRedirect = ''; }
  }
  return {
    kind: 'next',
    next: {
      purpose: 'verify_work',
      method: 'GET',
      url: EKICHIKA_WORK_URL,
      headers: buildReadWorkRequest(cookie),
      body: '',
      context: { ...ctx, cookie, writeHttpStatus: input.status, ...(writeRedirect ? { writeRedirect } : {}) },
    },
    audits: [],
    note: '書き込みの応答を受け取った。★ 成否は読み直して突き合わせてから判定する',
  };
}

/**
 * 書いたあとに読み直したページ（第46便）。★ ここが【書き込みの成否そのもの】。
 *
 * 見ているのは3系統（verifyAfterWrite）:
 *   1. 人数        … 切り捨て（max_input_vars）の主症状
 *   2. セルの中身  … 1件ずつ
 *   3. 日別出勤人数… 画面側が自分で数えた値＝こちらの計算と独立した第2の目
 */
function afterVerifyWork(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;
  const changed = ctx.changeCount ?? 0;

  const unknown = (reason: string, note: string): FlowOutcome =>
    stop(
      [
        {
          event: 'verify_work',
          outcome: 'failed',
          // ★★ 「更新できませんでした」と書かない。**確かめられなかった**が正確
          summary:
            '★ 駅ちかの出勤を更新後に読み直せませんでした。更新されたかどうかは確認が必要です',
          detail: { reason, flowId },
        },
      ],
      note,
    );

  if (input.status !== 200) return unknown('http_error', '読み直しの応答が ' + input.status + ' だった');

  let after: WorkPage | null = null;
  try {
    after = parseWorkPage(input.body);
  } catch {
    return unknown('parse_error', '読み直したページを解析できなかった');
  }
  if (checkWorkPage(after).length > 0) return unknown('page_broken', '読み直したページが読めない形だった');

  let sent: GirlWork[];
  try {
    sent = decodeGirlWork(ctx.sentPacked ?? '');
  } catch {
    return unknown('sent_broken', '送った内容を復元できなかった');
  }
  if (sent.length === 0) return unknown('sent_missing', '送った内容が文脈に残っていない');

  const v = verifyAfterWrite(sent, after, { expectedDateLabels: ctx.expectedDateLabels });

  // ★★★ 第1654便: 合わなかったのが「画面上の日別出勤人数」だけなら、反映できたとして記録する。
  //   ★ セル（全員・全日の時刻）・人数・日付はすべて一致している＝書き込みは届いている。
  //   ★ 食い違いは消さずに注記（headerOnly）として残す。★ セルが1件でも違えば、これまでどおり失敗。
  if (!v.ok && onlyHeaderCountMismatch(v.problems)) {
    const first = v.problems[0];
    return {
      kind: 'done',
      audits: [
        { event: 'write_work', outcome: 'ok', detail: { changed, people: sent.length, flowId } },
        {
          event: 'verify_work',
          outcome: 'ok',
          detail: {
            people: after.girls.length,
            headerOnly: v.problems.length,
            sample: first ? (first.kind + ' ' + first.detail).slice(0, 110) : '',
            flowId,
          },
        },
      ],
      note: '書き込みと照合が終わった（変更' + changed + '件・' + sent.length + '名）。画面の日別人数だけ' + v.problems.length + '日ぶん食い違い（駅ちか側の数え方）',
    };
  }

  if (v.ok) {
    // ★★ ここで初めて「更新した」と言える。write_work の 'ok' もこの瞬間に書く。
    return {
      kind: 'done',
      audits: [
        { event: 'write_work', outcome: 'ok', detail: { changed, people: sent.length, flowId } },
        { event: 'verify_work', outcome: 'ok', detail: { people: after.girls.length, flowId } },
      ],
      note: '書き込みと照合が終わった（変更' + changed + '件・' + sent.length + '名）',
    };
  }

  // ★★★ 一致しなかった。**ここは黙ってはいけない場所。**
  //   「送ったつもり」を作らないために、店舗に見える文言も強くしてある（mediaAudit）。
  // ★★★ 第1270便（2026-10-07）: 合わなかった回を write_work 'ok' と記録しない。
  //   ★ この関数の頭に「読み直して突き合わせた結果を、書き込みの成否そのものとする」とあるのに、合わなかった側でも 'ok' を書いていた。
  //     そのせいで（ラビリンス様で2日間）:
  //       ・連携の記録に「出勤を更新しました」と出る（入っていないのに）
  //       ・「3回続けて反映できなかったら自動をやめて知らせる」（shouldGiveUpAuto・write_work の結果だけを数える）が働かない
  //       ・自動の周が「同期できた」と記録して、出勤が変わるまで送り直さない（第1245便・write_work ok を見ている）
  //   → 'failed' にする。理由は reason: 'verify_mismatch'。
  // ★ 合わなかった中身も残す（種類ごとの件数・最初の1件・書き込みの応答の番号）。★ 名前は入れない（番号と日と時刻だけ）。
  const countOf = (kind: string): number => v.problems.filter((p) => p.kind === kind).length;
  const firstCell = v.problems.find((p) => p.kind === 'cell_mismatch') ?? v.problems[0];
  //   名前は「番号（名前） 日N: …」「番号（名前） が送信後の…」の形でしか入らない（ekichikaWorkParse の verifyAfterWrite）→ 括弧ごと落とす
  const stripName = (d: string): string => d.replace(/^([^（\s]+)（.*）(?= 日\d+:| が送信後)/, '$1');
  const sample = firstCell ? (firstCell.kind + ' ' + stripName(firstCell.detail)).slice(0, 110) : '';
  return stop(
    [
      { event: 'write_work', outcome: 'failed', detail: { changed, people: sent.length, reason: 'verify_mismatch', flowId } },
      {
        event: 'verify_work',
        outcome: 'failed',
        detail: {
          problems: v.problems.length,
          cells: countOf('cell_mismatch'),
          dayCounts: countOf('header_count_mismatch'),
          girlCount: countOf('girl_count_mismatch') + countOf('girl_missing'),
          dateShifted: countOf('date_shifted'),
          people: after.girls.length,
          writeStatus: ctx.writeHttpStatus ?? null,
          writeTo: ctx.writeRedirect ?? null,
          sample,
          flowId,
        },
      },
    ],
    '書き込み後の照合が一致しない: ' + v.problems.map((p) => p.kind + ' ' + p.detail).join(' / ').slice(0, 300),
  );
}

// ══════════════════════════════════════════════════════════════════
// エステラブの段（第78便）
//
// ★★★ 駅ちかの段（login / read_work / …）には一切触れていない。
//   段の名前を分けることで、既存の判定に手を入れずに足せる。
//   ★ フロー文脈の形も変えていないので RELAY_FLOW_VERSION も据え置き。
//     → **走っている途中の駅ちかのジョブは、この便で止まらない。**
//
// ★★★ この2段でやるのは【ログインして名簿を読む】まで。**1文字も書き換えない。**
//   ★ 出勤を書く段（esulove_write_work）は、突き合わせ（mediaMatch）を挟んでから足す。
// ══════════════════════════════════════════════════════════════════

/**
 * エステラブのログインの応答。
 * ★ ここでは監査ログを書かない。まだ成否が分からないから（駅ちかの afterLogin と同じ作法）。
 */
function afterEsuloveLogin(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;

  if (input.status >= 400) {
    return stop(
      [{ event: 'login', outcome: 'failed', detail: { httpStatus: input.status, reason: 'http_error', flowId } }],
      'エステラブのログインの応答が ' + input.status + ' だった',
    );
  }

  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);
  if (!cookie) {
    // ★ 解釈の余地なく失敗。セッションが無ければ次の GET は必ずログイン画面になる
    return stop(
      [{
        event: 'login',
        outcome: 'failed',
        summary:
          'エステラブにログインできませんでした（セッションが返りませんでした）。' +
          'ログインID・パスワードをご確認ください',
        detail: { httpStatus: input.status, reason: 'no_cookie', flowId },
      }],
      'エステラブのログインで Cookie が返らなかった',
    );
  }

  // ★★ エステラブは失敗しても 200 を返す作り。★ 本文でログイン画面かどうかを見る
  const judged = judgeEsuloveLogin(input.body);
  if (judged !== null && !judged.ok) {
    return stop(
      [{
        event: 'login',
        outcome: 'failed',
        summary:
          'エステラブにログインできませんでした（ログイン画面が返りました）。' +
          'ログインID・パスワードをご確認ください',
        detail: { httpStatus: input.status, reason: 'back_to_login', flowId },
      }],
      'エステラブのログイン後にログイン画面が返った',
    );
  }
  // ★ judged === null は「見分けがつかない」。★ ここで止めない——次の一覧の応答で分かる。
  //   止めると、画面の作りが少し変わっただけで連携が全部止まる。★ 判断は材料が揃う段でする。

  const next = buildEsuloveTherapistListRequest(cookie);
  return {
    kind: 'next',
    audits: [],
    note: 'エステラブにログインできた（' + (judged === null ? '確証は次の段で' : '確認済み') + '）',
    next: {
      purpose: 'esulove_therapists',
      method: next.method,
      url: next.url,
      headers: next.headers,
      body: '',
      context: { ...ctx, cookie },
    },
  };
}

/**
 * エステラブのセラピスト一覧の応答。
 * ★★ 読めたら【次を積まない】。★ ここでエステラブとのやりとりは終わり。何も書き換えていない。
 */
function afterEsuloveTherapists(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;

  if (input.status >= 300 && input.status < 400) {
    const location = String(input.headers['location'] ?? '');
    if (location.includes('/admin/login')) {
      return stop(
        [{
          event: 'login',
          outcome: 'failed',
          summary:
            'エステラブにログインできませんでした（ログイン画面へ戻されました）。' +
            'ログインID・パスワードをご確認ください',
          detail: { httpStatus: input.status, reason: 'back_to_login', flowId },
        }],
        'ログイン後のセラピスト一覧がログイン画面へ戻された＝ログインできていない',
      );
    }
    return stop(
      [{
        event: 'read_girls',
        outcome: 'failed',
        summary: 'エステラブのセラピスト一覧を開けませんでした（別の場所へ転送されました）',
        detail: { httpStatus: input.status, reason: 'redirected', flowId },
      }],
      'セラピスト一覧が ' + input.status + ' で転送された（' + ESULOVE_THERAPIST_URL + '）',
    );
  }

  if (input.status >= 400) {
    return stop(
      [{
        event: 'read_girls',
        outcome: 'failed',
        summary: 'エステラブのセラピスト一覧を開けませんでした',
        detail: { httpStatus: input.status, reason: 'http_error', flowId },
      }],
      'セラピスト一覧の応答が ' + input.status + ' だった',
    );
  }

  const parsed = parseEsuloveTherapists(input.body);
  if (parsed.rows.length === 0) {
    // ★★ 0人 と 読めなかった を混ぜない。★ ここへ来るのは「読めなかった」ほう
    //   （ログインできていない／画面の作りが変わった）。★ 「0人でした」と言わない
    return stop(
      [{
        event: 'read_girls',
        outcome: 'failed',
        summary: 'エステラブのセラピスト一覧を読み取れませんでした（画面の作りが変わった可能性があります）',
        detail: { httpStatus: input.status, reason: 'parse_empty', flowId },
      }],
      'セラピスト一覧を1人も読み取れなかった: ' + (parsed.warnings[0] ?? '理由不明'),
    );
  }

  const dup = duplicateNames(parsed.rows);
  return {
    kind: 'esulove_roster',
    rows: parsed.rows,
    warnings: parsed.warnings,
    audits: [{
      event: 'read_girls',
      outcome: 'ok',
      // ★ 名前を監査ログに入れない。★ 件数だけ（mediaAudit の scrubAuditDetail と同じ考え）
      summary:
        'エステラブのセラピストを ' + parsed.rows.length + '人 読み取りました' +
        (dup.length > 0 ? '（★ 同じ名前が ' + dup.length + '組 あります）' : ''),
      detail: {
        count: parsed.rows.length,
        duplicates: dup.length,
        warnings: parsed.warnings.length,
        flowId,
      },
    }],
    note:
      'エステラブの名簿を ' + parsed.rows.length + '人 読めた' +
      (dup.length > 0 ? ' / ★ 同名 ' + dup.length + '組' : '') +
      (parsed.warnings.length > 0 ? ' / ★ 気になること ' + parsed.warnings.length + '件' : ''),
  };
}

// ────────────────────────── 写メ日記（第94便）──────────────────────────
//
// ★★★ この段は【読むだけ】。★ 駅ちかへ POST は1本も投げない。
// ★★ どの日記を開くかは、ここでは決めない。★ salon_diary_imports を読まないと決められないため、
//   一覧を読めたら呼び出し側へ返す（plan_work / maillist と同じ形）。

/** これから開く日記1件ぶん。★ 投稿日時は一覧でしか取れないので、ここで運ぶ。 */
export type DiaryQueueItem = { id: string; postedAt: string | null };

/** 一覧のNページ目を読む GET を組み立てる。★ 何ページ目かは文脈に残す。 */
export function buildReadDiaryListRequest(ctx: RelayFlowContext, pageNumber: number): FlowNextRequest {
  const n = Number.isFinite(pageNumber) && pageNumber > 1 ? Math.floor(pageNumber) : 1;
  return {
    purpose: 'read_diary_list',
    method: 'GET',
    url: ekichikaDiaryListUrl(n),
    headers: buildReadWorkRequest(ctx.cookie),
    body: '',
    // ★ diaryId は前の段の残りが混ざらないよう、ここで必ず消す
    context: { ...ctx, diaryPage: n, diaryId: undefined },
  };
}

/**
 * 日記1件を開く GET を組み立てる。
 * ★★★ 開きに行った日記IDを【文脈に残す】。★ 応答をパーサに渡すとき、突き合わせに使う。
 *   ★ 残さないと「別の日記が返ってきた」を見つけられない（＝Aさんの日記がBさんの名前で載る）。
 */
export function buildReadDiaryDetailRequest(
  ctx: RelayFlowContext,
  diaryId: string,
  postedAt?: string | null,
): FlowNextRequest {
  const url = ekichikaDiaryDetailUrl(diaryId); // ★ 数字でなければここで例外
  return {
    purpose: 'read_diary_detail',
    method: 'GET',
    url,
    headers: buildReadWorkRequest(ctx.cookie),
    body: '',
    context: { ...ctx, diaryId: String(diaryId), diaryPostedAt: postedAt ?? null },
  };
}

/**
 * ログインが切れていないかを見る（写メ日記の段で共通）。
 * ★ 転送でログイン画面へ戻された／本文がログイン画面だった、を1か所にまとめる。
 * ★ null なら「ログインは生きている」。
 */
function diaryLoginLost(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
  what: string,
): FlowOutcome | null {
  if (input.status >= 300 && input.status < 400) {
    const location = String(input.headers['location'] ?? '');
    if (location.includes('/admin/login')) {
      return stop(
        [
          {
            event: 'login',
            outcome: 'failed',
            summary:
              '駅ちかにログインできませんでした（ログイン画面へ戻されました）。' +
              '店舗ID・ログインID・パスワードをご確認ください',
            detail: { httpStatus: input.status, reason: 'back_to_login', flowId: ctx.flowId },
          },
        ],
        what + 'がログイン画面へ戻された＝ログインできていない',
      );
    }
    return null;
  }
  if (input.status === 200 && looksLikeEkichikaLoginPage(input.body)) {
    return stop(
      [
        {
          event: 'login',
          outcome: 'failed',
          summary:
            '駅ちかにログインできませんでした（ログイン画面が返りました）。' +
            'ログインID・パスワードをご確認ください',
          detail: { httpStatus: 200, reason: 'login_page', bytes: input.body.length, flowId: ctx.flowId },
        },
      ],
      what + 'としてログイン画面が返った＝ログインできていない',
    );
  }
  return null;
}

/**
 * 一覧の応答。
 * ★★ 読めなければ **止める**。★ 一覧が読めない＝この店では1件も進められない（全件に効く failure）。
 */
function afterReadDiaryList(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;
  const pageNumber = Number.isFinite(ctx.diaryPage) && (ctx.diaryPage ?? 0) > 0 ? Number(ctx.diaryPage) : 1;

  const lost = diaryLoginLost(input, ctx, '写メ日記の一覧');
  if (lost) return lost;

  if (input.status >= 300 && input.status < 400) {
    return stop(
      [
        {
          event: 'read_diary_list',
          outcome: 'failed',
          summary: '駅ちかの写メ日記の一覧を開けませんでした（別の場所へ転送されました）',
          detail: { httpStatus: input.status, reason: 'redirected', page: pageNumber, flowId },
        },
      ],
      '写メ日記の一覧が想定外の場所へ転送された',
    );
  }

  if (input.status !== 200) {
    return stop(
      [
        {
          event: 'read_diary_list',
          outcome: 'failed',
          detail: { httpStatus: input.status, reason: 'http_error', page: pageNumber, flowId },
        },
      ],
      '写メ日記の一覧の応答が ' + input.status + ' だった',
    );
  }

  const page = parseEkichikaDiaryList(input.body);

  if (diaryListUsable(page)) {
    return {
      kind: 'diary_list',
      page,
      pageNumber,
      audits: [
        // ★ 一覧が読めた＝ログインできた（この作法は出勤・名簿と同じ）
        { event: 'login', outcome: 'ok', detail: { flowId } },
        {
          event: 'read_diary_list',
          outcome: 'ok',
          // ★ 件数とページ番号だけ。★ 日記の中身も名前も入れない
          detail: { diaries: page.rows.length, page: pageNumber, flowId },
        },
      ],
      note:
        '写メ日記の一覧を読めた（' + pageNumber + 'ページ目・' + page.rows.length + '件）。' +
        '★ 駅ちかへは何も書いていない。★ どれを開くかは呼び出し側が決める',
    };
  }

  return stop(
    [
      {
        event: 'read_diary_list',
        outcome: 'failed',
        summary: '駅ちかの写メ日記の一覧を読み取れませんでした（画面の作りが変わった可能性があります）',
        detail: {
          reason: page.rows.length === 0 ? 'parse_error' : 'page_broken',
          problems: page.problems.length,
          diaries: page.rows.length,
          page: pageNumber,
          bytes: input.body.length,
          flowId,
        },
      },
    ],
    '写メ日記の一覧を読み取れなかった: ' + (page.problems[0] ?? '理由なし'),
  );
}

/**
 * 日記1件の応答。
 *
 * ★★★ 読めなかったときも 'diary_detail' で返す（stop にしない）。理由は FlowOutcome の説明のとおり。
 *   ★ 呼び出し側は必ず diaryDetailUsable() を見て、読めていないものは
 *     `skipped:unreadable` として記録すること（§375 のとおり1日1回だけ開き直る）。
 */
function afterReadDiaryDetail(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;
  const diaryId = String(ctx.diaryId ?? '');

  if (!diaryId) {
    // ★ どの日記を開いたのか分からない応答は、記録の書き先も決められない。★ 進めない
    return stop(
      [{ event: 'read_diary_detail', outcome: 'failed', detail: { reason: 'no_diary_id', flowId } }],
      '開きに行った日記IDが文脈に無い（buildReadDiaryDetailRequest を通していない）',
    );
  }

  const lost = diaryLoginLost(input, ctx, '写メ日記');
  if (lost) return lost;

  if (input.status !== 200) {
    // ★★ 1件のHTTP失敗で店ごと止めない。★ その日記だけ見送って、次の周へ回す
    const detail = parseEkichikaDiaryDetail('', diaryId);
    return {
      kind: 'diary_detail',
      detail,
      diaryId,
      audits: [
        {
          event: 'read_diary_detail',
          outcome: 'failed',
          summary: '駅ちかの写メ日記を1件開けませんでした',
          detail: { httpStatus: input.status, reason: 'http_error', flowId },
        },
      ],
      note: '日記 ' + diaryId + ' の応答が ' + input.status + ' だった。★ この1件だけ見送る',
    };
  }

  // ★★★ 開きに行った日記IDを必ず渡す（取り違えを見つけるため）
  const detail = parseEkichikaDiaryDetail(input.body, diaryId);

  if (diaryDetailUsable(detail)) {
    return {
      kind: 'diary_detail',
      detail,
      diaryId,
      audits: [
        {
          event: 'read_diary_detail',
          outcome: 'ok',
          // ★ 中身は入れない。★ 公開か・写真があるか、までにとどめる
          detail: {
            hasImage: detail.imageUrl !== null,
            isPublic: detail.isPublic === true,
            flowId,
          },
        },
      ],
      note:
        '日記 ' + diaryId + ' を読めた（' + (detail.isPublic ? '公開' : '非公開') + '・写真' +
        (detail.imageUrl ? 'あり' : 'なし') + '）。★ 駅ちかへは何も書いていない',
    };
  }

  return {
    kind: 'diary_detail',
    detail,
    diaryId,
    audits: [
      {
        event: 'read_diary_detail',
        outcome: 'failed',
        summary: '駅ちかの写メ日記を1件読み取れませんでした（画面の作りが変わった可能性があります）',
        detail: {
          reason: 'parse_error',
          problems: detail.problems.length,
          bytes: input.body.length,
          flowId,
        },
      },
    ],
    note: '日記 ' + diaryId + ' を読み取れなかった: ' + (detail.problems[0] ?? '理由なし'),
  };
}


// ────────────────────────── 写真の送信（第107便） ──────────────────────────
//
// ★★★ 3つの POST（upload / crop 3:4 / crop 正方形）のあいだに、必ず編集ページを読み直す。
//   ★ fuel_csrf_token をそのページから拾う。★ 使い捨てでも、cookie で回っていても、どちらでも壊れない。
//   ★ 代償は GET が2回増えるだけ。★ 写真の送信は1日に何度も無い。
//
// ★★ 応答は JSON。★ src が空なら message が理由（駅ちかの JS もそう読む）。
//   ★ JSON でなければ、ログイン画面が返った可能性 → diaryLoginLost と同じ形で止める。

function photoHeadersGet(ctx: RelayFlowContext): Record<string, string> {
  return {
    'user-agent': RELAY_USER_AGENT,
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'accept-language': 'ja,en-US;q=0.9,en;q=0.8',
    referer: EKICHIKA_LOGIN_URL,
    cookie: ctx.cookie,
  };
}

function photoHeadersPost(ctx: RelayFlowContext, urlencoded: boolean): Record<string, string> {
  const h: Record<string, string> = {
    'user-agent': RELAY_USER_AGENT,
    accept: 'application/json, text/javascript, */*; q=0.01',
    'accept-language': 'ja,en-US;q=0.9,en;q=0.8',
    origin: EKICHIKA_ORIGIN,
    referer: ekichikaGirlEditUrl(ctx.photoGirlId ?? '0'),
    'x-requested-with': 'XMLHttpRequest',
    cookie: ctx.cookie,
  };
  // ★ ファイル付きのときは content-type を付けない（境界は curl が付ける・第106便）
  if (urlencoded) h['content-type'] = 'application/x-www-form-urlencoded';
  return h;
}

/** 編集ページを読みに行く。★ photoStage が「次に何をするか」を持っている。 */
export function buildReadPhotoPageRequest(ctx: RelayFlowContext): FlowNextRequest {
  if (!ctx.photoGirlId) throw new Error('photoGirlId が無い');
  return {
    purpose: 'read_photo_page',
    method: 'GET',
    url: ekichikaGirlEditUrl(ctx.photoGirlId),
    headers: photoHeadersGet(ctx),
    body: '',
    context: ctx,
  };
}

function photoStop(
  ctx: RelayFlowContext,
  reason: string,
  summary: string,
  note: string,
  extra?: Record<string, string | number | boolean | null>,
): FlowOutcome {
  return stop(
    [{ event: 'push_photo', outcome: 'stopped', summary, detail: { reason, slot: ctx.photoSlot ?? null, flowId: ctx.flowId, ...(extra ?? {}) } }],
    note,
  );
}

/**
 * ★★ 応答が読めなかったときに、原因を絞れるだけの材料を記録に残す（第107便の実弾で足りなかった）。
 *   ★ 2026-09-02 の初回: 大画像は駅ちかに入ったのに「応答が読めない」で止まり、番号しか残らず原因が絞れなかった。
 *   ★ 先頭100文字だけ。★ JSON なら { で始まるので、URL として落とされない（mediaAudit の scrub）。
 */
function responseClue(input: { status: number; headers: Record<string, string | string[]>; body: string }): Record<string, string | number | null> {
  const ct = input.headers['content-type'];
  return {
    httpStatus: input.status,
    responseType: Array.isArray(ct) ? String(ct[0] ?? '') : String(ct ?? ''),
    bodyBytes: input.body.length,
    bodyHead: input.body.slice(0, 100).replace(/\s+/g, ' '),
  };
}

/**
 * ★★★★ 【第246便】照合が外れたときの、店舗様にも読める1行。
 *   ★ 「入っていない」と言い切らない。★ **別の枠に入っているかもしれない**（第244便でエステ魂が実際にそうだった）。
 */
function photoVerifySummary(reason: string, slot: number, gotSlot: number | null): string {
  if (reason === 'slot_overwritten') {
    return '駅ちかへ写真を送ったところ、もとから入っていた写真が変わってしまいました（★ 至急ご確認ください）';
  }
  if (reason === 'slot_mismatch') {
    return '駅ちかへ写真を送りましたが、指定した枠' + slot + 'ではなく枠' + String(gotSlot ?? '?') + 'に入りました（★ 画面をご確認ください）';
  }
  if (reason === 'slot_extra') {
    return '駅ちかの枠' + slot + 'には入りましたが、枠' + String(gotSlot ?? '?') + 'も同時に変わっていました（★ 画面をご確認ください）';
  }
  if (reason === 'slot_missing') {
    return '写真を送った枠が読み直しで見つかりませんでした';
  }
  return '駅ちかへ写真を送りましたが、枠' + slot + 'に入っていませんでした（★ 別の枠に入っていないか画面をご確認ください）';
}

/**
 * ★★★★ 【第253便】複数枚で走ったときの「入れた枠・飛ばした枠」。
 *   ★ 空のときは欄そのものを出さない（★ 空文字で埋めない・第250便 §2 と同じ作法）。
 */
function photoTally(ctx: RelayFlowContext): Record<string, string> {
  const put = (ctx.photoPut ?? []).join(',');
  const skipped = (ctx.photoSkippedSlots ?? []).join(',');
  return {
    ...(put ? { put } : {}),
    ...(skipped ? { skipped } : {}),
  };
}

/**
 * ★★★★★★ 【第253便】複数枚の**最後に1本だけ**残すまとめ。
 *   ★ 1枚ごとの `push_photo` は今までどおり残る。★ これはその上に乗る「結局どうなったか」の1行。
 *   ★★★ **飛ばした枠を必ず書く。** ★「5枚あるのに3枚しか入っていない」を、あとから追えるように。
 */
function photoSummaryAudit(ctx: RelayFlowContext, put: number[], after: string): FlowAudit {
  const skipped = ctx.photoSkippedSlots ?? [];
  const summary =
    '駅ちかへ写真を' + put.length + '枚送りました'
    + (put.length > 0 ? '（枠 ' + put.join('・') + '）' : '')
    + (skipped.length > 0 ? '。★ 枠 ' + skipped.join('・') + ' は既に写真が入っていたため送っていません' : '');
  return {
    event: 'push_photo',
    outcome: 'ok',
    summary,
    detail: {
      girlId: ctx.photoGirlId ?? null,
      count: put.length,
      put: put.join(',') || null,
      skipped: skipped.join(',') || null,
      after,
      flowId: ctx.flowId,
    },
  };
}

/**
 * 編集ページの応答。★ 読めた＝ログインできている。★ ここから photoStage に応じて次の POST を組む。
 */
function afterReadPhotoPage(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const lost = diaryLoginLost(input, ctx, '編集ページ');
  if (lost) return lost;
  if (input.status !== 200) {
    return photoStop(ctx, 'http_' + input.status, '駅ちかの編集ページを開けませんでした（' + input.status + '）', '編集ページが ' + input.status);
  }
  const girlId = ctx.photoGirlId ?? '';
  const slot = ctx.photoSlot;
  const file = ctx.photoFile;
  const stage = ctx.photoStage ?? 'upload';
  // ★ girl_id だけは、どの段でも要る（★ 読むだけの段〈probe〉も、誰の編集ページかを突き合わせるため）
  if (!girlId) {
    return photoStop(ctx, 'context_missing', '写真の送信に要る情報が揃っていません', '文脈に girlId / slot / file が無い');
  }

  const page = parsePhotoPage(input.body, girlId);
  if (page.problems.length > 0) {
    return stop(
      [{ event: 'read_photo_page', outcome: 'failed', summary: '駅ちかの編集ページの形が想定と違ったため止めました', detail: { reason: page.problems[0].slice(0, 100), slot: slot ?? null, flowId: ctx.flowId } }],
      '編集ページが読めない: ' + page.problems.join(' / '),
    );
  }

  // ★★★ 第1281便（2026-10-07）: 編集ページの応答が配った Cookie を足してから、次の POST（アップロード・切り抜き）を組む。
  //   ★ この3つの POST は、いま読んだページの fuel_csrf_token を送る。その合言葉と同じ応答で配られた Cookie を持っていく。
  //   ★ 写真を合わせる道（photoSync）は第421便から足していた。足していなかったのは 登録直後の1枚・複数枚の道と、切り抜きの段。
  ctx = withResponseCookie(ctx, input);

  // ────────── ★★★ 第421便: コネックエフの写真に合わせる道（girl_edit のあと） ──────────
  if (ctx.photoSync === true && (stage === 'sync' || stage === 'sync_deleted')) {
    return photoSyncFromPage(input, ctx, page);
  }

  // ────────── ⓪ 読むだけ（★ 第248便。★ POST を1本も組まない） ──────────
  //   ★★★ なぜ要るか … 設計メモ §8 ④「**新規登録した直後の子にも、同じ画像枠が使えるか**」が未測のまま。
  //     ★ `apply=false` は中継ジョブを積まないので、**ページを読みにも行かない**。★ 測る道具が無かった。
  //   ★★ ここは枠の形を記録して終わる。★ 送る写真も枠の指定も要らない（★ だから file の確認より前に置く）。
  //   ★ 第246便の「送る前と後の枠の形」を、1人ぶん**先に**見る道具にもなる。
  if (stage === 'probe') {
    const shape = describePhotoSlots(page.slots);
    const blank = page.slots.every((s) => !s.hasImage);
    return {
      kind: 'done',
      audits: [{
        event: 'read_photo_page', outcome: 'ok',
        summary: '駅ちかの画像の枠の状態を読み取りました（★ 1枚も送っていません）',
        detail: { girlId, stage: 'probe', shape, blank, flowId: ctx.flowId },
      }],
      note: '読むだけ。★ 枠の形 ' + shape + (blank ? '（★ 8枠すべて空き）' : '') + '。★ 1文字も書いていない',
    };
  }

  if (!isPhotoSlot(slot) || !file) {
    return photoStop(ctx, 'context_missing', '写真の送信に要る情報が揃っていません', '文脈に girlId / slot / file が無い');
  }
  const ids = { girlId, shopId: page.shopId, slot, csrfToken: page.csrfToken };

  // ────────── ④ 照合（★ 第246便。★ ここで初めて成否が決まる） ──────────
  if (stage === 'verify') {
    const before = ctx.photoSlotsBefore;
    if (!before || before.length === 0) {
      return photoStop(ctx, 'context_missing', '照合に要る「送る前の枠の形」が文脈にありませんでした', 'photoSlotsBefore が無い');
    }
    // ★★★ 第422便: 写真を合わせる道で、もとから写真のあった枠へ上書きしたときは「入れ替わったか」で照合する
    const replacing = ctx.photoSync === true && !!before.find((x) => x.slot === slot && x.hasImage);
    const rv = replacing ? verifyPhotoReplaced(before, page.slots, slot) : null;
    const v: ReturnType<typeof verifyPhotoSlots> = replacing
      ? (rv ? { ok: false, reason: rv.reason === 'other_changed' ? 'slot_extra' : 'not_saved', slot, gotSlot: rv.changed[0] ?? null, changed: rv.changed } : { ok: true, slot, gotSlot: null, changed: [] })
      : verifyPhotoSlots(before, page.slots, slot);
    const shape = { before: describePhotoSlots(before), after: describePhotoSlots(page.slots) };
    if (!v.ok) {
      // ★★★★★★ 【第253便】照合が外れたら **残りは送らない**（設計メモ §4 ⑤）。
      //   ★ 相手の入れ方が想定と違うのに、次の1枚を重ねない。★ 傷を広げない。
      return stop(
        [{
          event: 'push_photo', outcome: 'failed',
          summary: photoVerifySummary(v.reason, slot, v.gotSlot),
          detail: {
            girlId, slot, reason: v.reason, gotSlot: v.gotSlot,
            changed: v.changed.join(',') || null, ...shape, flowId: ctx.flowId,
            ...photoTally(ctx),
            ...(ctx.photoQueue && ctx.photoQueue.length > 0
              ? { notSent: ctx.photoQueue.map((q) => q.slot).join(',') }
              : {}),
          },
        }],
        '照合で外れた（' + v.reason + '・枠 ' + slot + '／前 ' + shape.before + ' → 後 ' + shape.after + '）',
      );
    }

    const putAudit: FlowAudit = {
      event: 'push_photo', outcome: 'ok',
      summary: '駅ちかの画像の枠 ' + slot + (replacing ? ' の写真を入れ替えました' : ' に写真を1枚登録しました') + '（★ 読み直して確かめました）',
      detail: { girlId, slot, ...shape, ...(replacing ? { replaced: true } : {}), flowId: ctx.flowId },
    };
    const put = [...(ctx.photoPut ?? []), slot];

    // ★★★ 第421便: 写真を合わせる道なら、記録を返して次の枠へ（★ 同じ読み直しのページで続ける）
    if (ctx.photoSync === true) {
      const cur = ctx.photoSyncCur;
      const synced: PhotoSynced[] = cur && cur.slot === slot && cur.sourceUrl && typeof ctx.editTherapistId === 'number'
        ? [{ therapistId: ctx.editTherapistId, imageSlot: slot, sourceUrl: cur.sourceUrl }]
        : [];
      const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined) || ctx.cookie;
      return photoSyncLoop(
        {
          ...ctx, cookie, photoPut: put, photoSyncCur: undefined, photoStage: 'sync',
          photoSlot: undefined, photoFile: undefined, photoSrc: undefined, photoSlotsBefore: undefined,
          photoMainRect: undefined, photoThumbRect: undefined,
        },
        page, [putAudit], synced,
      );
    }

    // ★★ 第434便: 登録の流れ（girl_create）で入れた写真も記録に残す（★ あとから「更新する」でコネックエフに合わせられるように）
    const createSynced = ctx.intent === 'girl_create' && Number(ctx.createTherapistId ?? 0) > 0 && ctx.photoFile
      ? { photoSynced: [{ therapistId: Number(ctx.createTherapistId), imageSlot: slot, sourceUrl: ctx.photoFile.bucket + '/' + ctx.photoFile.path }] as PhotoSynced[] }
      : {};

    // ★★★★★★ 【第253便】次の1枚があれば、もう一周する（★ 1枚ごとに読み直して照合するのは変えない）。
    //   ★ 列が空なら今までどおりここで終わり（★ `photoQueue` が無ければ1文字も変わらない）。
    if (ctx.photoQueue && ctx.photoQueue.length > 0) {
      const [head, ...rest] = ctx.photoQueue;
      const nextCtx: RelayFlowContext = {
        ...ctx,
        photoSlot: head.slot,
        photoFile: head.file,
        photoStage: 'upload',
        photoQueue: rest,
        photoPut: put,
        ...(head.mainRect ? { photoMainRect: head.mainRect } : { photoMainRect: undefined }),
        ...(head.thumbRect ? { photoThumbRect: head.thumbRect } : { photoThumbRect: undefined }),
        // ★★★ 前の1枚の残りかすを持ち越さない（★ 照合の相手と src は1枚ごとに作り直す）
        photoSrc: undefined,
        photoSlotsBefore: undefined,
        // ★★★★★★ 【第255便】`photoTop` も落とす。★ これは【枠1の1枚目】だけの合図。
        //   ★ 登録の流れ（第249便）は枠1を `top:true` で入れる。★ そのまま持ち越すと、
        //     次の枠2で `top_not_slot1` に当たって**2枚目以降が1枚も入らない**。
        //   ★★ 第253便までは `all` と `top` を混ぜなかったので出なかった。★ 繋いだ瞬間に出る。
        //   → ★★★ 第249便 §2 と同じ形（★ 繋ぐ前に、繋ぎ先が何を前提にしているかを読む）。
        photoTop: undefined,
      };
      return {
        kind: 'next',
        next: buildReadPhotoPageRequest(nextCtx),
        audits: [putAudit],
        ...createSynced,
        note: '枠 ' + slot + ' に入れた（' + shape.before + ' → ' + shape.after + '）。★ 次は枠 ' + head.slot,
      };
    }

    return {
      kind: 'done',
      audits: ctx.photoMulti === true ? [putAudit, photoSummaryAudit(ctx, put, shape.after)] : [putAudit],
      ...createSynced,
      note: '読み直して枠 ' + slot + ' に入っていることを確かめた（前 ' + shape.before + ' → 後 ' + shape.after + '）',
    };
  }

  if (stage === 'upload') {
    // ★★ 枠に既に大画像があるかを見る。★ 上書きは呼び出し側が明示したときだけ…ではなく、
    //   第107便では【空き枠だけ】に送る（★ 初回の実弾は空き枠→目で見る→削除、の作法）。
    // ★★★★★★ 【第246便・案A】枠1が空きの子には送らない。
    //   ★ 枠1は**トップ画像**。★ 間違えると店舗様の顔になる画像が変わる（★ 元に戻せない）。
    //   ★★★★★★ 【第251便・実測】**駅ちかは指名した枠を守る。★ 詰めない。**
    //     ★ 枠1だけ埋まった方（10000000）に**枠8**を指名して、**枠8**に入った（10000001）。
    //       ★ 最小の空きは枠2。★ 詰める相手なら枠2に入っていた。★ 画面でも画像:2〜7 は NOW PRINTING のまま。
    //     ★ 第107便の記録からの**推定**だったものが、枠の一覧つきの実測になった（設計メモ 追記 N）。
    //   ★★★ **それでもこの止めは残す**（2026-09-10・カッキーさんの決め）。
    //     ★ 費用がほぼゼロだから … 掲載中の子は枠1が埋まっている。★ 新規の子は `photoTop` の道がある（下）。
    //     ★★ 相手の作法が変わったときの最後の砦。★ 外すのは「枠1が空きの方へ送れなくて困る」場面が出てからでよい。
    //   ★★ エステ魂は**詰める**（第244便・実測）。★ 媒体で作法が違う。★ ここの前提を他媒体へ持ち出さない。
    // ★★★★★★ 【第248便】枠1へ入れてよいと**明示された**とき（`photoTop`）だけ、上の止めを置き換える。
    //   ★ 通すのは **8枠すべてが空き**のときだけ ＝ **壊せる写真が1枚も無い**方（登録直後の方）。
    //     ★ そのとき万一相手が詰めても、空きの最小は枠1 ＝ **指名どおり**。★ 詰める相手でも結果は変わらない。
    //   ★★ 「枠1だけ空き」では通さない … その方は**写真を持っている既存の方**かもしれない（設計メモ 追記 K-5）。
    //   ★★★ 照合（verify）はそのまま効く。★ 期待は `00000000` → `10000000`。
    if (ctx.photoTop === true) {
      if (slot !== 1) {
        // ★ 入口でも弾いているが、ここでも弾く（★ 文脈だけ書き換えられても枠1の扱いが漏れないように）
        return photoStop(ctx, 'top_not_slot1', '枠1へ入れる指定ですが、指定された枠が1ではないため送りませんでした', 'photoTop なのに枠が ' + String(slot));
      }
      if (!page.slots.every((x) => !x.hasImage)) {
        return photoStop(
          ctx, 'slot1_not_blank',
          'この方は既に写真が入っている枠があるため、枠1（トップ画像）へは送りませんでした',
          '枠1へ入れてよいのは8枠すべて空きのときだけ（いま ' + describePhotoSlots(page.slots) + '）',
        );
      }
    } else {
      const slot1 = page.slots.find((x) => x.slot === 1);
      if (slot1 && !slot1.hasImage) {
        return photoStop(
          ctx, 'slot1_empty',
          'この方は枠1（トップ画像）が空きのため送りませんでした（★ 万一詰められるとトップ画像が変わるため）',
          '枠1が空き（トップ画像が変わる恐れ）',
        );
      }
    }
    // ── 送り先を決める ────────────────────────────────────────────────────
    // ★★★★★★ 【第253便】複数枚（`photoMulti`）のときは、**埋まっている枠を飛ばして次の1枚へ**。
    //   ★ 対応づけは【番号固定】なので、飛ばしても他の枚の行き先は**ずれない**（設計メモ §0 ①・§6）。
    //   ★★ 飛ばした枠は `photoSkippedSlots` に必ず残す。★ 黙って落とさない。
    // ★★★★★ **単発（`photoMulti` が無い）のときは今までどおり `slot_occupied` で止める。**
    //   ★ 「この枠へ入れて」と言った人に、黙って別の枠の話を続けない（設計メモ §4 ④）。
    const occupied = (n: number): boolean => {
      const t = page.slots.find((x) => x.slot === n);
      return !!t && t.hasImage;
    };
    let curSlot = slot;
    let curFile = file;
    let curMain = ctx.photoMainRect;
    let curThumb = ctx.photoThumbRect;
    const queue = [...(ctx.photoQueue ?? [])];
    const skipped = [...(ctx.photoSkippedSlots ?? [])];

    if (ctx.photoMulti === true) {
      while (occupied(curSlot)) {
        skipped.push(curSlot);
        const head = queue.shift();
        if (!head) {
          // ★★ 送れる枠が1つも残らなかった。★ これは**失敗ではない**（＝店舗様の写真が既に入っている）。
          return {
            kind: 'done',
            audits: [photoSummaryAudit({ ...ctx, photoSkippedSlots: skipped }, ctx.photoPut ?? [], describePhotoSlots(page.slots))],
            note: '送れる空き枠がありませんでした（★ 飛ばした枠 ' + skipped.join('・') + '）',
          };
        }
        curSlot = head.slot;
        curFile = head.file;
        curMain = head.mainRect;
        curThumb = head.thumbRect;
      }
    } else if (occupied(curSlot)) {
      return photoStop(ctx, 'slot_occupied', '指定した画像の枠（' + curSlot + '）には既に写真が入っているため送りませんでした', '枠 ' + curSlot + ' は使用中');
    }

    // ★ 飛ばした結果いま送る枠が変わっていることがある。★ 送る項目はここで作り直す
    const idsUp = { girlId, shopId: page.shopId, slot: curSlot, csrfToken: page.csrfToken };
    const upCtx: RelayFlowContext = {
      ...ctx,
      photoSlot: curSlot,
      photoFile: curFile,
      photoQueue: queue,
      photoSkippedSlots: skipped,
      ...(curMain ? { photoMainRect: curMain } : { photoMainRect: undefined }),
      ...(curThumb ? { photoThumbRect: curThumb } : { photoThumbRect: undefined }),
    };
    const multipart: RelayMultipart = {
      fields: buildUploadFields(idsUp),
      files: [ekichikaUploadFile(curFile)],
    };
    return {
      kind: 'next',
      next: {
        purpose: 'upload_photo',
        method: 'POST',
        url: EKICHIKA_PHOTO_UPLOAD_URL,
        headers: photoHeadersPost(upCtx, false),
        body: '',
        multipart,
        // ★★★ 第246便: **送る前の枠の形**をここで覚える。★ 最後の照合の相手になる
        context: { ...upCtx, photoStage: 'upload', photoSlotsBefore: page.slots },
      },
      audits: [{
        event: 'read_photo_page', outcome: 'ok',
        detail: {
          slot: curSlot, before: describePhotoSlots(page.slots), flowId: ctx.flowId,
          ...(skipped.length > 0 ? { skipped: skipped.join(',') } : {}),
        },
      }],
      note: '編集ページを読めた（枠 ' + curSlot + ' は空き）。★ 次は大画像のアップロード'
        + (skipped.length > 0 ? '（★ 枠 ' + skipped.join('・') + ' は埋まっていたので飛ばした）' : ''),
    };
  }

  const src = ctx.photoSrc ?? '';
  if (!src) return photoStop(ctx, 'no_src', '前の段の応答に画像の場所がありませんでした', 'photoSrc が無い');

  if (stage === 'crop_main') {
    // ★ 第2042便: 長い辺が 2000px を超える写真は縮めて送っている。切り抜きも縮めたあとの寸法で
    const sz = ekichikaPhotoSendSize(file.width, file.height);
    const rect = ctx.photoMainRect
      ? scaleCropRect(ctx.photoMainRect, { w: file.width, h: file.height }, { w: sz.w, h: sz.h })
      : centeredMainCrop(sz.w, sz.h);
    const fields = buildMainCropFields(ids, src, rect, { width: sz.w, height: sz.h });
    return {
      kind: 'next',
      next: {
        purpose: 'crop_photo',
        method: 'POST',
        url: EKICHIKA_PHOTO_CROP_URL,
        headers: photoHeadersPost(ctx, true),
        body: encodePayload(fields),
        context: { ...ctx, photoStage: 'crop_main' },
      },
      audits: [],
      note: '編集ページを読み直した。★ 次は大画像を 3:4 に切る（' + rect.w + '×' + rect.h + ' / 実寸 ' + file.width + '×' + file.height + '）',
    };
  }

  // crop_thumb
  const rect = ctx.photoThumbRect ?? { ...THUMB_DEFAULT_RECT };
  const fields = buildThumbCropFields(ids, src, rect);
  return {
    kind: 'next',
    next: {
      purpose: 'crop_photo',
      method: 'POST',
      url: EKICHIKA_PHOTO_CROP_URL,
      headers: photoHeadersPost(ctx, true),
      body: encodePayload(fields),
      context: { ...ctx, photoStage: 'crop_thumb' },
    },
    audits: [],
    note: '編集ページを読み直した。★ 次はサムネイルを正方形に切る（' + rect.w + '×' + rect.h + ' @ 300×400）',
  };
}

// ───────── ★★★ 第421便: コネックエフの写真に駅ちかを合わせる（girl_edit のあと）─────────
//   枠ごとに: 埋まっていれば 消す（delete_photo）→ 読み直して「その枠だけ空いた」を照合 → put なら入れる（upload → crop → 照合）
//   ★ 1手ごとに読み直す。★ 照合が外れたら残りは送らない（傷を広げない）

function photoSyncWho(ctx: RelayFlowContext): string {
  return String(ctx.editName ?? '').trim() || 'castId ' + String(ctx.photoGirlId ?? '');
}

function photoSyncFromPage(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
  page: PhotoPage,
): FlowOutcome {
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined) || ctx.cookie;
  const c: RelayFlowContext = { ...ctx, cookie };
  if (ctx.photoStage !== 'sync_deleted') return photoSyncLoop(c, page, [], []);

  const cur = ctx.photoSyncCur;
  const before = ctx.photoSlotsBefore;
  if (!cur || !before || before.length === 0) {
    return photoStop(ctx, 'context_missing', '写真を消したあとの照合に要る情報がありませんでした', 'photoSyncCur / photoSlotsBefore が無い');
  }
  const shape = { before: describePhotoSlots(before), after: describePhotoSlots(page.slots) };
  const bad = verifyPhotoDeleted(before, page.slots, cur.slot);
  if (bad) {
    const summary = bad.reason === 'other_changed'
      ? '駅ちかの枠' + cur.slot + 'の写真を消したところ、ほかの枠（' + bad.changed.join('・') + '）も変わっていました（★ 画面をご確認ください）'
      : bad.reason === 'broken'
        ? photoSyncWho(ctx) + 'さんの駅ちかの画像' + cur.slot + 'が読めない画像になりました（★ 駅ちかの画面で画像を一度入れてから削除してください）'
        : photoSyncWho(ctx) + 'さんの駅ちかの枠' + cur.slot + 'の写真を消せませんでした（★ 残りの写真は送っていません）';
    return stop(
      [{ event: 'push_photo', outcome: 'failed', summary, detail: { girlId: ctx.photoGirlId ?? null, slot: cur.slot, stage: 'delete', reason: bad.reason, changed: bad.changed.join(',') || null, ...shape, flowId: ctx.flowId } }],
      '消したあとの照合で外れた（' + bad.reason + '・前 ' + shape.before + ' → 後 ' + shape.after + '）',
    );
  }
  const delAudit: FlowAudit = {
    event: 'push_photo', outcome: 'ok',
    summary: '駅ちかの枠 ' + cur.slot + ' の写真を消しました（' + (cur.action === 'put' ? '入れ替えのため' : 'コネックエフで減ったため') + '・読み直して確かめました）',
    detail: { girlId: ctx.photoGirlId ?? null, slot: cur.slot, stage: 'delete', ...shape, flowId: ctx.flowId },
  };
  if (cur.action === 'remove') {
    const synced: PhotoSynced[] = typeof ctx.editTherapistId === 'number' ? [{ therapistId: ctx.editTherapistId, imageSlot: cur.slot, sourceUrl: null }] : [];
    return photoSyncLoop(
      { ...c, photoRemoved: [...(ctx.photoRemoved ?? []), cur.slot], photoSyncCur: undefined, photoSlotsBefore: undefined, photoStage: 'sync' },
      page, [delAudit], synced,
    );
  }
  return photoSyncUpload(c, cur, page, [delAudit], []);
}

/** ★ 残りの枠を、手元のページ（読み直したばかり）で順に見る。★ 通信が要る手に当たったらそこで返す */
function photoSyncLoop(c: RelayFlowContext, page: PhotoPage, audits: FlowAudit[], synced: PhotoSynced[]): FlowOutcome {
  const girlId = String(c.photoGirlId ?? '');
  const ops = [...(c.photoSyncOps ?? [])];
  const withSynced = synced.length > 0 ? { photoSynced: synced } : {};
  while (ops.length > 0) {
    const op = ops.shift() as PhotoSyncOp;
    const t = isPhotoSlot(op.slot) ? page.slots.find((x) => x.slot === op.slot) : undefined;
    if (!t) {
      audits.push({ event: 'push_photo', outcome: 'stopped', summary: '駅ちかの画像の枠 ' + String(op.slot) + ' が見つからないため、その枠は送りませんでした', detail: { girlId, slot: Number(op.slot) || null, reason: 'slot_missing', flowId: c.flowId } });
      continue;
    }
    const cc: RelayFlowContext = { ...c, photoSyncOps: ops, photoSyncCur: op };
    // ★★★ 第422便: 写真のある枠へ入れるときは【消さずに上書き】（★ 駅ちかの画像1には削除が無く、delete.json が 500 だった）。
    //   ★ 照合は verifyPhotoReplaced（その枠が変わり、ほかは変わっていない）
    // ★★★ 第426便: 記録の無い枠に駅ちかの写真が入っていたら【触らない】（★ 駅ちかにしか無い写真を守る）
    //   ★ 毎回の更新で出るので「うまくいかなかった」には数えない（★ 最後のまとめに「残した枠」として書く）
    // ★★★ 第2098便（2026-12-04・カッキーさん）: コネックエフに写真がある枠（put）は、記録が無くても【上書きする】
    //   （オイルクエスト様のひめのさん: コネックエフで1・2枚目を変えても、連携前から駅ちかにあった写真が残り続けた）。
    //   ★ 残すのは「コネックエフに写真が無い枠」だけ（remove は記録のある枠にしか作られないので、ここに来るのは記録の無い put 以外）
    if (t.hasImage && op.recorded !== true && op.action !== 'put') {
      c = { ...c, photoSyncOps: ops, photoKept: [...(c.photoKept ?? []), op.slot] };
      continue;
    }
    if (t.hasImage && op.action === 'put') {
      return photoSyncUpload(cc, op, page, audits, synced);
    }
    if (t.hasImage && op.action === 'remove' && slotLooksBroken(t.image)) {
      audits.push({ event: 'push_photo', outcome: 'stopped', summary: '駅ちかの画像' + op.slot + 'は読めない画像のため消していません（★ 駅ちかの画面で画像を一度入れてから削除してください）', detail: { girlId, slot: op.slot, reason: 'broken', flowId: c.flowId } });
      continue;
    }
    if (t.hasImage && op.slot === 1) {
      // ★ 画像1（トップ画像）は駅ちかで消せない。★ 記録だけ外して、写真は駅ちかに残す
      audits.push({ event: 'push_photo', outcome: 'stopped', summary: '駅ちかの画像1（トップ画像）は消せないため、そのまま残しました', detail: { girlId, slot: 1, reason: 'top_no_delete', flowId: c.flowId } });
      if (typeof c.editTherapistId === 'number') synced.push({ therapistId: c.editTherapistId, imageSlot: 1, sourceUrl: null });
      continue;
    }
    if (t.hasImage) {
      let fields: Array<[string, string]>;
      try {
        fields = buildDeleteFields({ girlId, shopId: page.shopId, slot: op.slot, csrfToken: page.csrfToken });
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        return { kind: 'stop', audits: [...audits, { event: 'push_photo', outcome: 'stopped', summary: '写真を消す操作を組み立てられなかったため止めました', detail: { girlId, slot: op.slot, reason: 'blocked', note: why.slice(0, 100), flowId: c.flowId } }], note: '削除を組めない: ' + why, ...withSynced };
      }
      const nctx: RelayFlowContext = { ...cc, photoStage: 'sync_deleted', photoSlotsBefore: page.slots, photoSlot: op.slot };
      return {
        kind: 'next',
        audits,
        note: '枠 ' + op.slot + ' の写真を消します（' + (op.action === 'put' ? '入れ替えのため' : 'コネックエフで減ったため') + '）',
        ...withSynced,
        // ★★ 第423便: ブラウザと同じ FormData（multipart・ファイル無し）で送る。★ urlencoded では枠が壊れた（img2_.jpg）
        next: { purpose: 'delete_photo', method: 'POST', url: EKICHIKA_PHOTO_DELETE_URL, headers: photoHeadersPost(nctx, false), body: '', multipart: { fields: Object.fromEntries(fields), files: [] }, context: nctx },
      };
    }
    if (op.action === 'remove') {
      // ★ もう空いていた。★ 記録だけ消す
      if (typeof c.editTherapistId === 'number') synced.push({ therapistId: c.editTherapistId, imageSlot: op.slot, sourceUrl: null });
      continue;
    }
    return photoSyncUpload(cc, op, page, audits, synced);
  }

  const put = c.photoPut ?? [];
  const removed = c.photoRemoved ?? [];
  const kept = c.photoKept ?? [];
  const parts = [
    put.length > 0 ? '入れた枠 ' + put.join('・') : '',
    removed.length > 0 ? '消した枠 ' + removed.join('・') : '',
    kept.length > 0 ? '駅ちかの写真を残した枠 ' + kept.join('・') : '',
  ].filter(Boolean);
  const after = describePhotoSlots(page.slots);
  return {
    kind: 'done',
    audits: [...audits, {
      event: 'push_photo', outcome: 'ok',
      // ★ 第1294便: 1枚も入れず・消さずに終わった回を「合わせました」と言わない（★ 送った記録の無い枠は触らない＝駅ちかの写真はそのまま）
      summary: put.length === 0 && removed.length === 0
        ? photoSyncWho(c) + 'さんの駅ちかの写真は変えていません' + (kept.length > 0 ? '（駅ちかの写真を残した枠 ' + kept.join('・') + '）' : '')
        : photoSyncWho(c) + 'さんの駅ちかの写真を合わせました（' + parts.join('／') + '）',
      detail: { girlId, put: put.join(',') || null, removed: removed.join(',') || null, kept: kept.join(',') || null, after, stage: 'sync', flowId: c.flowId },
    }],
    note: '写真を合わせ終えた（' + (parts.join('／') || '変化なし') + '・後 ' + after + '）',
    ...(synced.length > 0 ? { photoSynced: synced } : {}),
  };
}

/** ★ 空いている枠へ1枚入れる（★ 枠1の止め〈slot1_empty〉は通らない＝コネックエフが正。★ 照合はいつもどおり） */
function photoSyncUpload(c: RelayFlowContext, op: PhotoSyncOp, page: PhotoPage, audits: FlowAudit[], synced: PhotoSynced[]): FlowOutcome {
  const girlId = String(c.photoGirlId ?? '');
  const file = op.file;
  if (!file) {
    audits.push({ event: 'push_photo', outcome: 'stopped', summary: '枠 ' + op.slot + ' に入れる写真が用意できていないため送りませんでした', detail: { girlId, slot: op.slot, reason: 'no_file', flowId: c.flowId } });
    return photoSyncLoop({ ...c, photoSyncCur: undefined, photoStage: 'sync', photoSlotsBefore: undefined }, page, audits, synced);
  }
  let fields: Record<string, string>;
  try {
    fields = buildUploadFields({ girlId, shopId: page.shopId, slot: op.slot, csrfToken: page.csrfToken });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return { kind: 'stop', audits: [...audits, { event: 'push_photo', outcome: 'stopped', summary: '写真を送る操作を組み立てられなかったため止めました', detail: { girlId, slot: op.slot, reason: 'blocked', note: why.slice(0, 100), flowId: c.flowId } }], note: 'アップロードを組めない: ' + why, ...(synced.length > 0 ? { photoSynced: synced } : {}) };
  }
  const upCtx: RelayFlowContext = {
    ...c, photoSyncCur: op, photoSlot: op.slot, photoFile: file, photoSrc: undefined,
    photoMainRect: undefined, photoThumbRect: undefined, photoStage: 'upload', photoSlotsBefore: page.slots,
  };
  const multipart: RelayMultipart = {
    fields,
    files: [ekichikaUploadFile(file)],
  };
  return {
    kind: 'next',
    audits,
    note: '枠 ' + op.slot + ' へ写真を入れます（前 ' + describePhotoSlots(page.slots) + '）',
    ...(synced.length > 0 ? { photoSynced: synced } : {}),
    next: { purpose: 'upload_photo', method: 'POST', url: EKICHIKA_PHOTO_UPLOAD_URL, headers: photoHeadersPost(upCtx, false), body: '', multipart, context: upCtx },
  };
}

/** ★ 削除の応答。★ 成否は名乗らない（読み直して照合する） */
function afterDeletePhoto(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const lost = diaryLoginLost(input, ctx, '写真の削除の応答');
  if (lost) return lost;
  // ★ 第422便: 4xx は止める。★ 5xx は消えていることがあるので、読み直して照合に任せる
  if (input.status >= 400 && input.status < 500) {
    return photoStop(ctx, 'delete_http_' + input.status, '駅ちかで写真を消す操作に想定外の応答がありました（' + input.status + '）', '削除の応答が ' + input.status, responseClue(input));
  }
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined) || ctx.cookie;
  return {
    kind: 'next',
    next: buildReadPhotoPageRequest({ ...ctx, cookie, photoStage: 'sync_deleted' }),
    audits: [],
    note: '削除を送った（応答 ' + input.status + '）。★ 成否は編集ページを読み直して確かめる',
  };
}

/** ①の応答。★ src と to_thumb を見て、②へ行くか③へ飛ぶかを決める。 */
function afterUploadPhoto(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const lost = diaryLoginLost(input, ctx, 'アップロードの応答');
  if (lost) return lost;
  const j = parsePhotoJson(input.body);
  if (j.problems.length > 0 || input.status !== 200) {
    return photoStop(
      ctx, 'upload_bad_response',
      '駅ちかへの写真のアップロードで想定外の応答がありました（' + input.status + '／' + (j.problems[0] ?? '形は読めたが番号が200ではない') + '）',
      'upload の応答が読めない: ' + (j.problems[0] ?? input.status),
      responseClue(input),
    );
  }
  if (!j.src) {
    return photoStop(ctx, 'upload_rejected', '駅ちかが写真を受け付けませんでした: ' + j.message.slice(0, 120), 'upload が断られた: ' + j.message);
  }
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined) || ctx.cookie;
  const nextStage: 'crop_main' | 'crop_thumb' = j.toThumb ? 'crop_thumb' : 'crop_main';
  const next = buildReadPhotoPageRequest({ ...ctx, cookie, photoSrc: j.src, photoStage: nextStage });
  return {
    kind: 'next',
    next,
    audits: [{ event: 'push_photo', outcome: 'ok', summary: '駅ちかへ写真を1枚アップロードしました（切り抜きはこれから）', detail: { stage: 'upload', toThumb: j.toThumb, slot: ctx.photoSlot ?? null, flowId: ctx.flowId } }],
    note: '大画像を上げた（to_thumb=' + (j.toThumb ? 1 : 0) + '）。★ 次は ' + (j.toThumb ? 'サムネイル' : '3:4 の切り抜き') + 'のために編集ページを読み直す',
  };
}

/** ②③の応答。★ ②なら③へ、③なら終わり。 */
function afterCropPhoto(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const lost = diaryLoginLost(input, ctx, '切り抜きの応答');
  if (lost) return lost;
  const j = parsePhotoJson(input.body);
  const stage = ctx.photoStage;
  if (j.problems.length > 0 || input.status !== 200) {
    return photoStop(
      ctx, 'crop_bad_response',
      '駅ちかでの切り抜きで想定外の応答がありました（' + input.status + '／' + (j.problems[0] ?? '形は読めたが番号が200ではない') + '）',
      'crop の応答が読めない: ' + (j.problems[0] ?? input.status),
      responseClue(input),
    );
  }
  if (!j.src) {
    return photoStop(ctx, 'crop_rejected', '駅ちかが切り抜きを受け付けませんでした: ' + j.message.slice(0, 120), 'crop が断られた: ' + j.message);
  }
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined) || ctx.cookie;

  if (stage === 'crop_main') {
    const next = buildReadPhotoPageRequest({ ...ctx, cookie, photoSrc: j.src, photoStage: 'crop_thumb' });
    return {
      kind: 'next',
      next,
      audits: [{ event: 'push_photo', outcome: 'ok', summary: '大画像を 3:4 に切り抜きました（サムネイルはこれから）', detail: { stage: 'crop_main', slot: ctx.photoSlot ?? null, flowId: ctx.flowId } }],
      note: '3:4 に切れた。★ 次はサムネイルのために編集ページを読み直す',
    };
  }
  if (stage === 'crop_thumb') {
    // ★★★★★★ 【第246便】ここで done にしない。★ もう一度読み直して照合する。
    //   ★ 第107便のままだと、この段の「枠 N に登録しました」は **送った枠番号の書き写し**だった。
    //     ★★ 応答が 200 だから ok、という判定（★ 第46便 §35 が禁じている形）。
    //   → ★ 成否を名乗るのは、読み直して確かめたあと（§verify）だけ。
    const next = buildReadPhotoPageRequest({ ...ctx, cookie, photoSrc: j.src, photoStage: 'verify' });
    return {
      kind: 'next',
      next,
      audits: [{ event: 'read_photo_page', outcome: 'ok', detail: { stage: 'crop_thumb', slot: ctx.photoSlot ?? null, flowId: ctx.flowId } }],
      note: 'サムネイルまで切れた。★ 次は【読み直して照合】（★ ここまでは成否を名乗らない）',
    };
  }
  return photoStop(ctx, 'stage_unknown', '写真の送信の段が分からなくなったため止めました', 'photoStage が想定外: ' + String(stage));
}


// ───────── ★★★ 駅ちかの女の子プロフィール更新（第415便・2026-09-17）─────────
//   login → girl_edit_form → [apply] girl_edit → girl_edit_form（verify）
//   ★ 成否は応答ではなく、編集ページを読み直して決める（第46便 §35）

function afterGirlEditForm(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;
  const castId = String(ctx.editCastId ?? '');
  const who = String(ctx.editName ?? '').trim() || 'castId ' + castId;
  const location = String(input.headers['location'] ?? '');
  if (location.includes('/admin/login')) {
    return stop([{ event: 'login', outcome: 'failed', summary: '駅ちかのセッションが切れました（プロフィールは送っていません）', detail: { httpStatus: input.status, reason: 'back_to_login', flowId } }], '編集ページがログイン画面へ戻された');
  }
  if (input.status !== 200) {
    return stop([{ event: 'edit_girl', outcome: 'failed', summary: who + 'さんの駅ちかの編集ページを開けませんでした', detail: { castId, httpStatus: input.status, reason: 'http_error', flowId } }], '編集ページの応答が ' + input.status + ' だった');
  }
  const form = parseEkichikaGirlEditForm(input.body, castId);
  if (form.fields.length === 0 || form.warnings.length > 0) {
    return stop([{ event: 'edit_girl', outcome: 'failed', summary: who + 'さんの駅ちかの編集ページを読み取れませんでした（画面の作りが変わった可能性があります）', detail: { castId, reason: 'parse_failed', note: form.warnings[0] ?? null, flowId } }], '編集ページを読めなかった: ' + (form.warnings[0] ?? '欄が1つも無い'));
  }
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);

  // ── 送ったあとの読み直し ──
  if (ctx.editStage === 'verify') {
    const plan = ctx.editPlan;
    if (!plan) return stop([{ event: 'edit_girl', outcome: 'failed', summary: '照合に使う内容が無くなっていました', detail: { castId, reason: 'no_plan', flowId } }], '照合用の計画が文脈に無い');
    const v = verifyEkichikaGirlEdit(form, plan);
    if (v.ng.length === 0) {
      return {
        kind: 'done',
        audits: [{ event: 'edit_girl', outcome: 'ok', summary: who + 'さんの駅ちかのプロフィールを更新しました（' + plan.changes.map((c) => c.label).join('・').slice(0, 80) + '）', detail: { castId, changed: v.ok, flowId } }],
        note: '読み直して ' + v.ok + ' 欄とも変わっていた',
      };
    }
    return stop([{ event: 'edit_girl', outcome: 'failed', summary: who + 'さんの駅ちかのプロフィールで、変わっていない欄がありました（' + v.ng.join('・').slice(0, 80) + '）', detail: {
      castId, ok: v.ok, ng: v.ng.length, hint: (v.hints[0] ?? '').slice(0, 110), flowId,
      // ★ 第1548便: 駅ちかが送った直後に返したもの（保存を断った理由の手がかり）と、送った欄の名前
      postStatus: ctx.editPostStatus ?? null, postLocation: ctx.editPostLocation ?? null,
      postMessage: (ctx.editPostMessage ?? null) ? String(ctx.editPostMessage).slice(0, 300) : null,
      sentFields: plan.changes.map((c) => c.label).join('・').slice(0, 200),
    } }], '読み直したら変わっていない欄があった: ' + v.hints.join(' ／ ') + (ctx.editPostMessage ? '（駅ちかのことば: ' + ctx.editPostMessage + '）' : ''));
  }

  // ── 1回目：何が変わるかを組み立てる ──
  const values = ctx.editValues;
  if (!values) return stop([{ event: 'edit_girl', outcome: 'stopped', summary: '送る内容が無いため、何もしませんでした', detail: { castId, reason: 'no_values', flowId } }], '送る内容が文脈に無い');
  const plan = planEkichikaGirlEdit(form, values);
  const list = plan.changes.map((c) => c.label + '：' + (c.before || '（空）').slice(0, 20) + ' → ' + c.after.slice(0, 20)).join(' ／ ');
  const skippedNote = plan.skipped.length > 0 ? '。送らない欄: ' + plan.skipped.join('・') : '';

  if (plan.changes.length === 0) {
    return {
      kind: 'done',
      audits: [{ event: 'edit_girl', outcome: 'ok', summary: who + 'さんの駅ちかのプロフィールは、変わるところがありませんでした（そのままです）' + skippedNote.slice(0, 100), detail: { castId, changes: 0, skipped: plan.skipped.length, flowId } }],
      note: '変わる欄が無い' + skippedNote,
    };
  }
  if (ctx.editApply !== true) {
    return {
      kind: 'done',
      audits: [{ event: 'edit_girl', outcome: 'stopped', summary: '【試し打ち】' + who + 'さん：' + plan.changes.length + '欄が変わります（' + plan.changes.map((c) => c.label).join('・').slice(0, 80) + '）', detail: { castId, changes: plan.changes.length, skipped: plan.skipped.length, dryRun: true, labels: plan.changes.map((c) => c.label).join('・').slice(0, 110), skippedLabels: plan.skipped.join('・').slice(0, 110), flowId } }],
      note: '試し打ち（送っていない）: ' + list + skippedNote,
    };
  }
  let req;
  try {
    req = buildEkichikaGirlEditRequest(cookie, castId, form, plan);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return stop([{ event: 'edit_girl', outcome: 'stopped', summary: who + 'さんのプロフィール更新を止めました（' + why.slice(0, 60) + '）', detail: { castId, reason: 'blocked', note: why.slice(0, 100), flowId } }], '組み立てが止めた: ' + why);
  }
  return {
    kind: 'next',
    audits: [],
    note: who + 'さんの駅ちかのプロフィールを送ります: ' + list + skippedNote,
    next: {
      purpose: 'girl_edit',
      method: req.method, url: req.url, headers: req.headers, body: req.body ?? '',
      // ★ 照合に要るのは changes と pairs（★ 本文は持ち回さない）
      context: { ...ctx, cookie, editStage: 'verify', editPlan: { pairs: plan.pairs, changes: plan.changes, skipped: plan.skipped, csrfToken: null, action: plan.action } },
    },
  };
}

/**
 * ★ 第1548便: 送った直後の画面から、エラーらしい文を拾う（readEkichikaMessage が拾えなかったときの予備）。
 *   ★ 「入力」「エラー」「正しく」「必須」「文字」「できません」を含む短い文を最大3つ。本文全体は残さない。
 */
function postErrorText(html: string): string | null {
  const text = String(html ?? '').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, '\n').replace(/&nbsp;/g, ' ');
  const lines = text.split(/\n+/).map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => x.length >= 4 && x.length <= 120);
  const hits = lines.filter((x) => /エラー|正しく|必須|入力して|文字以内|できません|不正|禁止/.test(x));
  const uniq = Array.from(new Set(hits)).slice(0, 3);
  return uniq.length > 0 ? uniq.join(' ／ ').slice(0, 300) : null;
}

function afterGirlEdit(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;
  const castId = String(ctx.editCastId ?? '');
  const location = String(input.headers['location'] ?? '');
  if (location.includes('/admin/login')) {
    return stop([{ event: 'login', outcome: 'failed', summary: '駅ちかのセッションが切れました（更新できたか分かりません）', detail: { castId, httpStatus: input.status, reason: 'back_to_login', flowId } }], '更新の応答がログイン画面へ戻された');
  }
  if (input.status >= 400) {
    return stop([{ event: 'edit_girl', outcome: 'failed', summary: '駅ちかのプロフィール更新で想定外の応答がありました', detail: { castId, httpStatus: input.status, reason: 'http_error', flowId } }], '更新の応答が ' + input.status + ' だった');
  }
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);
  const message = readEkichikaMessage(input.body);
  const req = buildEkichikaGirlEditFormRequest(cookie, castId);
  return {
    kind: 'next',
    audits: [],
    note: 'プロフィールを送った。★ 成否は編集ページを読み直して確かめる' + (message ? '（画面のことば: ' + message + '）' : ''),
    next: {
      purpose: 'girl_edit_form', method: req.method, url: req.url, headers: req.headers, body: '',
      // ★ 第1548便: 送った直後の応答を持ち回して、失敗の記録に残す
      context: { ...ctx, cookie, editStage: 'verify', editPostStatus: input.status, editPostLocation: location.slice(0, 120), editPostMessage: message ?? postErrorText(input.body) },
    },
  };
}


// ───────────── ★★★ 駅ちかの上位表示（第1305便・2026-10-08）─────────────
//   ① GET  /admin                      … 残り回数・1日の回数・最終更新日・店舗番号（#hide_shop_id）
//   ② POST /admin/bulktop/create.json  … 'id=undefined&key=undefined&shop_id=<店舗番号>'（駅ちかの画面と一字一句同じ・ekichikaBump.ts）
//   ★ jQuery の $.ajax と同じ形（x-www-form-urlencoded・X-Requested-With）。
//   ★ 押すかどうかは、①で読んだ最終更新日で決め直す（店舗様が駅ちかで手で押した直後なら押さない）。

function bumpPostHeaders(ctx: RelayFlowContext): Record<string, string> {
  return {
    'user-agent': RELAY_USER_AGENT,
    accept: 'application/json, text/javascript, */*; q=0.01',
    'accept-language': 'ja,en-US;q=0.9,en;q=0.8',
    'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
    origin: EKICHIKA_ORIGIN,
    referer: EKICHIKA_ADMIN_TOP_URL,
    'x-requested-with': 'XMLHttpRequest',
    cookie: ctx.cookie,
  };
}

function afterReadBump(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;
  if (input.status >= 300 && input.status < 400) {
    const location = String(input.headers['location'] ?? '');
    if (location.includes('/admin/login')) {
      return stop(
        [{
          event: 'login', outcome: 'failed',
          summary: '駅ちかにログインできませんでした（ログイン画面へ戻されました）。店舗ID・ログインID・パスワードをご確認ください',
          detail: { httpStatus: input.status, reason: 'back_to_login', flowId },
        }],
        '管理画面トップがログイン画面へ戻された＝ログインできていない',
      );
    }
    return stop([{ event: 'read_bump', outcome: 'failed', detail: { httpStatus: input.status, reason: 'redirect', flowId } }], '管理画面トップが想定外の場所へ転送された');
  }
  if (input.status !== 200) {
    return stop([{ event: 'read_bump', outcome: 'failed', detail: { httpStatus: input.status, reason: 'http_error', flowId } }], '管理画面トップの応答が ' + input.status + ' だった');
  }
  const top = parseEkichikaBumpTop(input.body);
  if (!bumpTopUsable(top)) {
    if (looksLikeEkichikaLoginPage(input.body)) {
      return stop(
        [{
          event: 'login', outcome: 'failed',
          summary: '駅ちかにログインできませんでした（ログイン画面が返りました）。店舗ID・ログインID・パスワードをご確認ください',
          detail: { httpStatus: input.status, reason: 'login_page', flowId },
        }],
        '管理画面トップの代わりにログイン画面が返った',
      );
    }
    return stop(
      [{ event: 'read_bump', outcome: 'failed', detail: { reason: 'unparseable', problems: top.problems.slice(0, 4).join(' / '), flowId } }],
      '管理画面トップの上位表示の欄を読めなかった: ' + top.problems.join(' / '),
    );
  }

  const cookie = withResponseCookie(ctx, input).cookie;
  const now = new Date();
  const readAt = now.toISOString();
  const state = { remaining: top.remaining, quota: top.quota, lastAt: top.lastAt, readAt, pressed: false };
  const audits: FlowAudit[] = [
    { event: 'login', outcome: 'ok', detail: { flowId } },
    // ★ 読んだだけの行は店舗様の画面からたたむ（自動は20分ごとなので、出すと記録が埋まる）
    { event: 'read_bump', outcome: 'ok', detail: { remaining: top.remaining, quota: top.quota, flowId, ...AUDIT_SHOP_HIDDEN } },
  ];

  const decision = ctx.bumpForce === true
    ? ((top.remaining ?? 0) > 0 ? { bump: true, reason: 'ok' as const } : { bump: false, reason: 'no_quota' as const })
    : shouldBumpNow({
      now,
      setting: ctx.bumpSetting ?? { enabled: false, startMin: 0, endMin: 0, intervalMin: 0 },
      state: { lastAt: top.lastAt, remaining: top.remaining, readAt, autoAt: null },
      atRead: true,
    });

  if (!decision.bump) {
    // ★ 手で押したのに押せなかったときは、理由を店舗様の画面に出す。★ 自動は黙る（次の区切りでまた見る）
    const extra: FlowAudit[] = ctx.bumpForce === true
      ? [{ event: 'push_bump', outcome: 'stopped', detail: { reason: decision.reason, remaining: top.remaining, quota: top.quota, manual: true, flowId } }]
      : [];
    return { kind: 'done', audits: [...audits, ...extra], note: '上位表示は押さなかった（' + decision.reason + '）', ekichikaBump: state };
  }

  return {
    kind: 'next',
    next: {
      purpose: 'bump_set',
      method: 'POST',
      url: EKICHIKA_BUMP_URL,
      headers: bumpPostHeaders({ ...ctx, cookie }),
      body: buildEkichikaBumpBody(String(top.shopId)),
      context: { ...ctx, cookie, bumpBefore: { remaining: top.remaining, quota: top.quota, lastAt: top.lastAt } },
    },
    audits,
    note: '管理画面トップを読めた（残り ' + top.remaining + '/' + (top.quota ?? '?') + '）→ 上位表示を押す',
  };
}

function afterBumpSet(
  input: { status: number; headers: Record<string, string | string[]>; body: string },
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;
  const before = ctx.bumpBefore ?? { remaining: null, quota: null, lastAt: null };
  const now = new Date().toISOString();
  if (input.status >= 300 && input.status < 400 && String(input.headers['location'] ?? '').includes('/admin/login')) {
    return stop(
      [{ event: 'push_bump', outcome: 'failed', detail: { httpStatus: input.status, reason: 'back_to_login', manual: ctx.bumpForce === true, flowId } }],
      '上位表示を押したらログイン画面へ戻された',
    );
  }
  const r = parseEkichikaBumpResult(input.status, input.body);
  if (r.ok) {
    return {
      kind: 'done',
      audits: [{ event: 'push_bump', outcome: 'ok', detail: { remaining: r.remaining, quota: before.quota, manual: ctx.bumpForce === true, flowId } }],
      note: '上位表示を押せた（残り ' + r.remaining + '）',
      ekichikaBump: { remaining: r.remaining, quota: before.quota, lastAt: r.lastAt ?? now, readAt: now, pressed: true },
    };
  }
  return {
    kind: 'done',
    audits: [{
      event: 'push_bump', outcome: 'failed',
      detail: { httpStatus: input.status, reason: 'not_accepted', message: r.message, manual: ctx.bumpForce === true, flowId },
    }],
    note: '上位表示が通らなかった: ' + (r.message ?? ''),
    // ★ 押せなかった。読んだときの値だけ残す（回数は減っていないはず）
    ekichikaBump: { remaining: before.remaining, quota: before.quota, lastAt: before.lastAt, readAt: now, pressed: false },
  };
}


/**
 * ★ 第2042便: 駅ちかへ送る写真1枚（multipart のファイル）。長い辺が 2000px を超えるときは、取りに来た口で縮めて JPEG で渡す。
 *   ★ 駅ちかは「幅2000px・高さ2000px・10MB以内」でないと受け付けない（ekichikaPhoto.ts の ekichikaPhotoSendSize）。
 */
function ekichikaUploadFile(file: { bucket: string; path: string; filename: string; contentType: string; width: number; height: number }) {
  const sz = ekichikaPhotoSendSize(file.width, file.height);
  // ★★ 第2100便: jpg / png 以外（WebP）は、取り出し口で JPEG に直してから渡す（★ 駅ちかは jpg / png しか受け付けない）
  const plain = file.contentType === 'image/jpeg' || file.contentType === 'image/png';
  if (!sz.shrunk && !plain) {
    return { field: 'upfile', url: relayFileUrl(file.bucket, file.path, 'jpeg'), filename: file.filename.replace(/\.(png|jpe?g|webp)$/i, '') + '.jpg', contentType: 'image/jpeg' };
  }
  if (!sz.shrunk) return { field: 'upfile', url: relayFileUrl(file.bucket, file.path), filename: file.filename, contentType: file.contentType };
  return {
    field: 'upfile',
    url: relayFileUrl(file.bucket, file.path, { shrink: { w: sz.w, h: sz.h } }),
    filename: file.filename.replace(/\.(png|jpe?g|webp)$/i, '') + '.jpg',
    contentType: 'image/jpeg',
  };
}
