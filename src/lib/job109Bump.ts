// はじめての風俗アルバイト（www.fuzoku-job109.com・求人サイト）の上位表示ボタン（第2073便・2026-12-02・カッキーさん）。
// ★ 純粋関数だけ。通信も DB も触らない。
//
// ★★ ベンリーの「はじめての風俗アルバイト（上位表示）」をコネックエフへ移す（コネクト様の依頼）。
//
// ★★★ 相手の作り（2026-12-02 コネクト様の管理画面で確かめた・読むだけ・ボタンは押していない）:
//   ログイン      POST https://www.fuzoku-job109.com/admin/login（urlencoded）mail・password・step=2（送信ボタン）。隠し値なし
//                 ★ ログインの状態は Cookie（PHP のセッション）が持つ
//   上位表示画面  GET  /admin/shop/boost
//                 <div class="boost_count"> あと <span class="count">1</span> 回 </div>
//                 <span class="time">2026月12月02日 00時01分</span>（前回の操作時間・「月」は相手の表記のまま）
//                 押せるとき: <a id="updateButton" …> 上位表示を実行 </a>（押せないときは「上位表示できません」）
//                 押す先はページの JS: location.href = '/admin/shop/boost/updateKyuboTime?mode=boost&id=<店舗番号>'
//                 ★ 2つ目の箱は「質問箱特典の上位表示可能数」（mode=question）。★ ここでは押さない
//   決まり        回数は午前0時に戻る。押したあと10分は押せない（相手の画面の注意書き）

import { RELAY_USER_AGENT } from './relayUserAgent';
import { zenkokuBusinessMin, zenkokuLastReset, zenkokuMinLabel } from './zenkokuOption';

export type RelayRequest = { method: 'GET' | 'POST'; url: string; headers: Record<string, string>; body: string };

export const JOB109_HOST = 'www.fuzoku-job109.com';
export const JOB109_ORIGIN = 'https://' + JOB109_HOST;
export const JOB109_LOGIN_URL = JOB109_ORIGIN + '/admin/login';
export const JOB109_BOOST_URL = JOB109_ORIGIN + '/admin/shop/boost';
export const JOB109_TOP_URL = JOB109_ORIGIN + '/admin/shop';
/** ★ 1日の時刻の上限（相手の回数は少ないので、多すぎる時刻は要らない） */
export const JOB109_BUMP_TIMES_MAX = 24;

// ── 時刻（朝6時はじまりの分。バニラ店長ブログ・全国エステランキングと同じ物差し）──
export const job109MinLabel = zenkokuMinLabel;

export function sanitizeJob109Times(v: unknown): number[] {
  const list = (Array.isArray(v) ? v : []).map(Number).filter((t) => Number.isInteger(t) && t >= 360 && t < 1800);
  return [...new Set(list)].sort((a, b) => a - b).slice(0, JOB109_BUMP_TIMES_MAX);
}

/**
 * ★ いま押すか。いちばん近い過去の予定時刻（今日の・朝6時はじまり）を出し、その時刻より後にまだ押していなければ押す。
 *   ★ 始めた時刻（readAt）がその予定時刻より後なら、30分は始め直さない（二重に押さない）
 *   ★ 60分より遅れた予定はあきらめる（次の時刻を待つ）
 */
export function shouldRunJob109Bump(args: {
  timesMin: number[]; now: Date; state: { lastAt: string | null; readAt: string | null };
}): { run: boolean; reason: string; dueAt: string | null } {
  const times = sanitizeJob109Times(args.timesMin);
  if (times.length === 0) return { run: false, reason: 'no_times', dueAt: null };
  const b = zenkokuBusinessMin(args.now);
  let t = -1;
  for (const x of times) if (x <= b) t = x;
  if (t < 0) return { run: false, reason: 'before_first_time', dueAt: null };
  const dueMs = zenkokuLastReset(args.now).getTime() + (t - 360) * 60000;
  const dueAt = new Date(dueMs).toISOString();
  const { lastAt, readAt } = args.state;
  if (lastAt && Date.parse(lastAt) >= dueMs - 60000) return { run: false, reason: 'done_for_time', dueAt };
  if (readAt && Date.parse(readAt) >= dueMs - 60000 && args.now.getTime() - Date.parse(readAt) < 30 * 60000) return { run: false, reason: 'recent_read', dueAt };
  if (args.now.getTime() - dueMs > 60 * 60000) return { run: false, reason: 'too_late', dueAt };
  return { run: true, reason: 'ok', dueAt };
}

// ── 要求 ──
function baseHeaders(): Record<string, string> {
  return { 'user-agent': RELAY_USER_AGENT, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'accept-language': 'ja,en-US;q=0.9,en;q=0.8' };
}

/** ★ 認証情報が入る。★ 組むのは DB 側（app/lib/media/relayFlow.ts の firstStep）だけ */
export function buildJob109LoginRequest(cred: { loginId: string; password: string }): RelayRequest {
  if (!cred.loginId || !cred.password) throw new Error('メールアドレスかパスワードが空');
  const body = [['mail', cred.loginId], ['password', cred.password], ['step', '2']]
    .map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
  return {
    method: 'POST', url: JOB109_LOGIN_URL,
    headers: { ...baseHeaders(), 'content-type': 'application/x-www-form-urlencoded', origin: JOB109_ORIGIN, referer: JOB109_LOGIN_URL },
    body,
  };
}

export function buildJob109BoostPageRequest(cookie: string, referer?: string): RelayRequest {
  return { method: 'GET', url: JOB109_BOOST_URL, headers: { ...baseHeaders(), referer: referer ?? JOB109_TOP_URL, ...(cookie ? { cookie } : {}) }, body: '' };
}

/** ★★ これが相手の回数を1つ減らす（押す）。★ 店舗番号は上位表示の画面から読んだものだけ */
export function buildJob109BoostPushRequest(cookie: string, shopId: string): RelayRequest {
  if (!/^\d{1,10}$/.test(shopId)) throw new Error('店舗番号の形が違う');
  return {
    method: 'GET', url: JOB109_BOOST_URL + '/updateKyuboTime?mode=boost&id=' + shopId,
    headers: { ...baseHeaders(), referer: JOB109_BOOST_URL, ...(cookie ? { cookie } : {}) }, body: '',
  };
}

// ── 画面を読む ──

/** ログイン画面か（メールアドレスとパスワードの欄がある） */
export function looksLikeJob109LoginPage(html: string): boolean {
  const src = String(html ?? '');
  return /name=["']?mail["'\s>]/i.test(src) && /type=["']?password["'\s>]/i.test(src);
}

export type Job109BoostPage = {
  /** 本日の上位表示可能数（あと◯回） */
  remaining: number;
  /** 前回の操作時間（相手の表記のまま。無ければ空） */
  lastTime: string;
  /** 「上位表示を実行」が押せる形で出ているか（押したあと10分・回数0 のときは出ない） */
  canPush: boolean;
  /** 押す先の店舗番号 */
  shopId: string | null;
};

/** 上位表示の画面を読む。★ 形が違えば null */
export function parseJob109BoostPage(html: string): Job109BoostPage | null {
  const src = String(html ?? '');
  const i = src.indexOf('本日の上位表示可能数');
  if (i < 0) return null;
  // ★ 最初の箱（本日の上位表示可能数）だけを見る。2つ目の箱（質問箱特典）の数を取り違えない
  const j = src.indexOf('質問箱特典', i);
  const box = src.slice(i, j > i ? j : i + 3000);
  const m = /class=["'][^"']*\bcount\b[^"']*["'][^>]*>\s*(\d{1,4})\s*</i.exec(box);
  if (!m) return null;
  const time = /class=["'][^"']*\btime\b[^"']*["'][^>]*>([^<]{0,60})</i.exec(box)?.[1]?.replace(/\s+/g, ' ').trim() ?? '';
  const canPush = /id=["']updateButton["']/i.test(box) && /上位表示を実行/.test(box);
  const shopId = /updateKyuboTime\?mode=boost&(?:amp;)?id=(\d{1,10})/.exec(src)?.[1] ?? null;
  return { remaining: Number(m[1]), lastTime: time, canPush, shopId };
}

// ── 結果の言い方（コネックエフの画面）──
export function job109OutcomeText(o: string | null): string {
  if (!o) return '—';
  if (o === 'ok_unverified') return '押しましたが、回数が減ったことを確かめられませんでした';
  if (o.startsWith('ok')) {
    const n = /remaining=(\d+)/.exec(o)?.[1];
    return '上位表示しました' + (n !== undefined ? `（本日の残り${n}回）` : '');
  }
  if (o === 'no_remaining') return '本日の残り回数がないため、押しませんでした';
  if (o === 'cooldown') return '前に押してから10分たっていないため、押しませんでした';
  if (o === 'login') return 'ログインできませんでした（ID・パスワードをご確認ください）';
  if (o.startsWith('error')) return 'うまくいきませんでした（' + o.replace(/^error:\s*/, '') + '）';
  return o;
}
