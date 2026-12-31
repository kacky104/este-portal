// 店舗の利用の停止（第2217便・2026-12-31・カッキーさん）。★ 純粋な型と文だけ（画面からもサーバーからも読む）。
//
// 運営が /admin の店舗編集から手で止める・戻す。自動では止めない。
//   ・'ops'   … 第1段階「操作を止める」（入金遅れ）。掲載はそのまま。
//               止めるもの＝マイページ・コネックエフ・フクエスCRM・予約の電話通知・（第2218便で）他サイトへの自動更新。
//               セラピストページ（/cast）は使えるまま（カッキーさん 12/31）。
//   ・'ended' … 第2段階「掲載を終了する」（契約終了）。第2219便で作る。
// ★ 運営本人・運営スタッフは、止めている店にも今までどおり入れる（中を確かめる・代わりに直すため）。
// ★ お店に出す文には理由（入金）を書かない（お店のスタッフも見る画面のため）。
// ★ 連絡先は代理店（IMC）の窓口（カッキーさん 12/31）。呼び名を変えるときはここだけ。

export type OpsStopLevel = 'ops' | 'ended';

export type OpsStop = { level: OpsStopLevel; stoppedAt: string };

export function isOpsStopLevel(v: unknown): v is OpsStopLevel {
  return v === 'ops' || v === 'ended';
}

/** 止めている店に出す連絡先の呼び名 */
export const OPS_STOP_CONTACT = 'ご契約の窓口（IMC）';

export const OPS_STOP_TITLE = 'ただいまご利用を停止しています';
export const OPS_STOP_BODY = `お心当たりのない場合は、${OPS_STOP_CONTACT}までご連絡ください。`;
/** 保存などをサーバーで断るときに返す1文 */
export const OPS_STOP_MESSAGE = `${OPS_STOP_TITLE}。${OPS_STOP_BODY}`;

/**
 * ★ 第2218便: 止めている店では、他サイトへの更新（各サイトを書き換える流れ・写メ日記の転送・今すぐ一括・ココアの投稿）を始めない。
 *   店舗様はコネックエフを開けないので、この文を見るのは運営（代わりに操作したとき）だけ。
 */
export const OPS_STOP_SEND_MESSAGE = '運営がこの店舗の利用を止めているため、各サイトへの更新を止めています（/admin の店舗編集「利用の停止」で元に戻せます）。';

/** /admin に出す段階の名前 */
export function opsStopLevelLabel(level: OpsStopLevel): string {
  return level === 'ended' ? '掲載終了' : '操作を停止中';
}
