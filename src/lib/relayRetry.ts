// 中継のジョブを【送り直してよいか】の決めごと（第1278便・2026-10-07）。★ 純粋関数だけ。
//
// ★★★ 何が起きていたか（コネックエフ全体の調査で見つかった）:
//   相手サイトが30秒以内に返事をしないと、VPS の relay.sh は status 0 で結果を報告する。
//   受け口（/api/relay/result）は「HTTP ステータスとして読めない」と 400 で断っていたので、ジョブが閉じなかった。
//   → 2分後に【同じ要求】がもう一度送られる（3回まで）。段の種類を見ていなかったので、
//     出勤の保存・セラピストの登録・写メ日記の投稿も、そのまま送り直していた。
//     相手が1回目を受け取っていれば、同じ日記が2〜3本載る／同じ方が二重に登録される。
//   → 3回とも返事が無いと「送っている途中」のまま残り、掃除の周（6時間ごと）まで、
//     その店・そのサイトの更新がすべて「別の更新が動いています」になる。
//
// ★ 決まり（カッキーさんの OK・10/7）:
//   ・読むだけの段とログインは、返事が無ければ送り直してよい（3回まで・今までどおり）。
//   ・相手を【書き換える】段は、送り直さない。返事が無かったら1回で打ち切り、「届いたか確認できませんでした」と残す。
//     ★ 「二重に載る」より「止まって知らせる」。
//   ・★★ どちらにも入っていない段（新しく足して、ここに書き忘れた段）は【書き換える段として扱う】＝送り直さない。
//     番人（scripts/relayretry-selftest.js）が、relayQueue.ts の段の名前がすべてここに分類されているかを見張る。

/** 返事が無ければ送り直してよい段（読むだけ・ログイン・代理ログインの出入り）。 */
export const RETRY_SAFE_PURPOSES: readonly string[] = [
  // ── ログイン ──
  'login', 'esulove_login', 'esutama_login_page', 'esutama_login',
  // ── 駅ちか: 読むだけ ──
  'read_work', 'verify_work',
  'read_girls', 'read_sokuhime', 'read_maillist',
  'read_diary_list', 'read_diary_detail',
  'read_photo_page',
  'girl_create_form', 'girl_create_msg', 'girl_edit_form',
  'article_list', 'article_read', 'article_verify',
  'read_bump',   // ★ 第1305便: 管理画面トップを読むだけ
  'esutama_appeal_read', 'esutama_appeal_verify',   // ★ 第1314便: エステ魂のアピールの画面を読むだけ
  'esutama_opt_read', 'esutama_opt_verify',         // ★ 第1799便: エステ魂【オプション】の画面を読むだけ
  'esutama_post_read', 'esutama_post_verify',       // ★ 第1811便: エステ魂の投稿の画面・一覧を読むだけ
  'esutama_sort_read',   // ★ 第1557便: エステ魂の表示順の画面を読むだけ
  'zenkoku_sort_read',   // ★ 第2026便: 全国エステランキングのセラピスト一覧を読むだけ（並び順）
  // ── エステラブ: 読むだけ ──
  'esulove_therapists',
  // ── エステ魂: 読むだけ ──
  'esutama_roster', 'esutama_cast_list', 'esutama_cast_form',
  'esutama_photo_form', 'esutama_edit_form',
  'esutama_work_read', 'esutama_work_verify',
  'esutama_therapist_list',
  // ── エステ魂: 代理ログインの出入り（中身を書き換えない）──
  //   ★ *_end は「本人のセッションを残さない」ための段。返事が無ければ、もう一度閉じに行く
  'esutama_diary_token', 'esutama_diary_proxy', 'esutama_diary_page', 'esutama_diary_end',
  'esutama_note_list', 'esutama_note_edit', 'esutama_note_verify',  // ★ 第2036便: 写メNote の一覧・編集画面を読むだけ
  'esutama_sokusera_token', 'esutama_sokusera_proxy', 'esutama_sokusera_page', 'esutama_sokusera_verify', 'esutama_sokusera_end',
  // ── 全国エステランキング: 読むだけ（第1769便）──
  // ★ 第2177便: 保存の試しの読む段。suguru_test_clear は「出勤なしに戻す」だけ（何度送っても同じ結果）なので、返事が無ければもう一度戻しに行く
  'suguru_test_read', 'suguru_test_verify', 'suguru_test_final', 'suguru_test_clear',
  // ★ 第2178便: suguru_cell_save は「このマスをこの状態にする」（何度送っても同じ結果）なので、返事が無ければもう一度送ってよい
  'suguru_cell_save', 'suguru_sch_verify',
  'suguru_login_page', 'suguru_roster', 'suguru_sch_read',   // ★ 第2174便: 公式HP（すぐるくん）の読むだけの段（ログインの POST は入れない）
  'zenkoku_login_page', 'zenkoku_roster', 'zenkoku_day_read', 'zenkoku_day_verify', 'zenkoku_wait_read', 'zenkoku_del_list', 'zenkoku_create_list', 'zenkoku_create_form', 'zenkoku_create_find', 'zenkoku_create_detail', 'zenkoku_photo_read', 'zenkoku_photo_verify',
  'zenkoku_news_read', 'zenkoku_news_verify', 'zenkoku_rec_read', 'zenkoku_rec_verify',  // ★ 第1831便
  'ekimovie_form', 'ekimovie_list', 'ekimovie_verify',  // ★ 第1840便
  'ekimag_form', 'ekimag_verify',  // ★ 第1844便
  'cocomov_admin', 'cocomov_login', 'cocomov_list', 'cocomov_copy', 'cocomov_verify',  // ★ 第1917便（copy は画面を開くだけ・増えない）
  'ekirank_read', 'ekirank_verify',  // ★ 第1846便
  // ★ 第1903便: バニラ。ログインと読むだけの段。確認画面（vanilla_blog_confirm）はまだ載らない（画像を仮置きするだけ）
  'vanilla_login', 'vanilla_top', 'vanilla_blog_form', 'vanilla_blog_confirm', 'vanilla_blog_list',
  // ★ 第2073便: はじめての風俗アルバイト。ログインと、上位表示の画面を読むだけの段
  'job109_login', 'job109_boost_read', 'job109_boost_verify',
  // ── 疎通確認 ──
  'selftest',
];

/** 相手を書き換える段。★ 返事が無くても送り直さない。 */
export const NO_RETRY_PURPOSES: readonly string[] = [
  // ── 駅ちか ──
  'write_work',
  'girl_create', 'girl_edit', 'girl_delete',
  'upload_photo', 'crop_photo', 'delete_photo',
  'article_image', 'article_crop', 'article_save',
  // ★ sokuhime_check は「確かめる」段だが POST。中身が読み取りだけと言い切れないので、送り直さない側に置く（次の周が10分後に来る）
  'sokuhime_check', 'sokuhime_set', 'sokuhime_del',
  // ★ 第1305便: 上位表示。★ 届いていれば回数が1つ減っている。返事が無くても押し直さない（二重に減らさない）
  'bump_set',
  // ★ 第1314便: エステ魂の集客ワンクリックアピール。★ 届いていれば回数が1つ減っている。押し直さない
  'esutama_appeal_set',
  'esutama_opt_set',   // ★ 第1799便: 相手の回数が減る（送り直さない）
  'esutama_post_set',  // ★ 第1811便: 投稿が1件増える（二度送ると2件載る。送り直さない）
  'esutama_post_img_up', 'esutama_post_img_crop',  // ★ 第1812便: エステ魂の一時置き場へ画像を上げる・切り抜く（送り直さない）
  // ★ 第1557便: セラピストの並び順。★ 届いていれば並びが変わっている。送り直さない
  'girls_sort', 'esutama_sort_save', 'zenkoku_sort_save',
  // ── エステ魂 ──
  'esutama_work_save',
  'esutama_cast_hide', 'esutama_cast_create',
  'esutama_cast_delete', 'zenkoku_girl_delete',
  'zenkoku_create_save', 'zenkoku_create_photo', 'zenkoku_photo_upload', 'zenkoku_photo_delete', 'zenkoku_profile_save',  // ★ 第2064便: 写真が替わる・消える（送り直さない）
   // ★ 第1865便: 人が1人増える・写真が1枚入る（送り直さない）  // ★ 第1864便: セラピストが消える（戻せない・送り直さない）
  'esutama_photo_tmp', 'esutama_photo_save',
  'esutama_edit_save',
  'esutama_diary_post',
  'esutama_note_delete',  // ★ 第2036便: 写メNote が1件消える（戻せない・送り直さない）
  'esutama_sokusera_start',
  // ── 全国エステランキング（第1769便）──
  'suguru_test_set',   // ★ 第2177便: 1マスに出勤を入れる（送り直さない。返事が無ければ、流れは止まる → 下の注意）
  'suguru_login',   // ★ 第2174便: 公式HP（すぐるくん）のログイン POST（もう一度は送らない）
  'zenkoku_login', 'zenkoku_day_save', 'zenkoku_wait_set',
  'ekimovie_delete', 'ekimovie_post',  // ★ 第1840便: 記事が消える・1件増える（送り直さない）
  'ekimag_post',  // ★ 第1844便: 会員にマガジンが1通届く（送り直さない）
  'cocomov_post', 'cocomov_delete',  // ★ 第1917便: ココアの記事が1件増える・消える（送り直さない）
  'ekirank_set',  // ★ 第1846便: 店舗メイン／ランキングの子が変わる（送り直さない）
  'vanilla_blog_post', 'vanilla_blog_delete',  // ★ 第1903便: 店長ブログが1本増える・1本消える（送り直さない）
  'job109_boost_push',  // ★ 第2073便: はじめての風俗アルバイトの上位表示（回数が1つ減る・送り直さない）
  'zenkoku_news_set', 'zenkoku_rec_set',  // ★ 第1831便: ニュースが1件増える・おすすめの月の回数が減る（送り直さない）
];

/** この段は、返事が無かったときに送り直してよいか。★ 知らない段は false（送り直さない）。 */
export function isRetrySafePurpose(purpose: string): boolean {
  return RETRY_SAFE_PURPOSES.includes(purpose);
}

/**
 * VPS が「返事が無かった」（status 0）と報告してきたとき、どうするか。
 *   'retry'      … 読むだけの段。まだ回数が残っている → 積み直す
 *   'give_up'    … 読むだけの段。回数を使い切った → 諦める（「接続に続けて失敗」）
 *   'stop_write' … 書き換える段 → 1回で打ち切る（「届いたか確認できませんでした」）
 */
export function noResponseAction(input: { purpose: string; attempts: number; maxAttempts: number }): 'retry' | 'give_up' | 'stop_write' {
  if (!isRetrySafePurpose(input.purpose)) return 'stop_write';
  return input.attempts >= input.maxAttempts ? 'give_up' : 'retry';
}

/**
 * VPS が掴んだまま戻らなかったジョブ（結果の報告が来ないまま期限が切れた）を、もう一度渡してよいか。
 *   ★ 送った直後に VPS が落ちた、という場合がある。書き換える段をもう一度渡すと二度送りになる。
 *   'resend'     … 読むだけの段 → 今までどおり渡す
 *   'stop_write' … 書き換える段 → 渡さずに打ち切る
 */
export function reLeaseAction(purpose: string): 'resend' | 'stop_write' {
  return isRetrySafePurpose(purpose) ? 'resend' : 'stop_write';
}

/** 「片づけ忘れ」の掃除を、引き取りのついでにやる間隔（分）。★ 毎分はやらない（DB への問い合わせを増やしすぎない） */
export const STUCK_SWEEP_EVERY_MIN = 5;

/** いまの「分」は、掃除をやる分か。 */
export function isStuckSweepMinute(nowMs: number): boolean {
  const m = new Date(nowMs).getUTCMinutes();
  return m % STUCK_SWEEP_EVERY_MIN === 0;
}
