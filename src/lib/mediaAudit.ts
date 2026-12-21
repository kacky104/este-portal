// 他媒体連携の監査ログ・純粋関数（第39便）。
//
// ★★★ このファイルは通信もDBも触らない。文言の組み立てと、秘密を落とす検査だけ。
//   DBへ書くのは src/app/lib/media/mediaAudit.ts。
//   ★ 分けている理由: ここはテストできる。第38便 §8-2 の
//     「パーサは【テストが通ったこと】を根拠にしてはいけない」の裏返しで、
//     **テストできる形にしておかないと、そもそも根拠が1つも無くなる。**
//
// ★★ 監査ログの値は「後から直せないこと」と「秘密が入っていないこと」の2つで決まる。
//   前者はDB側のトリガー（追記専用）。後者がここ。

/** 何が起きたか。★ 増やすときは migration のコメントと揃える。 */
export const MEDIA_AUDIT_EVENTS = [
  'consent_agreed',      // 同意文言に同意した（★ 認証情報を預かる前に必ずこれが来る）
  'credential_saved',    // 認証情報を登録・更新した
  'credential_disabled', // ★ ログインを一時停止した（鍵の旗を倒した・第89便）
  'credential_enabled',  // ★ ログインを再開した
  'credential_deleted',  // 登録そのものを消した
  'login',               // 媒体にログインした
  'read_work',           // 出勤を読んだ
  'read_girls',          // ★ 媒体側の名簿（女の子一覧）を読んだ（第50便）。読むだけ
  'read_sokuhime',       // ★ 駅ちかの即ヒメ設定画面を読んだ（第213便）。読むだけ
  'plan_sokuhime',       // ★ 今すぐ→即ヒメ の計画（誰を押す・誰を消す・送れない理由）（第214便）。★ 試し打ちはここまで
  'write_sokuhime',      // ★★ 駅ちかの即ヒメを ON にした（第214便）。★ 書き換える
  'delete_sokuhime',     // ★★ 駅ちかの即ヒメを消した（第214便）。★ 書き換える
  'read_maillist',       // ★ 投稿用メールアドレス一覧を読んだ（第53便）。読むだけ
  'read_diary_list',     // ★ 写メ日記の一覧を読んだ（第94便）。読むだけ
  'read_diary_detail',   // ★ 写メ日記を1件開いた（第94便）。読むだけ
  'read_photo_page',     // ★ 女の子の編集ページ（画像登録）を読んだ（第107便）。読むだけ
  'push_photo',          // ★★ 駅ちかへ写真を送った（第107便）。★ 書き換える
  'plan_work',           // ★ 試し打ち。送るとどうなるかを組み立てただけ（第43便）
  'link_mode_changed',   // ★ 連携の向きを変えた（読む↔書く・第46便）
  'source_registered',   // ★ 運営が駅ちかの店舗ページ（店舗番号・URL）を登録した（第704便・2026-09-23）。★ 取り込みの旗も一緒に立つ
  'sokuhime_auto_changed', // ★ 今すぐ→即ヒメ の自動を入切した（第215便）。★ 向き（link_mode）とは別のスイッチ
  'diary_source_synced', // ★ 写メ日記の入口を、向きから導いて書き換えた（第205便）。★ 店舗は直接いじらない
  'diary_backfill_started', // ★ 第897便: はじめて写メ日記を取り込める店で、過去60日ぶんの自動の遡りを始めた
  'diary_write_pref', // ★ 第895便: 店舗オーナーが写メ日記の書き方（駅ちかで書く／フクエスで書く）を選んだ
  'diary_mixed_period', // ★ 第1265便: コネックエフの店の写メ日記の移行期間（切り替えたときに30日で始める／店舗様が14日延長する）
  'cast_id_linked',      // ★ 名簿の結びを画面から作った（第115便）。★ 送り先が決まる
  'cast_id_unlinked',    // ★ 名簿の結びを画面から外した（第115便）
  'write_work',          // 出勤を書き換えた
  'verify_work',         // 書き換えた結果を照合した
  'relay_gave_up',       // 3回失敗したので諦めた
  'relay_expired',       // 中継役が掴んだまま戻らなかったので打ち切った
  'relay_rejected',      // 宛先の検査で弾いた
  // ── エステ魂の写メ日記（第130便・2026-09-04）★ 本人のアカウントから出る ──
  'read_diary_targets',  // ★ 魂セラピスト一覧を読んだ（誰に送れるか）。読むだけ
  'diary_proxy_token',   // ★★ 代理ログイン用トークンを発行させた（★ 値は残さない）
  'diary_proxy_login',   // ★★★ 本人のアカウントに入った。★ 名前を突き合わせた結果も残す
  'diary_post_page',     // ★ 投稿ページを読んだ（ctk を拾う）。読むだけ
  'diary_post_clamped',  // ★ 上限を超えたので切った（黙って切らない）
  'push_diary',          // ★★★ 写メ日記を送った。★ 相手を書き換える
  'delete_diary',        // ★★★ 第2036便: 写メNote の前の同じ内容を消した。★ 戻せない
  'diary_proxy_end',     // ★★★ 代理ログインを終えた。★ 本人のセッションを残さない
  // ── 送った印（第133便・2026-09-04）★ 送る【前】に立て、送れなかったら倒す ──
  'plan_diary',          // ★ 誰のどの日記を送るかを組み立てた（★ dryrun はここで終わり）
  // ── 即セラ（第143便・2026-09-04）★ 本人のアカウントの状態を変える ──
  'read_sokusera',       // ★ 即セラの設定ページを読んだ（状態と呼びかけ）。読むだけ
  'push_sokusera',       // ★★★ 即セラをONにした。★ 相手を書き換える
  'verify_sokusera',     // ★★★ 読み返して、本当にONになったかを確かめた
  'diary_mark_set',      // ★★★ 送る前に印を立てた（★ 主キーで二度送りを弾く）
  'diary_mark_cleared',  // ★★ 送れなかったので印を消した（★ 消し忘れると二度と送れない）
  // ── 駅ちかの新着情報（第155便・2026-09-05）★ カテゴリー5枠を【上書き】する ──
  'read_article_list',   // ★★★ ニュースの一覧を読んだ（★ どの枠が公開されているかは【ここにしか無い】）
  'read_article',        // ★ ニュースの編集ページを読んだ（記事IDと画像の識別子を拾う）。読むだけ
  'plan_article',        // ★ 送る内容を組み立てた（★ 試し打ちはここで終わり。1文字も書いていない）
  // ★★ 画像（第162便）★ ここは【まだ記事を変えていない】。★ 相手の置き場に画像を置いただけ
  'push_article_image',
  'push_article',        // ★★★ 新着情報を書き換えた。★ 前の記事は消える
  'verify_article',      // ★★★ 読み返して、本当に載ったかを確かめた
  // ── 流れが途中で止まった（第157便・2026-09-05）★ 静かに消えないための1行 ──
  'flow_stalled',        // ★★★ 次の手順を積めなかった。★ ここが無いと【何も残らずに消える】
  // ── 駅ちかから1人削除（第228便・2026-09-09）★ 取り返しがつかない ──
  'delete_girl',         // ★★★ 駅ちかの名簿から1人消した。★ 戻せない。★ 運営だけの口から
  // ── エステ魂で1人非表示（第229便・2026-09-09）★ 戻せる（「表示する」で戻る）が、公開ページからは即消える ──
  'hide_cast',           // ★★ エステ魂のセラピストを1人 非表示にした。★ 運営だけの口から
  // ── エステ魂にセラピストを1人 登録（第232便・2026-09-09）★ 相手に人が増える ──
  'create_cast',         // ★★★ エステ魂にセラピストを1人 登録した。★ 運営だけの口から
  // ── 駅ちかにセラピストを1人 登録（第234便・2026-09-09）★ 相手に人が増える ──
  'create_girl',         // ★★★ 駅ちかにセラピストを1人 登録した。★ 新人マークつき。★ 運営だけの口から
  // ── 駅ちかの女の子プロフィール更新（第415便・2026-09-17）★ 1人ぶんの欄を書き換える ──
  'edit_girl',           // ★★ 駅ちかのプロフィールを更新した（試し打ちは stopped）
  // ── 駅ちかの上位表示（第1305便・2026-10-08）──
  'read_bump',           // ★ 駅ちかの管理画面トップで、上位表示の残り回数を読んだ。読むだけ（店舗様の画面からはたたむ）
  'push_sort',           // ★★ 第1557便: コネックエフのセラピストの並び順を送った（駅ちか・エステ魂）。読み直して照合した結果
  'push_bump',           // ★★ 駅ちかの「上位表示する」を押した（相手の回数が1つ減る）。手で押して押せなかったときは stopped
  'selftest',            // 認証情報を使わない疎通確認
] as const;

export type MediaAuditEvent = (typeof MEDIA_AUDIT_EVENTS)[number];

/**
 * ★★★ 自動の周が「見ただけ」で終わったとき、記録を残さない（第140便・2026-09-04）。
 *
 * ★★ なぜ黙らせるのか（★ この案件では普段【黙らせない】が原則）
 *   周は5分ごとに回る。★ 送るものが無い日は、1日288回「何もしなかった」を積む。
 *   ★ 2行ずつなら 576行/日。★ 画面の「直近50件」が2時間で埋まる。
 *   ★★★ **大事な記録（駅ちかの取り込み・出勤の反映）が押し流されて見えなくなる。**
 *     → 黙らせないことが、かえって【見えなくする】。★ ここだけ例外にする。
 *
 * ★★ 落とすのは、次の3つが【すべて】そろったときだけ:
 *   ① 自動の周（diary_auto）である     … 人が押したものは必ず残す
 *   ② 次の段を積んでいない             … 相手を1文字も書き換えていない
 *   ③ 記録が「読んだ・数えた」の ok だけ … ★ 失敗・中止が1つでもあれば【残す】
 *
 * ★★★ 第215便（2026-09-08）: 即ヒメの周（sokuhime_auto・5分ごと）も同じ扱いにした。
 *   ★★ ただし即ヒメの計画（plan_sokuhime）は【何もしなかったときだけ】黙らせる。
 *     ★ 送れない理由（結びが無い・出勤中でない・枠が空いていない）が1つでも出ていれば【残す】。
 *       ★ そこは店舗様が直せるところで、黙らせると「何も起きない」だけが残る。
 *     ★ 試し打ちで1日流すあいだも、計画に中身があれば必ず記録に出る（それが試し打ちの目的）。
 */
export function shouldDropAutoAudits(
  intent: string,
  hasNext: boolean,
  audits: ReadonlyArray<{ event: string; outcome: string; detail?: AuditDetail | null }>,
): boolean {
  // ★ 自動の周だけ。★ 第143便で即セラの周も、第215便で即ヒメの周も同じ扱いにした
  //   ★★ 即セラ・即ヒメは「今すぐ」の人が居ない時間のほうが長い。★ 放っておくと日記より積む
  // ★ 第1305便: 駅ちかの上位表示の周（bump_auto）も同じ扱い（区切りの前で押さなかった回＝読んだだけ）
  if (intent !== 'diary_auto' && intent !== 'sokusera_auto' && intent !== 'sokuhime_auto' && intent !== 'bump_auto') return false;
  if (hasNext) return false;
  if (audits.length === 0) return false;
  // ★★★ 「見ただけ」の出来事。★ 即ヒメの周だけ 'login' も入る（第215便）。
  //   ★ 駅ちかは1手ごとに login の ok を1行出す（エステ魂は出さない）。
  //     ★ ここに入れないと即ヒメの周は【1件も落ちず】、5分ごとに3行ずつ積む。
  //   ★★ エステ魂の周（diary_auto / sokusera_auto）の判定は **変えない**。
  //     ★ すでに本番で回っているものの挙動を、この便のついでに変えない。
  const looked = intent === 'sokuhime_auto'
    ? ['login', 'read_sokuhime']
    : intent === 'bump_auto'
      ? ['login', 'read_bump']
      : ['read_diary_targets', 'plan_diary', 'read_sokusera'];
  return audits.every((a) => {
    if (a.outcome !== 'ok') return false;
    // ★★ 即ヒメの計画は、中身が空のときだけ「見ただけ」とみなす
    if (a.event === 'plan_sokuhime') return intent === 'sokuhime_auto' && isEmptySokuhimePlan(a.detail);
    return looked.includes(a.event);
  });
}

/** ★ 即ヒメの計画が「誰にも何もしない」か（第215便）。★ 1つでも中身があれば false＝記録を残す。 */
function isEmptySokuhimePlan(detail: AuditDetail | null | undefined): boolean {
  if (!detail) return false;
  const empty = (k: string) => {
    const v = detail[k];
    return v === undefined || v === null || v === '' || v === 0 || v === false;
  };
  return empty('set') && empty('del') && empty('waiting') && empty('blocked');
}

/**
 * ★★★ 店舗様の画面に出す行かどうか（第149便・2026-09-04）。
 *
 * ★★ なぜ要るか（★ 2026-09-04 23:00 に実際に困った）
 *   「出勤を送る」の【確かめる】を1回押しただけで、連携の記録に
 *     エステ魂の出勤表を読みました（23人目） ／ 変更なし
 *   が23人ぶん（46行）並んだ。★ 押したご本人が「何か動き続けている」と不安になった。
 *   ★ 異常ではない。組み立てただけで、1文字も送っていない。
 *   ★★★ **「連携の記録」は店舗様のための画面であって、こちらの作業ログではない。**
 *
 * ★★ shouldDropAutoAudits（第140便）との違い
 *   あちらは【自動の周】が見ただけのとき、記録そのものを残さない。
 *   ★ こちらは【人が押した流れ】。★ 記録は残す（あとから追える）。**画面に出さないだけ。**
 *   ★ 第140便で入れた物差しは自動の周だけが対象で、人が押した流れは素通しだった。そこが抜けていた。
 *
 * ★★★ 決め方（★ 推測しない）
 *   ① 既定は【出す】。★ 印が付いていない行は必ず出る（黙らせないのが原則）
 *   ② 隠すのは、出した側が detail に shopVisible: false と【書いたときだけ】
 *      ★ 「castId が入っているから人ごとの行だろう」のような推し方をしない
 *        （第145便の反省: 書いてない ≠ 使っていない）
 *   ③ うまくいかなかったもの（failed）は、印が付いていても【必ず出す】
 *      ★ 静かに失敗させない
 */
export const AUDIT_SHOP_VISIBLE_KEY = 'shopVisible';

/** ★ 隠す行の detail に混ぜる印。★ 呼び出し側でキー名を書き写さない（書き間違いを1か所に閉じる） */
export const AUDIT_SHOP_HIDDEN: AuditDetail = { [AUDIT_SHOP_VISIBLE_KEY]: false };

export function isShopVisibleAudit(row: {
  event: string;
  outcome: string;
  detail?: AuditDetail | null;
}): boolean {
  // ★★★ ③ うまくいかなかったものは、印より優先して出す
  if (row.outcome === 'failed') return true;
  // ★★ ①② 明示的に false と書いてあるときだけ隠す。★ 未指定・null・他の値はすべて【出す】
  return row.detail?.[AUDIT_SHOP_VISIBLE_KEY] !== false;
}

/** どうなったか。★ 'ok' 以外は理由が summary に出ていること。 */
export type MediaAuditOutcome = 'ok' | 'failed' | 'stopped';

export type AuditDetailValue = string | number | boolean | null;
export type AuditDetail = Record<string, AuditDetailValue>;

/**
 * ★★★ detail に入れてはいけないキー（部分一致・大文字小文字を区別しない）。
 *   通してよいものを並べるのではなく【通してはいけないもの】を厚く書く。
 *   relayJob.ts の allowlist と逆向きなのは、detail が「件数を入れる自由な入れ物」で、
 *   何が入りうるかを列挙しきれないから。★ 列挙できる側を列挙する。
 *
 * ★ shop_id は入れてよい（公開ページの画像パスから機械的に取れる・第38便 §5-2）。
 *   'shop' を禁止語にすると shop_id まで落ちるので入れていない。
 */
export const FORBIDDEN_DETAIL_KEYS: readonly string[] = [
  'password', 'passwd', 'pw',
  'secret', 'token', 'credential',
  'cookie', 'session', 'authorization', 'auth',
  'key', 'enc', 'cipher',
  'url', 'href', 'endpoint',
  'email', 'mail', 'login_id', 'loginid',
];

/** 1つの値の長さの上限。件数を入れる場所なので、長いものは何かを間違えている。 */
export const MAX_DETAIL_VALUE_LENGTH = 120;

/** summary の長さの上限。1行で読めること。 */
export const MAX_SUMMARY_LENGTH = 300;

function keyLooksSecret(key: string): boolean {
  const k = key.toLowerCase();
  return FORBIDDEN_DETAIL_KEYS.some((bad) => k.includes(bad));
}

/**
 * 値そのものが秘密に見えるか。★ キー名が無害でも中身が秘密のことがある。
 *   （例: {"note": "v1.xxxx.yyyy.zzzz"} や {"note":"https://ranking-deli.jp/admin/..."}）
 */
export function valueLooksSecret(value: AuditDetailValue): boolean {
  if (typeof value !== 'string') return false;
  if (value.startsWith('v1.')) return true;          // mediaCredentials の暗号文の形
  if (/^https?:\/\//i.test(value)) return true;      // 宛先URL
  if (/PHPSESSID|fuel_csrf_token/i.test(value)) return true;
  if (value.length > MAX_DETAIL_VALUE_LENGTH) return true;
  return false;
}

/**
 * detail から秘密になりうるものを落とす。
 * ★ 落としたことを黙らない。何を落としたかをキー名で返す
 *   （第35便の反省6「0を報告するときは0の理由が読み取れる形に」と同じ）。
 *   ★ 値は返さない。落とした理由を知りたくて値まで返すと、落とした意味が無くなる。
 */
export function scrubAuditDetail(detail: AuditDetail | null | undefined): {
  detail: AuditDetail | null;
  dropped: string[];
} {
  if (!detail) return { detail: null, dropped: [] };

  const kept: AuditDetail = {};
  const dropped: string[] = [];

  for (const [key, value] of Object.entries(detail)) {
    if (keyLooksSecret(key) || valueLooksSecret(value)) {
      dropped.push(key);
      continue;
    }
    kept[key] = value;
  }

  return { detail: Object.keys(kept).length > 0 ? kept : null, dropped };
}

/** 媒体の呼び名。★ 店舗が読む文言なので 'ekichika' とは書かない。 */
export const PROVIDER_LABELS: Record<string, string> = {
  ekichika: '駅ちか',
  esulove: 'エステラブ',
  esutama: 'エステ魂',
  zenkoku: '全国エステランキング',
  vanilla: 'バニラ',
  job109: 'はじめての風俗アルバイト',   // ★ 第2073便
  suguru: '公式HP（すぐるくん）',   // ★ 第2173便
};
// ★★ src/lib/mediaSites.ts の MEDIA_SITES と【名前が一致していること】を
//   check:mediasites で走査している（第64便）。★ 表に足してラベルを足し忘れると落ちる。

export function providerLabel(provider: string): string {
  return PROVIDER_LABELS[provider] ?? provider;
}

/** 「駅ちか（枠1）」。★ 枠が1つしか無い店舗にも枠番号を見せる（増えたときに読み方が変わらない）。 */
export function targetLabel(provider: string, slot: number): string {
  return `${providerLabel(provider)}（枠${slot}）`;
}

/** ★ 第2052便: エステ魂オプションの呼び名（esutamaOption.ts の ESUTAMA_OPT_LABEL と同じ） */
const ESUTAMA_OPT_NAME: Record<string, string> = {
  shop_boost: '集客ブースト', cast_appeal: 'セラピストアピール', job_appeal: '求人ワンクリックアピール', job_now: '本日体験入店',
};

function count(detail: AuditDetail | null | undefined, key: string): number | null {
  const v = detail?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * ★★★ 店舗が読んで分かる日本語1行を組み立てる。
 *   ここに英語のエラー文字列や技術用語をそのまま入れない。
 *   ★ 分からない組み合わせでも「何も書かない」にしないこと。
 *     空欄の監査ログは、記録が無いのと同じ。
 */
/**
 * ★★★ ここで作る文字列は【店舗が読む文】。
 *   ★ 「★」を書かないこと。★ は設計メモとコードの注記の記号で、店舗はその意味を知らない。
 *   ★★ 2026-08-29 に2回同じ失敗をした（importStall で直した直後に、ここで繰り返した）。
 *     → 直したのは1か所だけで、同じ失敗が起きない形にしていなかった。
 *     → ★ 点検 check:auditsummary で全イベントの文言を走査するようにした。
 */
export function defaultAuditSummary(input: {
  event: MediaAuditEvent;
  outcome: MediaAuditOutcome;
  provider: string;
  slot: number;
  detail?: AuditDetail | null;
}): string {
  const t = targetLabel(input.provider, input.slot);
  const d = input.detail ?? null;
  /**
   * ★★★ 新着情報だけは【媒体名 ＋ カテゴリー名】で書く（第156便・2026-09-05）。
   *
   * ★★ カッキーさんのご指摘: 「駅ちか（枠1）の新着情報」と書いていたが、
   *   ★ この「枠1」は**媒体の登録枠**（mediaSlot）で、記事のカテゴリー（新人速報＝枠2）とは別物。
   *   ★★★ **同じ「枠」という言葉が2つの意味で画面に出ていた。**
   * ★ ベンリー様は番号で出さず、名前で見分けさせている（コンテンツ名 ／ カテゴリ）。
   * ★ 相手の言葉（速報NEWS・新人速報…）をそのまま使う。★ 読めなければ従来どおり。
   */
  //
  // ★★★ だから新着情報の文には【媒体の登録枠の番号を出さない】。
  //   ★ 出すと「枠1」が2つの意味で読める。★ どちらの意味かは店舗様には分からない。
  //   ★ どの登録枠かは記録の行そのものが持っている（slot 列）。★ 文に重ねて書く必要はない。
  // ★ カテゴリー名が読めなければ「駅ちかの新着情報」まで（★ 番号で埋めない）。
  const media = providerLabel(input.provider);
  const where = typeof d?.['where'] === 'string' && String(d['where']).length > 0 ? String(d['where']) : '';
  const at = where ? media + 'の' + where : media + 'の新着情報';
  const people = count(d, 'people');
  const changed = count(d, 'changed');

  let s: string;
  switch (input.event) {
    case 'consent_agreed': {
      // ★ どの版の文言に同意したかを記録に出す。文言は直るので、版が分からないと後で追えない
      const v = d?.['consentVersion'];
      s = `${t}の連携について、説明を確認して同意しました` + (typeof v === 'string' ? `（文言 ${v}）` : '');
      break;
    }
    case 'credential_saved':
      s = `${t}のログイン情報を登録しました`;
      break;
    case 'credential_disabled':
      // ★★ 倒したのは【鍵】の旗だけ（第87便）。★ 「連携を停止」と書くと取り込みまで止まったと読める
      s = `${t}へのログインを一時停止しました。再開するまで、この枠では何も更新しません`;
      break;
    case 'credential_enabled':
      s = `${t}へのログインを再開しました。次の反映から更新します`;
      break;
    case 'credential_deleted':
      s = `${t}のログイン情報を削除しました。以後この枠へは書き込みません`;
      break;
    case 'login':
      s = input.outcome === 'ok'
        ? `${t}にログインしました`
        : `${t}にログインできませんでした`;
      break;
    case 'read_girls':
      // ★ 名簿の読み取り（第50便）。★ 既定の「処理を行いました」に落とさない
      s = input.outcome === 'ok'
        ? `${t}の名簿を読み取りました` + (people !== null ? `（${people}名）` : '')
        : `${t}の名簿を読み取れませんでした`;
      break;
    case 'read_sokuhime': {
      // ★ 即ヒメ設定画面の読み取り（第213便）。★ 枠の使用状況を1行で
      const slots = d?.['slots'];
      const used = d?.['used'];
      s = input.outcome === 'ok'
        ? `${t}の即ヒメ設定を読み取りました` + (typeof slots === 'number' ? `（即ヒメ枠 ${typeof used === 'number' ? used : '?'}/${slots}）` : '')
        : `${t}の即ヒメ設定を読み取れませんでした`;
      break;
    }
    case 'plan_sokuhime': {
      // ★ 今すぐ→即ヒメ の計画（第214便）。★ summary は呼び出し側が入れる（sokuhimePlanSummary）。無ければ既定
      s = input.outcome === 'ok' ? `${t}の即ヒメの送り先を確かめました` : `${t}の即ヒメの送り先を確かめられませんでした`;
      break;
    }
    case 'write_sokuhime': {
      const who = typeof d?.['name'] === 'string' && d['name'] ? `${d['name']}さんを` : '';
      const until = typeof d?.['until'] === 'string' && d['until'] ? `（～${d['until']} 迄）` : '';
      s = input.outcome === 'ok'
        ? `${who}${t}の即ヒメにしました${until}`
        : input.outcome === 'stopped'
          ? `${who}${t}の即ヒメにするのを止めました`
          : `${who}${t}の即ヒメにできませんでした`;
      break;
    }
    case 'delete_sokuhime': {
      const who = typeof d?.['name'] === 'string' && d['name'] ? `${d['name']}さんの` : '';
      s = input.outcome === 'ok'
        ? `${who}${t}の即ヒメを解除しました（フクエスの「今すぐ」が終わったため）`
        : input.outcome === 'stopped'
          ? `${who}${t}の即ヒメの解除を止めました`
          : `${who}${t}の即ヒメを解除できませんでした`;
      break;
    }
    case 'delete_girl': {
      // ★★★ 駅ちかから1人消した（第228便）。★ summary は relayFlow が入れる。無ければここに倒す
      const who = typeof d?.['name'] === 'string' && d['name'] ? `${d['name']}さんを` : '';
      s = input.outcome === 'ok'
        ? `${who}${t}の名簿から削除しました`
        : input.outcome === 'stopped'
          ? `${t}の削除は行いませんでした`
          : `${who}${t}の名簿から削除できませんでした`;
      break;
    }
    case 'create_girl': {
      // ★★★ 駅ちかに1人 登録した（第234便）。★ summary は relayFlow が入れる。無ければここに倒す
      const who = typeof d?.['name'] === 'string' && d['name'] ? `${d['name']}さんを` : '';
      s = input.outcome === 'ok'
        ? `${who}${t}に登録しました`
        : input.outcome === 'stopped'
          ? `${t}への登録は行いませんでした`
          : `${who}${t}に登録できませんでした`;
      break;
    }
    case 'create_cast': {
      // ★★★ エステ魂に1人 登録した（第232便）。★ summary は relayFlow が入れる。無ければここに倒す
      const who = typeof d?.['name'] === 'string' && d['name'] ? `${d['name']}さんを` : '';
      s = input.outcome === 'ok'
        ? `${who}${t}に登録しました`
        : input.outcome === 'stopped'
          ? `${t}への登録は行いませんでした`
          : `${who}${t}に登録できませんでした`;
      break;
    }
    case 'hide_cast': {
      // ★★ エステ魂で1人非表示にした（第229便）。★ summary は relayFlow が入れる。無ければここに倒す
      const who = typeof d?.['name'] === 'string' && d['name'] ? `${d['name']}さんを` : '';
      s = input.outcome === 'ok'
        ? `${who}${t}で非表示にしました`
        : input.outcome === 'stopped'
          ? `${t}の非表示は行いませんでした`
          : `${who}${t}で非表示にできませんでした`;
      break;
    }
    case 'read_maillist': {
      // ★★ 投稿用アドレスの取り込み（第53便）。★ 件数を画面に出すのがこの記録の目的。
      //   ★ 読み取りの段（applied が無い）と、登録の段（applied あり）を書き分ける。
      //     ★ 同じ文言だと、記録に2行並んだときにどちらがどちらか分からない。
      if (input.outcome !== 'ok') { s = `${t}の投稿用アドレスを読み取れませんでした`; break; }
      const applied = input.detail?.['applied'];
      if (applied === undefined) {
        s = `${t}の投稿用アドレスを読み取りました` + (people !== null ? `（${people}名）` : '');
        break;
      }
      const created = count(d, 'created');
      const updated = count(d, 'updated');
      const unchanged = count(d, 'unchanged');
      const unmatched = count(d, 'unmatched');
      const nums =
        `新規${created ?? 0}名・更新${updated ?? 0}名・変更なし${unchanged ?? 0}名` +
        (unmatched ? `・結びつかず${unmatched}名` : '');
      s = applied === true
        ? `${t}の写メ日記の投稿先を登録しました（${nums}）`
        : `${t}の写メ日記の投稿先を確認しました（${nums}）。まだ登録していません`;
      break;
    }
    case 'read_diary_list': {
      // ★ 写メ日記の一覧（第94便）。★ 何ページ目かまで出す（初回は遡るので、記録に何行も並ぶ）
      const diaries = count(d, 'diaries');
      const pageNo = count(d, 'page');
      const where = pageNo !== null && pageNo > 1 ? `（${pageNo}ページ目` : '（';
      s = input.outcome === 'ok'
        ? `${t}の写メ日記の一覧を読み取りました` +
          (diaries !== null ? `${where}${diaries}件）` : (pageNo !== null && pageNo > 1 ? `${where}）` : ''))
        : `${t}の写メ日記の一覧を読み取れませんでした`;
      break;
    }
    case 'read_diary_detail':
      // ★ 1件ずつなので件数は出さない。★ 「読めた／読めなかった」だけ
      s = input.outcome === 'ok'
        ? `${t}の写メ日記を1件読み取りました`
        : `${t}の写メ日記を1件読み取れませんでした`;
      break;
    case 'read_work':
      s = input.outcome === 'ok'
        ? `${t}の出勤を読み取りました` + (people !== null ? `（在籍${people}人）` : '')
        : `${t}の出勤を読み取れませんでした`;
      break;
    case 'plan_work': {
      // ★★ 「送った」と読める文にしないこと。これは【送っていない】記録。
      const changes = count(d, 'changes');
      s = input.outcome === 'ok'
        // ★ 第334便: 「送る」→「更新」（カッキーさん）。★ 画面（出勤を更新）と言葉を揃える
        ? `${t}を更新する内容を確認しました（まだ更新していません` +
          (changes !== null ? `。変更 ${changes}件` : '') + `）`
        : `${t}を更新する内容を確認し、更新せずに止めました`;
      break;
    }
    // ── 駅ちかの新着情報（第155便・文言は第156便で直した）──
    case 'read_article_list':
      s = input.outcome === 'ok'
        ? `${media}の新着情報の一覧を読み取りました`
        : `${media}の新着情報の一覧を読み取れませんでした`;
      break;
    case 'read_article':
      s = input.outcome === 'ok'
        ? `${at}を読み取りました`
        : `${at}を読み取れませんでした`;
      break;
    case 'plan_article': {
      // ★★ 「送った」と読める文にしないこと。これは【送っていない】記録。
      // ★★★ 第157便: 「こちらが意図して止めた」を「失敗」と読ませない（第140便と同じ作法）。
      //   ★ 記事が無い枠は【上書きするものが無い】。★ こちらの不具合ではない。
      const why = d?.['reason'];
      s =
        input.outcome === 'ok'
          ? `${at}へ出す内容を組み立てました（まだ送っていません）`
          : input.outcome === 'stopped' && why === 'no_article'
            ? `${at}にはまだ記事が無いため、送りませんでした（上書きする記事がありません）`
            : input.outcome === 'stopped'
              ? `${at}へ出す内容を組み立てるところで止めました（送っていません）`
              : `${at}へ出す内容を組み立てられませんでした`;
      break;
    }
    case 'push_article_image':
      // ★★★ ここで「記事に付きました」と言わない。★ まだ相手の置き場に上げただけ。
      //   ★ 記事に付くのは、このあとの保存（push_article）。★ 段を混ぜない（第136便と同じ芯）。
      s = input.outcome === 'ok'
        ? `${at}へ出す画像を先に送りました（記事はまだ変えていません）`
        : `${at}へ出す画像を送れませんでした`;
      break;
    case 'push_article':
      // ★★★ ここで「載りました」と言わない。★ 載ったかは読み返しの段だけが知っている。
      s = input.outcome === 'ok'
        ? `${at}へ送りました`
        : `${at}へ送れませんでした`;
      break;
    case 'verify_article':
      // ★★★ 第156便: 「管理画面に入った」と「公開ページに出た」は別（2026-09-05 に実測）。
      //   ★ 非表示の枠に送っても公開ページには出ない。★ そのことを店舗様に必ず伝える。
      s = input.outcome === 'ok'
        ? (d?.['hidden'] === true
            ? `${at}に反映しましたが、この枠はいま非表示のため公開ページには出ていません`
            : `${at}に載ったことを確認しました`)
        : `${at}に載ったことを確認できませんでした`;
      break;
    case 'link_mode_changed': {
      // ★★★ 2026-09-04（第141便）: ここも【駅ちか】と書き込んであった。
      //   ★ 実際にラビリンス様の画面へ
      //     「エステ魂（枠1）の連携を『フクエスから【駅ちか】へ反映する』に変更しました」
      //     と出た。★ エステ魂の話なのに送り先が駅ちか。
      //   ★★ 第139便で「止まっています」の文言は直したが、**ここは直っていなかった**。
      //     ★ 同じ間違いが別の場所に残る。★ 「1か所直した」で終わりにしない。
      const mode = d?.['mode'];
      const n = providerLabel(input.provider);   // ★ 決め打ちしない。★ 呼び名の正本は mediaSites
      s =
        mode === 'write'
          ? `${t}の連携を「フクエスから${n}へ反映する」に変更しました`
          : mode === 'read'
            // ★ 第717便: 画面の言葉「駅ちかから反映」にそろえた（「取り込む」はこちら側の言い方）
            ? `${t}の連携を「${n}から反映する」にしました`
            // ★ 第205便: 画面の言葉「反映しない」に揃えた（「連携しない」は第90便より前の呼び名）
            : `${t}からの反映を止めました`;
      break;
    }
    case 'sokuhime_auto_changed': {
      // ★★ 第215便: 「向き」とは別のスイッチなので、link_mode_changed と混ぜない。
      //   ★ 店舗様が読む場所なので、周期（5分ごと）と、切れたら押し直すことまで1行で言う。
      const on = d?.['on'] === true;
      const n = providerLabel(input.provider);
      // ★★ 向きを変えたついでに降りたときは【なぜ降りたか】まで書く。
      //   ★ 「押していないのに自動が止まった」と読ませない（第215便）。
      const byLink = d?.['by'] === 'link_mode';
      s = input.outcome === 'ok'
        ? (on
            ? `フクエスの「今すぐ」を${n}の即ヒメへ自動で送るようにしました（5分ごと）`
            : byLink
              ? `${n}の連携が「フクエスから反映」ではなくなったため、即ヒメの自動も止めました`
              : `フクエスの「今すぐ」を${n}の即ヒメへ自動で送るのをやめました`)
        : `${n}の即ヒメの自動を切り替えられませんでした`;
      break;
    }
    case 'source_registered': {
      // ★ 第704便: 運営の /admin から登録した。★ 店舗様が読んでも分かる言い方で
      s = input.outcome === 'ok'
        ? `運営が駅ちかのお店のページ（店舗番号 ${String(d?.['externalId'] ?? '')}）を登録しました。駅ちかからの反映を始められます`
        : '運営が駅ちかのお店のページを登録できませんでした';
      break;
    }
    case 'diary_backfill_started': {
      s = `駅ちかの写メ日記を、過去${String(d?.['days'] ?? 60)}日ぶん遡ってフクエスに載せ始めました（20分ごとに少しずつ入ります）`;
      break;
    }
    case 'diary_write_pref': {
      // ★ 第895便: 店舗オーナーが選んだ
      s = d?.['to'] === 'fukues'
        // ★ 第1264便: 「駅ちかに書いた日記はフクエスに載らなくなります」→ セラピストごとに切り替わる言い方に
        ? '写メ日記を「フクエスで書く」にしました（フクエスで書いた日記を駅ちかへ送ります。まだフクエスで書いていない方の日記は、今までどおり駅ちかから載せます）'
        : '写メ日記を「駅ちかで書く」に戻しました（駅ちかに書いた日記をフクエスに載せます）';
      break;
    }
    case 'diary_mixed_period': {
      // ★ 第1265便: コネックエフの店の移行期間（lib/diaryMixedPeriod.ts）。detail: kind（started / extended）・lastDay（◯/◯）
      const last = typeof d?.['lastDay'] === 'string' && d['lastDay'] ? String(d['lastDay']) : '';
      const till = last ? `（${last} まで）` : '';
      if (input.outcome !== 'ok') {
        s = '写メ日記の移行期間を設定できませんでした。写メ日記転送の画面の「14日間延長する」からお試しください';
      } else if (d?.['kind'] === 'extended') {
        s = `写メ日記の移行期間を14日間延長しました${till}。期間中は、フクエスでまだ投稿していない方が駅ちかに書いた写メ日記もフクエスに載せます`;
      } else {
        s = `写メ日記の移行期間を始めました${till}。フクエスで1度投稿するまでは、駅ちかに書いた写メ日記もフクエスに載せます`;
      }
      break;
    }
    case 'diary_source_synced': {
      // ★ 第205便: 写メ日記の入口は店舗が直接いじらない。★ 向きから導いて書き換えたことを、そのまま言う
      const to = d?.['to'];
      const how =
        to === 'fukues' ? 'フクエスで書く'
        : to === 'ekichika' ? '駅ちかで書く（フクエスへ反映）'
        : 'どのサイトにも反映しない';
      s = `写メ日記の入口を、ホームの設定に合わせて「${how}」にしました`;
      break;
    }
    case 'cast_id_linked':
      // ★★ 誰と誰を結んだかは、呼び出し側が summary に名前を入れて記録する。
      //   ★ ここは既定の1行。★ 内部の番号は出さない（店舗が読む場所）
      s = input.outcome === 'ok'
        ? `${t}の登録と、フクエスのセラピストを結びつけました`
        : `${t}の登録と結びつけられませんでした`;
      break;
    case 'cast_id_unlinked':
      s = input.outcome === 'ok'
        ? `${t}の登録との結びつきを外しました`
        : `${t}の登録との結びつきを外せませんでした`;
      break;
    case 'write_work':
      s = input.outcome === 'ok'
        ? `${t}の出勤を更新しました` + (changed !== null ? `（${changed}人ぶんを変更）` : '')
        : `${t}の出勤を更新できませんでした`;
      break;
    case 'verify_work':
      s = input.outcome === 'ok'
        ? `${t}の出勤を更新後に読み直し、内容が一致することを確認しました`
        // ★ ここに「★」を書かない（内部記法）。失敗は画面側が赤で描くので、記号は要らない
        : `${t}の出勤を更新後に読み直したところ、内容が一致しませんでした。確認をお願いします`;
      break;
    case 'relay_gave_up':
      s = `${t}への接続に続けて失敗したため、いったん止めました`;
      break;
    case 'relay_expired':
      // ★ 「送っていない」と言い切らない。掴まれたまま戻らなかったので、
      //   届いたかどうかは【こちらには分からない】。分からないことを分からないと書く
      s = `${t}への通信が最後まで確認できなかったため打ち切りました。更新されたかどうかは確認が必要です`;
      break;
    case 'relay_rejected':
      s = `${t}への送信を、宛先の検査で止めました`;
      break;
    // ── エステ魂の写メ日記（第130便・文言は第133便）★ 店舗様が読む場所 ──
    case 'read_diary_targets':
      s = input.outcome === 'ok'
        ? `${t}で、代理でお送りできる方を確認しました` + (people !== null ? `（${people}名）` : '')
        : `${t}で、代理でお送りできる方を確認できませんでした`;
      break;
    case 'diary_proxy_token':
      s = input.outcome === 'ok'
        ? `${t}で、ご本人としてお送りするための一時的な入場券を発行しました`
        : `${t}が、一時的な入場券の発行を断りました`;
      break;
    case 'diary_proxy_login': {
      const nm = typeof d?.['name'] === 'string' ? String(d['name']) : '';
      s = input.outcome === 'ok'
        ? `${t}で、${nm ? nm + 'さん' : 'ご本人'}のページに入りました`
        // ★ 人違いはここで止めている。★ 「入れなかった」で終わらせず、理由が読める言い方にする
        : `${t}で、${nm ? nm + 'さん' : 'ご本人'}のページに入れなかったため、何も書かずに戻りました`;
      break;
    }
    case 'diary_post_page':
      s = input.outcome === 'ok'
        ? `${t}の投稿ページを開きました`
        : `${t}の投稿ページを開けませんでした`;
      break;
    case 'diary_post_clamped':
      s = `${t}の字数制限を超えたため、末尾を切って送りました`;
      break;
    case 'push_diary': {
      const nm = typeof d?.['name'] === 'string' ? String(d['name']) : '';
      // ★★ 「送りました」と「載りました」を混ぜない。★ 載ったかはこちらでは決められない
      s = input.outcome === 'ok'
        ? `${t}へ${nm ? nm + 'さんの' : ''}写メ日記を送りました。掲載されたかは媒体側でご確認ください`
        : `${t}へ${nm ? nm + 'さんの' : ''}写メ日記を送れませんでした`;
      break;
    }
    case 'diary_proxy_end':
      s = input.outcome === 'ok'
        ? `${t}のご本人ページから出ました`
        : `${t}のご本人ページから出られませんでした。媒体の管理画面で「代理ログイン終了」をお願いします`;
      break;
    case 'read_sokusera':
      s = input.outcome === 'ok'
        ? `${t}の即セラの設定を確認しました`
        : `${t}の即セラの設定を確認できませんでした`;
      break;
    case 'push_sokusera': {
      const nm = typeof d?.['name'] === 'string' ? String(d['name']) : '';
      // ★★ 「送った」と「ONになった」を混ぜない。★ 確かめるのは verify_sokusera
      s = input.outcome === 'ok'
        ? `${t}へ${nm ? nm + 'さんの' : ''}即セラをONにする指示を送りました`
        : `${t}へ${nm ? nm + 'さんの' : ''}即セラをONにできませんでした`;
      break;
    }
    case 'verify_sokusera':
      s = input.outcome === 'ok'
        ? `${t}で即セラがONになったことを確認しました`
        : input.outcome === 'failed'
          ? `${t}で即セラがONになっていませんでした`
          : `${t}で即セラの状態を読み取れませんでした`;
      break;
    case 'plan_diary':
      // ★ 0名でも「なぜ0なのか」が summary に入っている（呼び出し側が入れる）
      s = input.outcome === 'ok'
        ? `${t}へお送りする写メ日記を確認しました`
        : `${t}へお送りする写メ日記を確認できませんでした`;
      break;
    case 'diary_mark_set':
      // ★ 店舗様には「二度送らないようにした」と読める言い方にする
      s = `${t}へ送る前に、二度送りを防ぐ印を付けました`;
      break;
    case 'diary_mark_cleared':
      s = input.outcome === 'ok'
        ? `${t}へ送れなかったため、印を外しました（あとでもう一度お送りできます）`
        : `${t}へ送れなかったのに印を外せませんでした。この日記は送信済みの扱いのままです`;
      break;
    // ── 流れが途中で止まった（第157便）──
    case 'flow_stalled': {
      // ★★★ ここは「起きたことが1行も残らない」を塞ぐための記録。
      //   ★ busy（枠の取り合い）は**異常ではない**。★ 順序を守る仕掛けが働いただけ。
      //     → 「失敗しました」と読ませない。★ ただし【進まなかった】ことは必ず言う。
      //   ★ それ以外（積めなかった）は、こちらの都合で止まっている。★ 失敗として書く。
      // ★★★ 第1296便: 順番待ち（reason: waiting / wait_expired）。★ 種類は足さず、理由で見分ける。
      //   ★ ふだんは書く側が操作の名前入りの文（lib/relayWait.ts）を渡す。ここは、渡し忘れても意味が通るための文。
      const why = d?.['reason'];
      s =
        why === 'busy'
          ? `${t}の別の手順がまだ走っていたため、今回は始めませんでした（あとでやり直します）`
          : why === 'waiting'
            ? `${t}で別の更新が動いているため、順番待ちで受け付けました。前の更新が終わりしだい始めます`
            : why === 'wait_expired'
              ? `${t}の前の更新が終わらなかったため、順番待ちの操作は始めずに取りやめました。お手数ですが、もう一度お試しください`
              : `${t}の次の手順を進められませんでした`;
      break;
    }
    // ── 駅ちかの上位表示（第1305便）──
    case 'read_bump': {
      // ★ 第1314便: エステ魂は「集客ワンクリックアピール（店舗情報）」なので、呼び名を「アピール」にする
      const what = input.provider === 'esutama' ? 'アピール' : '上位表示';
      const rem = count(d, 'remaining');
      const q = count(d, 'quota');
      s = input.outcome === 'ok'
        ? `${t}の${what}の残り回数を確かめました` + (rem !== null ? `（残り${rem}${q !== null ? '/' + q : ''}回）` : '')
        : `${t}の${what}の残り回数を読み取れませんでした`;
      break;
    }
    case 'push_bump': {
      const esutama = input.provider === 'esutama';
      const what = esutama ? 'アピール' : '上位表示';
      const rem = count(d, 'remaining');
      const q = count(d, 'quota');
      const left = rem !== null ? `（残り${rem}${q !== null ? '/' + q : ''}回）` : '';
      const why = d?.['reason'];
      const msg = typeof d?.['message'] === 'string' && String(d['message']).length > 0 ? `（${String(d['message'])}）` : '';
      // ★ 第2052便: エステ魂オプション（detail.opt）は名前で出す。行ごとの集客アピール（detail.rows）は押した行の名前で出す
      //   （今までは全部「店舗情報をアピールしました」になっていて、集客ブーストなどと見分けられなかった）
      const optName = esutama && typeof d?.['opt'] === 'string' ? (ESUTAMA_OPT_NAME[String(d['opt'])] ?? null) : null;
      const rowsName = esutama && typeof d?.['rows'] === 'string' && String(d['rows']).length > 0 ? String(d['rows']) : null;
      const okText = !esutama ? `${t}で上位表示しました`
        : optName ? (typeof d?.['cast'] === 'string' && d['cast'] ? `${t}の${optName}で${String(d['cast'])}さんをアピールしました` : `${t}の${optName}を押しました`)
          : `${t}で${rowsName ?? '店舗情報'}をアピールしました`;
      s = input.outcome === 'ok'
        ? okText + left
        : input.outcome === 'stopped'
          ? (why === 'no_quota' ? `${t}は本日の${what}の残り回数がないため、押しませんでした` : `${t}の${what}は、今回は押しませんでした`)
          : `${t}で${what}できませんでした` + msg;
      break;
    }
    case 'selftest':
      s = `${t}への接続確認を行いました（ログイン情報は使っていません）`;
      break;
    default:
      // ★ 網羅していない組み合わせでも空にしない
      s = `${t}で処理を行いました`;
  }

  return s.length > MAX_SUMMARY_LENGTH ? s.slice(0, MAX_SUMMARY_LENGTH) : s;
}
