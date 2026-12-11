// 中継（VPS の relay.sh）が引き取る順番の「先に回す段」（第2110便・2026-12-11・カッキーさん 案C）。
//
// ★ ふだんは積まれた順（created_at の古い順）。★ 出勤をサイトへ送る段（読む・保存・確かめる）だけ、ほかより先に引き取る。
//   オイルクエスト様「当日に出勤を足しても、サイトに出るのが遅い」。集客ブースト・写メ日記などの段の後ろに並ぶと、そのぶん遅れていた。
// ★ 1段目のログインは、どの流れも同じ名前（login など）なので見分けられない＝ここには入れない（今までどおり古い順）。
//   ログインのあとの段（出勤を読む → 保存 → 確かめる）が先に回る。
// ★ 純粋な値だけ。引き取りは app/lib/media/relayQueue.ts の leaseRelayJob。
export const RELAY_PRIORITY_PURPOSES: readonly string[] = [
  // 駅ちか
  'read_work', 'write_work', 'verify_work',
  // エステ魂
  'esutama_work_read', 'esutama_work_save', 'esutama_work_verify',
  // 全国エステランキング
  'zenkoku_day_read', 'zenkoku_day_save', 'zenkoku_day_verify',
];
