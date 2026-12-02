// はじめての風俗アルバイト（www.fuzoku-job109.com）の段（第2073便・2026-12-02）。relayFlow.ts の advanceFlow から呼ばれる。
// ★ 判断と要求は lib/job109Bump.ts（純粋関数）
//
//   job109_login（POST /admin/login・認証情報は DB 側が入れる）→ job109_boost_read（GET 上位表示の画面）
//     接続テスト:   上位表示の画面が読めたら終わり（読めた＝ログインできた）
//     上位表示:     残りが0・押せない（10分以内）なら押さずに終わり
//                   → job109_boost_push（GET updateKyuboTime・★ ここで相手の回数が1つ減る）
//                   → job109_boost_verify（GET 上位表示の画面・回数か前回の操作時間が変わったかで確かめる）
//   ★ 相手を書き換えるのは job109_boost_push だけ（送り直さない・lib/relayRetry.ts）
//   ★ 結果は outcome.job109Bump に入れて返す。表（conecf_job109_bump）に書くのは呼び出し側（app/lib/media/relayFlow.ts）

import type { FlowAudit, FlowOutcome, RelayFlowContext } from './relayFlow';
import { mergeCookies } from './relayJob';
import {
  buildJob109BoostPageRequest, buildJob109BoostPushRequest, looksLikeJob109LoginPage, parseJob109BoostPage,
  JOB109_BOOST_URL, JOB109_LOGIN_URL,
} from './job109Bump';

type Input = { status: number; headers: Record<string, string | string[]>; body: string };

const cookieOf = (input: Input, ctx: RelayFlowContext) => mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined) || ctx.cookie;
const locationOf = (input: Input) => { const v = input.headers['location']; return Array.isArray(v) ? String(v[0] ?? '') : String(v ?? ''); };
const isRedirect = (input: Input) => input.status >= 300 && input.status < 400;

/** ログインが切れている（ログイン画面が返った／ログイン画面へ戻された） */
function loginLost(input: Input): boolean {
  if (isRedirect(input) && /\/admin\/login/.test(locationOf(input))) return true;
  return input.status === 200 && looksLikeJob109LoginPage(input.body);
}
function loginStop(ctx: RelayFlowContext, input: Input, stage: string): FlowOutcome {
  return {
    kind: 'stop',
    audits: [{ event: 'login', outcome: 'failed', summary: 'はじめての風俗アルバイトにログインできませんでした。メールアドレス・パスワードをご確認ください', detail: { httpStatus: input.status, reason: 'rejected', stage, flowId: ctx.flowId } }],
    note: stage + ' でログイン画面に戻された',
  };
}

function finish(ctx: RelayFlowContext, r: { done: boolean; outcome: string; remaining?: number | null }, audits: FlowAudit[], note: string): FlowOutcome {
  const now = new Date().toISOString();
  return {
    kind: 'done', audits, note,
    job109Bump: {
      readAt: ctx.job109Bump?.readAt ?? now,
      done: r.done,
      outcome: r.outcome,
      lastAt: r.done ? now : null,
      remaining: r.remaining ?? null,
    },
  };
}

// ────────────── ① ログイン ──────────────

export function afterJob109Login(input: Input, ctx: RelayFlowContext): FlowOutcome {
  if (input.status >= 400) {
    return { kind: 'stop', audits: [{ event: 'login', outcome: 'failed', summary: 'はじめての風俗アルバイトにログインできませんでした（応答 ' + input.status + '）', detail: { httpStatus: input.status, reason: 'http_error', flowId: ctx.flowId } }], note: 'ログインの応答が ' + input.status };
  }
  // ★ 断られるとログイン画面がそのまま返る（成功ならお店の管理画面へ移る）
  if (input.status === 200 && looksLikeJob109LoginPage(input.body)) return loginStop(ctx, input, 'login');
  if (isRedirect(input) && /\/admin\/login/.test(locationOf(input))) return loginStop(ctx, input, 'login');
  const cookie = cookieOf(input, ctx);
  const readAt = new Date().toISOString();
  const r = buildJob109BoostPageRequest(cookie, JOB109_LOGIN_URL);
  return {
    kind: 'next',
    next: {
      purpose: 'job109_boost_read', method: r.method, url: r.url, headers: r.headers, body: '',
      context: { ...ctx, cookie, ...(ctx.job109Bump ? { job109Bump: { ...ctx.job109Bump, readAt } } : {}) },
    },
    audits: [], note: 'ログインの応答を受けた（' + input.status + '）→ 上位表示の画面を読む',
  };
}

// ────────────── ② 上位表示の画面を読む ──────────────

export function afterJob109BoostRead(input: Input, ctx: RelayFlowContext): FlowOutcome {
  if (loginLost(input)) return loginStop(ctx, input, 'boost_read');
  const page = input.status === 200 ? parseJob109BoostPage(input.body) : null;
  const jb = ctx.job109Bump;
  const loginOk: FlowAudit = { event: 'login', outcome: 'ok', summary: 'はじめての風俗アルバイトにログインできました', detail: { flowId: ctx.flowId } };

  // ── 接続テスト（上位表示の用事が無い）──
  if (!jb) {
    if (input.status !== 200) return loginStop(ctx, input, 'boost_read');
    const audits: FlowAudit[] = [loginOk];
    if (page) audits.push({ event: 'read_bump', outcome: 'ok', detail: { remaining: page.remaining, flowId: ctx.flowId } });
    return { kind: 'done', audits, note: '上位表示の画面を読めた' + (page ? '（あと' + page.remaining + '回）' : '（残り回数は読めなかった）') };
  }

  if (!page) {
    return finish(ctx, { done: false, outcome: 'error: 上位表示の画面の形が違う（' + input.status + '）' },
      [loginOk, { event: 'read_bump', outcome: 'failed', summary: 'はじめての風俗アルバイトの上位表示の画面を読み取れませんでした（画面の作りが変わった可能性があります）', detail: { httpStatus: input.status, reason: 'page_missing', flowId: ctx.flowId } }],
      '上位表示の画面に残り回数が無い');
  }
  const audits: FlowAudit[] = [loginOk, { event: 'read_bump', outcome: 'ok', detail: { remaining: page.remaining, flowId: ctx.flowId } }];
  if (page.remaining <= 0) {
    // ★ 回数が無い日は押さない。★ この時刻の分は済んだことにする（同じ時刻にまた行かない）
    return finish(ctx, { done: true, outcome: 'no_remaining', remaining: 0 },
      [...audits, { event: 'push_bump', outcome: 'stopped', detail: { reason: 'no_quota', remaining: 0, flowId: ctx.flowId } }],
      '残り0回。押さない');
  }
  if (!page.canPush) {
    // ★ 押したあと10分は「上位表示できません」になる（相手の決まり）。押さない
    return finish(ctx, { done: false, outcome: 'cooldown', remaining: page.remaining },
      [...audits, { event: 'push_bump', outcome: 'stopped', detail: { reason: 'cooldown', remaining: page.remaining, flowId: ctx.flowId } }],
      '「上位表示を実行」が出ていない（前に押してから10分以内）。押さない');
  }
  if (!page.shopId) {
    return finish(ctx, { done: false, outcome: 'error: 押す先（店舗番号）が見つからない', remaining: page.remaining },
      [...audits, { event: 'push_bump', outcome: 'failed', detail: { reason: 'no_shop_id', message: '押す先が見つかりませんでした', flowId: ctx.flowId } }],
      'updateKyuboTime の店舗番号が無い');
  }
  const cookie = cookieOf(input, ctx);
  const r = buildJob109BoostPushRequest(cookie, page.shopId);
  return {
    kind: 'next',
    next: {
      purpose: 'job109_boost_push', method: r.method, url: r.url, headers: r.headers, body: '',
      context: { ...ctx, cookie, job109Bump: { ...jb, before: { remaining: page.remaining, lastTime: page.lastTime } } },
    },
    audits: [], note: 'あと' + page.remaining + '回 → 上位表示を押す',
  };
}

// ────────────── ③ 押す ──────────────

export function afterJob109BoostPush(input: Input, ctx: RelayFlowContext): FlowOutcome {
  if (loginLost(input)) {
    return finish(ctx, { done: false, outcome: 'login' },
      [{ event: 'login', outcome: 'failed', summary: 'はじめての風俗アルバイトのログインが切れました（上位表示は押せていません）', detail: { httpStatus: input.status, reason: 'back_to_login', flowId: ctx.flowId } }],
      '押したらログイン画面へ戻された');
  }
  if (input.status >= 400) {
    return finish(ctx, { done: false, outcome: 'error: 押したときの応答が ' + input.status },
      [{ event: 'push_bump', outcome: 'failed', detail: { reason: 'http_error', httpStatus: input.status, message: '応答 ' + input.status, flowId: ctx.flowId } }],
      'updateKyuboTime の応答が ' + input.status);
  }
  // ★ 押せたかは、上位表示の画面を読み直して確かめる（応答の形には頼らない）
  const cookie = cookieOf(input, ctx);
  const r = buildJob109BoostPageRequest(cookie, JOB109_BOOST_URL);
  return {
    kind: 'next',
    next: { purpose: 'job109_boost_verify', method: r.method, url: r.url, headers: r.headers, body: '', context: { ...ctx, cookie } },
    audits: [], note: '押した（' + input.status + '）→ 画面を読み直して確かめる',
  };
}

// ────────────── ④ 確かめる ──────────────

export function afterJob109BoostVerify(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const before = ctx.job109Bump?.before ?? null;
  const page = input.status === 200 && !loginLost(input) ? parseJob109BoostPage(input.body) : null;
  const changed = page !== null && before !== null && (page.remaining < before.remaining || (page.lastTime !== '' && page.lastTime !== before.lastTime));
  if (changed) {
    return finish(ctx, { done: true, outcome: 'ok remaining=' + page.remaining, remaining: page.remaining },
      [{ event: 'push_bump', outcome: 'ok', detail: { remaining: page.remaining, flowId: ctx.flowId } }],
      '上位表示できた（あと' + page.remaining + '回）');
  }
  // ★ 押したが、減ったことを確かめられなかった。★ 同じ時刻にもう一度押しに行かない（done）。記録には残す
  return finish(ctx, { done: true, outcome: 'ok_unverified', remaining: page?.remaining ?? null },
    [{ event: 'push_bump', outcome: 'failed', detail: { reason: 'unverified', remaining: page?.remaining ?? null, message: '押したあと、回数が減ったことを確かめられませんでした', flowId: ctx.flowId } }],
    '押したあと、回数も前回の操作時間も変わっていない（' + input.status + '）');
}
