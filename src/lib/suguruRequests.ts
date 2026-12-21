// 公式HP「すぐるくん」へ投げる要求の組み立て（第2174便・2026-12-22・純粋関数）。
//
// ★ 中継の作りはほかのサイトと同じ（[Vercel] 要求を組む → [VPS] 中身を理解せず投げる → [Vercel] 応答を読む）。
// ★★ 宛先はお店ごとのドメイン。lib/suguruHosts.ts の表にあるドメインの /admin/ の下にしか投げない（ここでも見る・中継でも見る）。
// ★★★ この便のファイルに、相手を書き換える要求は無い（ログインと、セラピスト一覧を読むだけ）。

import { RELAY_USER_AGENT } from './relayUserAgent';
import { isSuguruHost, SUGURU_ADMIN_PATH_PREFIX } from './suguruHosts';
import type { SuguruLoginForm } from './suguruParse';

export type RelayRequest = { method: 'GET' | 'POST'; url: string; headers: Record<string, string>; body: string };

/** ログイン前に開く場所（ログイン画面が出る） */
export const SUGURU_LOGIN_PAGE_PATH = '/admin/';
/** 出勤（今日から7日分・全員）。★ 読むだけ（第2176便） */
export const SUGURU_SCHEDULE_PATH = '/admin/proto/cast_sch';
/** セラピスト一覧（名前と番号・表示/非表示）。★ 読むだけ */
export const SUGURU_CAST_LIST_PATH = '/admin/proto/cast_list';

/** https://<ドメイン><場所>。★ 表に無いドメイン・/admin/ の外は組まない */
export function suguruUrl(host: string, path: string): string {
  if (!isSuguruHost(host)) throw new Error('対応していない公式HPのドメイン: ' + String(host).slice(0, 80));
  if (!path.startsWith(SUGURU_ADMIN_PATH_PREFIX) || path.includes('..') || path.includes('//')) throw new Error('管理画面の外の場所: ' + path.slice(0, 80));
  return 'https://' + host + path;
}

function baseHeaders(): Record<string, string> {
  return {
    'user-agent': RELAY_USER_AGENT,
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'accept-language': 'ja,en-US;q=0.9,en;q=0.8',
  };
}

export function buildSuguruLoginPageRequest(host: string): RelayRequest {
  return { method: 'GET', url: suguruUrl(host, SUGURU_LOGIN_PAGE_PATH), headers: baseHeaders(), body: '' };
}

/** ★ 認証情報が入る。★ 組むのは DB 側（app/lib/media/relayFlow.ts）だけ */
export function buildSuguruLoginRequest(host: string, cred: { loginId: string; password: string }, form: SuguruLoginForm, cookie: string): RelayRequest {
  if (!cred.loginId || !cred.password) throw new Error('ユーザー名かパスワードが空');
  const parts: Array<[string, string]> = [
    ['token', form.token],
    ['id', cred.loginId],
    ['password', cred.password],
    ['login_req', form.submitValue],
  ];
  const origin = 'https://' + host;
  return {
    method: 'POST',
    url: suguruUrl(host, form.actionPath),
    headers: {
      ...baseHeaders(),
      'content-type': 'application/x-www-form-urlencoded',
      origin,
      referer: suguruUrl(host, SUGURU_LOGIN_PAGE_PATH),
      ...(cookie ? { cookie } : {}),
    },
    body: parts.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&'),
  };
}

export function buildSuguruCastListRequest(host: string, cookie: string): RelayRequest {
  if (!cookie) throw new Error('Cookie が無いまま一覧を読みに行かない');
  return { method: 'GET', url: suguruUrl(host, SUGURU_CAST_LIST_PATH), headers: { ...baseHeaders(), referer: suguruUrl(host, SUGURU_LOGIN_PAGE_PATH), cookie }, body: '' };
}

/** ★ 第2176便: 出勤の画面（今日から7日分）を読む。★ 約3MB ある（110人ぶん）ので、1回の流れで読むのは1回だけ */
export function buildSuguruScheduleRequest(host: string, cookie: string): RelayRequest {
  if (!cookie) throw new Error('Cookie が無いまま出勤を読みに行かない');
  return { method: 'GET', url: suguruUrl(host, SUGURU_SCHEDULE_PATH), headers: { ...baseHeaders(), referer: suguruUrl(host, SUGURU_CAST_LIST_PATH), cookie }, body: '' };
}
