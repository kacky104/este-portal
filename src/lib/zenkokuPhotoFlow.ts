// 全国エステランキングの写真を差し替える段（第2064便・2026-12-01・カッキーさん・オイルクエスト様 ひかるさん）。
//   コネックエフで写真を変えても、全国エステランキングは登録したときの写真のままだった（写真を送るのは新規登録のときだけ）。
//
// ★★ 相手の画面（12/01・ひかるさんの編集ページを読むだけで確かめた）:
//   編集ページ GET  /shop/image/girl/upload/detail/<番号>/
//     写真      POST /shop/girl_image/change_file/<番号>/（multipart）file[1]〜file[3]。★ 写真の入っている枠にも入力欄がある（＝同じ枠に送れば差し替え）
//     枠の削除  POST /shop/image/girl/upload/file/delete/<番号>/<枠>/（_method=POST）。★ 写真の入っている枠にだけある
//     画像      <img src="/uploads/girl-….jpg">（枠の順）
//
//   login →（ctx.zenkokuPhotos）
//     zenkoku_photo_read    GET  編集ページ … 入っている枠と、今の画像の名前
//     zenkoku_photo_upload  POST 写真1枚（枠1から順に上書き）… ★ 送り直さない
//     zenkoku_photo_delete  POST 余った枠を消す（新しい写真が前より少ないとき・大きい枠から）… ★ 送り直さない
//     zenkoku_photo_verify  GET  編集ページ … 画像が替わったかを確かめる → 次の方へ（同じログインのまま）
//     ★ 第2066便: 編集ページを読んだあと、プロフィール（年齢・身長・サイズ・カップ）が違えば zenkoku_profile_save（POST・名前／コメント／SNS は今の値のまま）
//   ★ 記録は event='edit_girl'（写真・プロフィールそれぞれ1行）。

import type { FlowAudit, FlowOutcome, RelayFlowContext } from './relayFlow';
import { mergeCookies } from './relayJob';
import { relayFileUrl } from './relayMultipart';
import { RELAY_USER_AGENT } from './relayUserAgent';
import { ZENKOKU_ORIGIN } from './zenkokuRequests';
import { buildZenkokuDetailGet, buildZenkokuPhotoUpload, zenkokuGirlDetailUrl, ZENKOKU_PHOTO_MAX } from './zenkokuGirlCreate';

type Input = { status: number; headers: Record<string, string | string[]>; body: string };
/** ★ 第2066便: プロフィール（年齢・身長・スリーサイズ・カップ）。空の項目は触らない（全国の今の値のまま） */
export type ZenkokuProfileValues = { age: string; tall: string; bust: string; waist: string; hip: string; cup: string };
/** photos が空＝写真は送らない。values があればプロフィールを見比べて、違えば保存する */
export type ZenkokuPhotoItem = { therapistId: number; gid: string; name: string; photos: Array<{ bucket: string; path: string }>; values?: ZenkokuProfileValues };
export type ZenkokuPhotosCtx = {
  items: ZenkokuPhotoItem[];
  /** いま何人目か */
  i: number;
  /** 何枚目まで送ったか */
  at?: number;
  /** 編集ページを読んだときの画像の名前・写真が入っていた枠 */
  before?: string[];
  filled?: number[];
  /** これから消す枠（大きい順） */
  dels?: number[];
  /** 送れなかった枚数（応答が 400 以上） */
  ng?: number;
  /** ★ 第2066便: プロフィールを保存した（変えた項目の名前）・保存の応答 */
  prof?: string[];
  profStatus?: number;
};

const PROF_KEYS: Array<[keyof ZenkokuProfileValues, string]> = [['age', '年齢'], ['tall', '身長'], ['bust', 'B'], ['waist', 'W'], ['hip', 'H'], ['cup', 'カップ']];
const decHtml = (x: string) => x.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/** ★ 第2066便: 編集ページのプロフィールのフォーム（nickname を持つフォーム）の今の値を、並びのまま */
export function readZenkokuEditForm(html: string, gid: string): { action: string; fields: Array<[string, string]> } | null {
  const forms = String(html ?? '').match(/<form\b[\s\S]*?<\/form>/gi) ?? [];
  const f = forms.find((x) => /name=["']nickname["']/.test(x));
  if (!f) return null;
  const action = /action=["']([^"']+)["']/i.exec(f)?.[1] ?? '';
  if (action !== '/shop/image/girl/upload/detail/' + gid + '/') return null;
  const fields: Array<[string, string]> = [];
  const re = /<(input|textarea|select)\b([^>]*)>([\s\S]*?<\/\1>)?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(f)) !== null) {
    const tag = m[1].toLowerCase();
    const attrs = m[2];
    const name = /\bname=["']([^"']+)["']/i.exec(attrs)?.[1];
    if (!name) continue;
    const type = (/\btype=["']?([a-z]+)/i.exec(attrs)?.[1] ?? '').toLowerCase();
    if (tag === 'input' && ['submit', 'button', 'file', 'image', 'reset'].includes(type)) continue;
    if (tag === 'input' && (type === 'checkbox' || type === 'radio') && !/\bchecked\b/i.test(attrs)) continue;
    let val = '';
    if (tag === 'input') val = decHtml(/\bvalue=["']([^"']*)["']/i.exec(attrs)?.[1] ?? '');
    else if (tag === 'textarea') val = decHtml((m[3] ?? '').replace(/<\/textarea>$/i, ''));
    else {
      const body = m[3] ?? '';
      const sel = /<option\b[^>]*\bselected\b[^>]*>/i.exec(body)?.[0] ?? '';
      val = decHtml(/\bvalue=["']([^"']*)["']/i.exec(sel)?.[1] ?? '');
    }
    fields.push([name, val]);
  }
  if (!fields.some(([k]) => k === 'nickname')) return null;
  return { action, fields };
}

/** 変えたい項目（コネックエフに値があり、全国と違うもの） */
export function zenkokuProfileDiff(fields: Array<[string, string]>, v: ZenkokuProfileValues, cups: string[]): Array<keyof ZenkokuProfileValues> {
  const now = new Map(fields);
  const out: Array<keyof ZenkokuProfileValues> = [];
  for (const [k] of PROF_KEYS) {
    const want = String(v[k] ?? '').trim();
    if (!want) continue;
    if (k === 'cup' && !cups.includes(want)) continue;
    if (k !== 'cup' && !/^\d{1,3}$/.test(want)) continue;
    if (String(now.get(k) ?? '').trim() !== want) out.push(k);
  }
  return out;
}
const cupsOf = (html: string) => {
  const sel = /<select\b[^>]*name=["']cup["'][^>]*>([\s\S]*?)<\/select>/i.exec(String(html ?? ''))?.[1] ?? '';
  return [...sel.matchAll(/<option\b[^>]*value=["']([^"']*)["']/gi)].map((m) => decHtml(m[1]));
};

export function buildZenkokuProfileSave(cookie: string, gid: string, fields: Array<[string, string]>, v: ZenkokuProfileValues, keys: Array<keyof ZenkokuProfileValues>) {
  if (!cookie) throw new Error('Cookie が無いまま保存しない');
  if (!/^\d{1,12}$/.test(gid)) throw new Error('番号の形が違います');
  const set = new Set<string>(keys);
  const parts = fields.map(([k, val]) => [k, set.has(k) ? String(v[k as keyof ZenkokuProfileValues] ?? '').trim() : val] as [string, string]);
  return {
    method: 'POST' as const,
    url: zenkokuGirlDetailUrl(gid),
    headers: {
      'user-agent': RELAY_USER_AGENT, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'accept-language': 'ja,en-US;q=0.9,en;q=0.8',
      referer: zenkokuGirlDetailUrl(gid), cookie, origin: ZENKOKU_ORIGIN, 'content-type': 'application/x-www-form-urlencoded', expect: '',
    },
    body: parts.map(([k, val]) => encodeURIComponent(k) + '=' + encodeURIComponent(val)).join('&'),
  };
}

const cookieOf = (input: Input, ctx: RelayFlowContext) => mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined) || ctx.cookie;
const locationOf = (input: Input) => { const v = input.headers['location']; return Array.isArray(v) ? String(v[0] ?? '') : String(v ?? ''); };
const loggedOut = (input: Input) => (input.status >= 300 && input.status < 400 && /\/login\/?(\?|$)/.test(locationOf(input)))
  || (input.status === 200 && /<form[^>]+action=["'][^"']*\/login\/?["']/i.test(input.body) && !/change_file|name=["']nickname["']/.test(input.body));

/** 編集ページの、写真の入っている枠（削除のフォームがある枠） */
export function zenkokuFilledPhotoSlots(html: string, gid: string): number[] {
  const re = new RegExp('/shop/image/girl/upload/file/delete/' + gid + '/(\\d)/', 'g');
  return [...new Set([...String(html ?? '').matchAll(re)].map((m) => Number(m[1])))].filter((n) => n >= 1 && n <= ZENKOKU_PHOTO_MAX).sort((a, b) => a - b);
}
/** 編集ページの写真の名前（/uploads/girl-….jpg・出てくる順） */
export function zenkokuPhotoNames(html: string): string[] {
  const out: string[] = [];
  for (const m of String(html ?? '').matchAll(/<img\b[^>]*src=["']([^"'?]*\/uploads\/girl-[^"'?]+)/gi)) {
    const n = m[1].split('/').pop() ?? '';
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

export function buildZenkokuPhotoDelete(cookie: string, gid: string, slot: number) {
  if (!cookie) throw new Error('Cookie が無いまま消さない');
  if (!/^\d{1,12}$/.test(gid)) throw new Error('番号の形が違います');
  if (!Number.isInteger(slot) || slot < 1 || slot > ZENKOKU_PHOTO_MAX) throw new Error('写真の枠は1〜3');
  return {
    method: 'POST' as const,
    url: ZENKOKU_ORIGIN + '/shop/image/girl/upload/file/delete/' + gid + '/' + slot + '/',
    headers: {
      'user-agent': RELAY_USER_AGENT, accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'accept-language': 'ja,en-US;q=0.9,en;q=0.8',
      referer: zenkokuGirlDetailUrl(gid), cookie, origin: ZENKOKU_ORIGIN, 'content-type': 'application/x-www-form-urlencoded', expect: '',
    },
    body: '_method=POST',
  };
}

const cur = (ctx: RelayFlowContext): ZenkokuPhotoItem | null => {
  const z = ctx.zenkokuPhotos;
  return z ? (z.items[z.i] ?? null) : null;
};
const withZ = (ctx: RelayFlowContext, cookie: string, z: ZenkokuPhotosCtx): RelayFlowContext => ({ ...ctx, cookie, zenkokuPhotos: z });

function audit(ctx: RelayFlowContext, outcome: 'ok' | 'failed', summary: string, extra: Record<string, string | number | null> = {}): FlowAudit {
  const it = cur(ctx);
  return { event: 'edit_girl', outcome, summary, detail: { therapistId: it?.therapistId ?? null, castId: it?.gid ?? null, site: 'zenkoku', flowId: ctx.flowId, ...extra } };
}

/** 次の方へ（同じログインのまま）。★ 居なければ終わり */
function nextItem(ctx: RelayFlowContext, cookie: string, audits: FlowAudit[], note: string): FlowOutcome {
  const z = ctx.zenkokuPhotos!;
  const i = z.i + 1;
  const it = z.items[i];
  if (!it) return { kind: 'done', audits, note: note + ' → 全員終わった（' + z.items.length + '名）' };
  return readStep(withZ(ctx, cookie, { items: z.items, i }), cookie, audits, note + ' → 次の方（' + it.name + 'さん）');
}

function readStep(ctx: RelayFlowContext, cookie: string, audits: FlowAudit[], note: string): FlowOutcome {
  const it = cur(ctx)!;
  const r = buildZenkokuDetailGet(cookie, it.gid);
  return { kind: 'next', next: { purpose: 'zenkoku_photo_read', method: r.method, url: r.url, headers: r.headers, body: '', context: { ...ctx, cookie } }, audits, note: note + ' → ' + it.name + 'さんの編集ページを読む' };
}

export function zenkokuPhotoFirstStep(ctx: RelayFlowContext, cookie: string): FlowOutcome {
  const z = ctx.zenkokuPhotos;
  if (!z || z.items.length === 0) return { kind: 'stop', audits: [], note: '差し替える方がいない' };
  return readStep(withZ(ctx, cookie, { items: z.items, i: 0 }), cookie, [], '全国エステランキングにログインした');
}

/** 写真を枠1から順に送る → 余った枠を消す → 確かめる */
function sendStep(ctx: RelayFlowContext, cookie: string, audits: FlowAudit[], note: string): FlowOutcome {
  const z = ctx.zenkokuPhotos!;
  const it = cur(ctx)!;
  const at = z.at ?? 0;
  const want = Math.min(ZENKOKU_PHOTO_MAX, it.photos.length);
  if (at < want) {
    let req;
    try { req = buildZenkokuPhotoUpload(cookie, it.gid, at + 1, relayFileUrl(it.photos[at].bucket, it.photos[at].path, 'jpeg')); }
    catch (e) { return nextItem(ctx, cookie, [...audits, audit(ctx, 'failed', it.name + 'さんの写真を全国エステランキングへ送れませんでした（' + (e as Error).message.slice(0, 40) + '）', { reason: 'build_failed' })], note); }
    return { kind: 'next', next: { purpose: 'zenkoku_photo_upload', method: req.method, url: req.url, headers: req.headers, body: '', multipart: req.multipart, context: withZ(ctx, cookie, { ...z, at: at + 1 }) }, audits, note: note + ' → 写真' + (at + 1) + '枚目を枠' + (at + 1) + 'へ' };
  }
  const dels = z.dels ?? [];
  if (dels.length > 0) {
    const [slot, ...rest] = dels;
    const req = buildZenkokuPhotoDelete(cookie, it.gid, slot);
    return { kind: 'next', next: { purpose: 'zenkoku_photo_delete', method: req.method, url: req.url, headers: req.headers, body: req.body, context: withZ(ctx, cookie, { ...z, dels: rest }) }, audits, note: note + ' → 余った枠' + slot + 'を消す' };
  }
  const r = buildZenkokuDetailGet(cookie, it.gid);
  return { kind: 'next', next: { purpose: 'zenkoku_photo_verify', method: r.method, url: r.url, headers: r.headers, body: '', context: { ...ctx, cookie } }, audits, note: note + ' → 編集ページで確かめる' };
}

export function afterZenkokuPhotoRead(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const cookie = cookieOf(input, ctx);
  if (loggedOut(input)) return { kind: 'stop', audits: [{ event: 'login', outcome: 'failed', summary: '全国エステランキングにログインできませんでした。ログイン名・パスワードをご確認ください', detail: { httpStatus: input.status, reason: 'rejected', stage: 'photo_read', flowId: ctx.flowId } }], note: '編集ページでログイン画面に戻された' };
  const z = ctx.zenkokuPhotos!;
  const it = cur(ctx)!;
  if (input.status >= 400 || !/change_file/.test(input.body)) {
    return nextItem(ctx, cookie, [audit(ctx, 'failed', it.name + 'さんの全国エステランキングの編集ページを開けませんでした（写真は変えていません）', { httpStatus: input.status, reason: 'detail_unreadable' })], '編集ページを読めなかった');
  }
  const filled = zenkokuFilledPhotoSlots(input.body, it.gid);
  const want = Math.min(ZENKOKU_PHOTO_MAX, it.photos.length);
  const dels = want > 0 ? filled.filter((n) => n > want).sort((a, b) => b - a) : [];
  const nz: ZenkokuPhotosCtx = { ...z, at: 0, before: zenkokuPhotoNames(input.body), filled, dels, ng: 0, prof: undefined, profStatus: undefined };
  let profAudit: FlowAudit | null = null;
  // ★ 第2066便: プロフィール（年齢・身長・サイズ・カップ）が違えば、先に保存する（名前・コメント・SNS は今の値のまま送る）
  if (it.values) {
    const form = readZenkokuEditForm(input.body, it.gid);
    const keys = form ? zenkokuProfileDiff(form.fields, it.values, cupsOf(input.body)) : [];
    if (form && keys.length > 0) {
      const req = buildZenkokuProfileSave(cookie, it.gid, form.fields, it.values, keys);
      return { kind: 'next', next: { purpose: 'zenkoku_profile_save', method: req.method, url: req.url, headers: req.headers, body: req.body, context: withZ(ctx, cookie, { ...nz, prof: keys.map((k) => PROF_KEYS.find(([x]) => x === k)![1]) }) }, audits: [], note: it.name + 'さんのプロフィール（' + keys.join('・') + '）を保存する' };
    }
    // ★ 第2067便: 送らなかった理由も残す（のぞみさんで、プロフィールの行が出ず理由が分からなかった）
    profAudit = form
      ? audit(ctx, 'ok', it.name + 'さんのプロフィールは全国エステランキングと同じでした（変えていません）', { kind: 'profile', reason: 'same', sent: Object.values(it.values).filter(Boolean).length })
      : audit(ctx, 'failed', it.name + 'さんのプロフィールを送れませんでした（全国エステランキングの編集フォームを読み取れませんでした）', { kind: 'profile', reason: 'form_unreadable' });
  }
  const pre = profAudit ? [profAudit] : [];
  if (want === 0) {
    return nextItem(ctx, cookie, it.values ? pre : [audit(ctx, 'failed', it.name + 'さんはコネックエフに写真が無いため、全国エステランキングの写真は変えていません', { reason: 'no_photos' })], it.values ? 'プロフィールは同じだった' : '写真が無い');
  }
  return sendStep(withZ(ctx, cookie, nz), cookie, pre, '入っている枠 ' + (filled.join('・') || 'なし'));
}

/** ★ 第2066便: プロフィールを保存した → 写真へ（無ければ確かめへ） */
export function afterZenkokuProfileSave(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const cookie = cookieOf(input, ctx);
  const z = ctx.zenkokuPhotos!;
  return sendStep(withZ(ctx, cookie, { ...z, profStatus: input.status }), cookie, [], 'プロフィールを保存した（' + input.status + '）');
}

export function afterZenkokuPhotoUpload(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const cookie = cookieOf(input, ctx);
  const z = ctx.zenkokuPhotos!;
  const ng = (z.ng ?? 0) + (input.status >= 400 ? 1 : 0);
  return sendStep(withZ(ctx, cookie, { ...z, ng }), cookie, [], '写真を送った（' + input.status + '）');
}

export function afterZenkokuPhotoDelete(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const cookie = cookieOf(input, ctx);
  return sendStep({ ...ctx, cookie }, cookie, [], '枠を消した（' + input.status + '）');
}

export function afterZenkokuPhotoVerify(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const cookie = cookieOf(input, ctx);
  const z = ctx.zenkokuPhotos!;
  const it = cur(ctx)!;
  const want = Math.min(ZENKOKU_PHOTO_MAX, it.photos.length);
  const after = input.status < 400 ? zenkokuPhotoNames(input.body) : [];
  const before = new Set(z.before ?? []);
  const fresh = after.filter((n) => !before.has(n)).length;
  const ok = input.status < 400 && fresh >= want;
  // ★ 第2066便: プロフィールを保存したときは、その結果も1行
  const pa: FlowAudit[] = [];
  if (z.prof && z.prof.length > 0 && it.values) {
    const form = input.status < 400 ? readZenkokuEditForm(input.body, it.gid) : null;
    const left = form ? zenkokuProfileDiff(form.fields, it.values, cupsOf(input.body)) : null;
    pa.push(left && left.length === 0
      ? audit(ctx, 'ok', it.name + 'さんのプロフィール（' + z.prof.join('・') + '）を全国エステランキングで更新しました', { kind: 'profile' })
      : audit(ctx, 'failed', it.name + 'さんのプロフィール（' + z.prof.join('・') + '）を全国エステランキングへ送りましたが、反映を確かめられませんでした（全国の画面をご確認ください）', { kind: 'profile', httpStatus: z.profStatus ?? null, reason: 'profile_not_saved' }));
  }
  if (want === 0) return nextItem(ctx, cookie, pa, 'プロフィールを確かめた');
  const a = ok
    ? audit(ctx, 'ok', it.name + 'さんの写真を全国エステランキングで差し替えました（' + want + '枚）', { photos: want })
    : audit(ctx, 'failed',
      input.status >= 400
        ? it.name + 'さんの写真を送りましたが、全国エステランキングの編集ページで確かめられませんでした（全国の画面をご確認ください）'
        : it.name + 'さんの写真を全国エステランキングへ送りましたが、' + (fresh === 0 ? '写真が替わっていませんでした' : '替わったのは ' + fresh + '／' + want + '枚でした') + '（全国の画面をご確認ください）',
      { httpStatus: input.status, reason: 'not_replaced', fresh, want, ng: z.ng ?? 0, after: after.length });
  return nextItem(ctx, cookie, [...pa, a], '確かめた（新しい写真 ' + fresh + '／' + want + '）');
}
