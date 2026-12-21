// 公式HP「すぐるくん」の段（状態遷移・第2174便・2026-12-22・純粋関数）。relayFlow.ts の advanceFlow から呼ばれる。
//
// ★★★ 段の名前を 'suguru_…' で分けている。ほかのサイトの段には一切触れない。
//
//   suguru_login_page  GET  /admin/                → Cookie と隠し値 token を拾う → 【DB側】が認証情報を足してログイン POST を積む
//   suguru_login       POST /admin/admin/login     → 応答を読む → セラピスト一覧 GET を積む
//   suguru_roster      GET  /admin/proto/cast_list → 一覧を読む（読めた＝ログインできた）→ 【DB側】が写しを残して終わる
//
// ★★★ この便は【読むだけ】（接続テスト）。出勤を読む・送る段は次の便から。
// ★★★ パスワードは文脈に入れない（ログイン POST を組むのは DB 側）。お店のドメインは文脈の suguruHost（表にあるドメインだけ）。

import type { FlowAudit, FlowOutcome, RelayFlowContext } from './relayFlow';
import { mergeCookies } from './relayJob';
import { looksLikeSuguruLoginPage, readSuguruLoginForm, parseSuguruCastList } from './suguruParse';
import { buildSuguruCastListRequest } from './suguruRequests';

/**
 * ★★★ 公式HP（すぐるくん）へ出勤を【書き込む】のを許すか。
 *   ★ いまは false。読むだけで実物と合うのを確かめ、テスト用のセラピストで保存の形を確かめてから true にする（全国エステランキングと同じ進め方）。
 *   ★ false のあいだは「フクエスから反映」にできない（mediaCredentials）・接続テスト以外の用事は始めない（app/lib/media/relayFlow.ts）。
 */
export const SUGURU_WRITE_ENABLED = false;

export const SUGURU_NAME = '公式HP（すぐるくん）';

type Input = { status: number; headers: Record<string, string | string[]>; body: string };

function stop(audits: FlowAudit[], note: string): FlowOutcome {
  return { kind: 'stop', audits, note };
}

function cookieOf(input: Input, ctx: RelayFlowContext): string {
  return mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined) || ctx.cookie;
}

// ────────────────────────── ① ログイン画面 ──────────────────────────

export function afterSuguruLoginPage(input: Input, ctx: RelayFlowContext): FlowOutcome {
  if (input.status >= 400) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: SUGURU_NAME + 'のログイン画面を開けませんでした。公式HPのアドレスをご確認ください', detail: { httpStatus: input.status, reason: 'http_error', stage: 'login_page', flowId: ctx.flowId } }],
      SUGURU_NAME + 'のログイン画面が ' + input.status + ' だった',
    );
  }
  const form = readSuguruLoginForm(input.body);
  if (!form) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: SUGURU_NAME + 'のログイン画面を読めませんでした（すぐるくんの管理画面ではないか、画面の作りが変わった可能性があります）', detail: { httpStatus: input.status, reason: 'form_missing', stage: 'login_page', flowId: ctx.flowId } }],
      'ログイン画面に隠し値（token）が無い',
    );
  }
  return {
    kind: 'suguru_login_needed',
    form,
    context: { ...ctx, cookie: cookieOf(input, ctx) },
    audits: [],
    note: SUGURU_NAME + 'のログイン画面を読めた',
  };
}

// ────────────────────────── ② ログイン応答 ──────────────────────────

export function afterSuguruLogin(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const cookie = cookieOf(input, ctx);
  // ★ 断られると、ログイン画面がもう一度返る（200）
  if (input.status === 200 && looksLikeSuguruLoginPage(input.body)) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: SUGURU_NAME + 'にログインできませんでした。ユーザー名・パスワードをご確認ください', detail: { httpStatus: input.status, reason: 'rejected', flowId: ctx.flowId } }],
      SUGURU_NAME + 'のログインが断られた',
    );
  }
  if (input.status >= 400) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: SUGURU_NAME + 'にログインできませんでした（応答 ' + input.status + '）', detail: { httpStatus: input.status, reason: 'http_error', flowId: ctx.flowId } }],
      SUGURU_NAME + 'のログインの応答が ' + input.status + ' だった',
    );
  }
  if (!ctx.suguruHost) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: SUGURU_NAME + 'の公式HPのアドレスが分からなくなりました', detail: { reason: 'host_missing', flowId: ctx.flowId } }],
      '文脈にドメインが無い',
    );
  }
  // ★ 本当にログインできたかは、次のセラピスト一覧が読めたかで確かめる（ほかのサイトと同じ作法）
  const r = buildSuguruCastListRequest(ctx.suguruHost, cookie);
  return {
    kind: 'next',
    next: { purpose: 'suguru_roster', method: r.method, url: r.url, headers: r.headers, body: '', context: { ...ctx, cookie } },
    audits: [],
    note: SUGURU_NAME + 'のログインの応答を受けた（' + input.status + '）',
  };
}

// ────────────────────────── ③ セラピスト一覧 ──────────────────────────

export function afterSuguruRoster(input: Input, ctx: RelayFlowContext): FlowOutcome {
  // ★ ログインできていないと、ログイン画面が返るか、ほかの場所へ移される（一覧は、ログインしていれば移されない）
  if (looksLikeSuguruLoginPage(input.body) || (input.status >= 300 && input.status < 400)) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: SUGURU_NAME + 'にログインできませんでした。ユーザー名・パスワードをご確認ください', detail: { httpStatus: input.status, reason: 'rejected', stage: 'roster', flowId: ctx.flowId } }],
      'セラピスト一覧を開いたらログイン画面だった',
    );
  }
  if (input.status >= 400) {
    return stop(
      [{ event: 'read_girls', outcome: 'failed', summary: SUGURU_NAME + 'のセラピスト一覧を開けませんでした（応答 ' + input.status + '）', detail: { httpStatus: input.status, reason: 'http_error', flowId: ctx.flowId } }],
      'セラピスト一覧が ' + input.status + ' だった',
    );
  }
  const { rows, warnings } = parseSuguruCastList(input.body);
  if (rows.length === 0) {
    return stop(
      [{ event: 'read_girls', outcome: 'failed', summary: SUGURU_NAME + 'のセラピスト一覧を読み取れませんでした（画面の作りが変わった可能性があります）', detail: { httpStatus: input.status, reason: 'no_rows', flowId: ctx.flowId } }],
      'セラピスト一覧に行が無い',
    );
  }
  const hidden = rows.filter((r) => r.hidden).length;
  return {
    kind: 'suguru_roster',
    rows,
    warnings,
    context: { ...ctx, cookie: cookieOf(input, ctx) },
    audits: [{ event: 'login', outcome: 'ok', summary: SUGURU_NAME + 'にログインできました（セラピスト ' + rows.length + '名を読みました）', detail: { flowId: ctx.flowId, roster: rows.length, hidden } }],
    note: SUGURU_NAME + 'のセラピスト ' + rows.length + '名を読めた（うち非表示 ' + hidden + '名）',
  };
}
