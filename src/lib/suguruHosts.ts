// 公式HP「すぐるくん」の管理画面を置いているドメインの表（第2173便・2026-12-22・カッキーさん）。★ 純粋なデータ。
//
// ★★★ すぐるくんは、お店ごとに管理画面のドメインが違う（https://<お店のドメイン>/admin/…）。
//   中継（relay）は「決まった宛先にしか投げない」のが守りなので、対応するお店のドメインを運営がここに1つずつ足す（案A・カッキーさんの決定）。
//   ★ 足すときは3か所を同時に：この表／src/lib/relayJob.ts の RELAY_ALLOWED_HOSTS／scripts/relay.sh の ALLOWED_HOSTS と ADMIN_ONLY_HOSTS。
//     そのあとカッキーさんが VPS の relay.sh を置き直す。そろっているかは check:relayhosts が見る。
//   ★ ここに無いドメインは、ID・パスワードの保存の時点で断る（保存の口を開ける便で入れる）。
// ★ このドメインへ投げてよいのは /admin/ で始まる場所だけ（公開ページや、ほかの場所へは投げない）。
// ★ 第2181便（2026-12-22）: h-weather.com（ジラフ様）を足した
export const SUGURU_HOSTS: readonly string[] = ['relaxation-spa-aillis.com', 'h-weather.com'];   // アイリス様（salon 3）・ジラフ様

/** すぐるくんのドメインへ投げてよい場所の頭 */
export const SUGURU_ADMIN_PATH_PREFIX = '/admin/';

/**
 * 店舗様が入れた「公式HPのアドレス」をドメインだけにする（https://・www 以外の前後・/admin 以下・空白を落とす）。
 * ★ 読めない形は空文字（＝保存させない）。★ 前方一致・後方一致では見ない（表との完全一致は呼ぶ側）。
 */
export function normalizeSuguruHost(input: string): string {
  const s = String(input ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '');
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(s) && s.length <= 100 ? s : '';
}

/** 表にあるドメインか（完全一致） */
export function isSuguruHost(host: string): boolean {
  return SUGURU_HOSTS.includes(host);
}
