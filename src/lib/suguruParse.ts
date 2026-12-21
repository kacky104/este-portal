// 公式HP「すぐるくん」の管理画面を読む（第2174便・2026-12-22・純粋関数）。
//
// ★ 実測（2026-12-22・アイリス様・App Ver-1.6.5）
//   ログイン前の /admin/ … <form action="/admin/admin/login" method="post"> token（隠し値・40文字）／id／password／login_req（送信ボタン）
//   セラピスト一覧 /admin/proto/cast_list … 1人 = 1行（ページ分けなし・110行）。列は
//     全て（チェック id_番号）／ID／表示／表示順／画像／名前と3サイズ（<em>名前</em>(年齢)…）／編集（cast_edit?id=番号 ほか）／最終更新日時
// ★ ここは読むだけ。相手を書き換える要求は作らない。

import { tagAttrs } from './zenkokuParse';

function decode(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function textOf(html: string): string {
  return decode(html.replace(/<[^>]*>/g, ' ')).replace(/[\s\u3000]+/g, ' ').trim();
}

/** 未ログインのときに出るログイン画面か（送信ボタン login_req とパスワード欄がある） */
export function looksLikeSuguruLoginPage(html: string): boolean {
  return /name=["']login_req["']/.test(html ?? '') && /name=["']password["']/.test(html ?? '');
}

export type SuguruLoginForm = {
  /** 隠し値 token */
  token: string;
  /** 送り先（同じドメインの /admin/ の下だけ。読めなければ既定の /admin/admin/login） */
  actionPath: string;
  /** 送信ボタンの値（ボタンの名前といっしょに送る） */
  submitValue: string;
};

export const SUGURU_LOGIN_PATH = '/admin/admin/login';

/** ログイン画面から、POST に要る隠し値を拾う。★ token が無ければ null（画面の作りが変わった） */
export function readSuguruLoginForm(html: string): SuguruLoginForm | null {
  const forms = (html ?? '').match(/<form\b[\s\S]*?<\/form>/gi) ?? [];
  const form = forms.find((f) => /name=["']login_req["']/.test(f) && /name=["']password["']/.test(f));
  if (!form) return null;
  const ins = (form.match(/<input\b[^>]*>/gi) ?? []).map(tagAttrs);
  const token = ins.find((x) => x.name === 'token')?.value ?? '';
  if (!token) return null;
  if (!ins.some((x) => x.name === 'id')) return null;
  const head = tagAttrs((form.match(/<form\b[^>]*>/i) ?? ['<form>'])[0]);
  // ★ 送り先は【場所だけ】使う（別のドメインが書いてあっても、そこへは投げない）。/admin/ の下でなければ既定の場所
  let actionPath = String(head.action ?? '').replace(/^https?:\/\/[^/]+/i, '').replace(/[?#].*$/, '');
  if (!/^\/admin\/[a-zA-Z0-9_\/-]+$/.test(actionPath) || actionPath.includes('//')) actionPath = SUGURU_LOGIN_PATH;
  const submitValue = ins.find((x) => x.name === 'login_req')?.value ?? '';
  return { token, actionPath, submitValue };
}

export type SuguruCast = { castId: string; name: string; hidden: boolean };

/**
 * セラピスト一覧を読む。★ 1人 = cast_edit?id=番号 のリンクがある行。
 *   名前は <em>…</em>。表示／非表示は3列目（「非」が入っていれば非表示）。
 *   ★ 名前が読めない行は入れない（warnings に残す）。同じ番号が2回出たら1回目だけ。
 */
export function parseSuguruCastList(html: string): { rows: SuguruCast[]; warnings: string[] } {
  const rows: SuguruCast[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  for (const tr of (html ?? '').match(/<tr\b[\s\S]*?<\/tr>/gi) ?? []) {
    const m = /cast_edit\?id=(\d+)/.exec(tr);
    if (!m) continue;
    const castId = m[1];
    if (seen.has(castId)) continue;
    seen.add(castId);
    const tds = tr.match(/<td\b[\s\S]*?<\/td>/gi) ?? [];
    const em = /<em\b[^>]*>([\s\S]*?)<\/em>/i.exec(tr);
    let name = em ? textOf(em[1]) : '';
    if (!name && tds.length >= 6) name = textOf(tds[5]).replace(/[\(（].*$/, '').trim();
    if (!name) { warnings.push('名前を読めない行（番号 ' + castId + '）'); continue; }
    const shown = tds.length >= 3 ? textOf(tds[2]) : '';
    if (tds.length < 3 || shown === '') warnings.push('表示・非表示を読めない行（番号 ' + castId + '）');
    rows.push({ castId, name, hidden: /非/.test(shown) });
  }
  return { rows, warnings };
}
