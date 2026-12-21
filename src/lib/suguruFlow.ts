// 公式HP「すぐるくん」の段（状態遷移・第2174便・2026-12-22・純粋関数）。relayFlow.ts の advanceFlow から呼ばれる。
//
// ★★★ 段の名前を 'suguru_…' で分けている。ほかのサイトの段には一切触れない。
//
//   suguru_login_page  GET  /admin/                → Cookie と隠し値 token を拾う → 【DB側】が認証情報を足してログイン POST を積む
//   suguru_login       POST /admin/admin/login     → 応答を読む → セラピスト一覧 GET を積む
//   suguru_roster      GET  /admin/proto/cast_list → 一覧を読む（読めた＝ログインできた）→ 【DB側】が写しを残し、結びつけと7日分のあるべき姿を文脈に入れて出勤の GET を積む
//   suguru_sch_read    GET  /admin/proto/cast_sch  → 7日分を読む → コネックエフの出勤と比べて、違いを記録して終わる（第2176便・読むだけ）
//
// ★★★ この便は【読むだけ】（接続テスト）。出勤を読む・送る段は次の便から。
// ★★★ パスワードは文脈に入れない（ログイン POST を組むのは DB 側）。お店のドメインは文脈の suguruHost（表にあるドメインだけ）。

import type { FlowAudit, FlowOutcome, RelayFlowContext } from './relayFlow';
import { mergeCookies } from './relayJob';
import { looksLikeSuguruLoginPage, readSuguruLoginForm, parseSuguruCastList, parseSuguruSchedule, diffSuguruSchedule } from './suguruParse';
import { buildSuguruCastListRequest, buildSuguruScheduleRequest } from './suguruRequests';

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

// ────────────────────────── ④ 出勤（第2176便・読むだけ）──────────────────────────

/** 一覧のあと、出勤の画面を読みに行く要求。★ 文脈（あるべき姿）は DB 側が入れてから呼ぶ */
export function suguruScheduleRequest(ctx: RelayFlowContext): { purpose: 'suguru_sch_read'; method: 'GET' | 'POST'; url: string; headers: Record<string, string>; body: string } | null {
  if (!ctx.suguruHost || !ctx.cookie) return null;
  const r = buildSuguruScheduleRequest(ctx.suguruHost, ctx.cookie);
  return { purpose: 'suguru_sch_read', method: r.method, url: r.url, headers: r.headers, body: '' };
}

function md(dateISO: string): string {
  return Number(dateISO.slice(5, 7)) + '/' + Number(dateISO.slice(8, 10));
}

export function afterSuguruSchRead(input: Input, ctx: RelayFlowContext): FlowOutcome {
  if (looksLikeSuguruLoginPage(input.body) || (input.status >= 300 && input.status < 400)) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: SUGURU_NAME + 'のログインが途中で切れました', detail: { httpStatus: input.status, reason: 'login_page', stage: 'sch_read', flowId: ctx.flowId } }],
      '出勤を開いたらログイン画面だった',
    );
  }
  if (input.status >= 400) {
    return stop(
      [{ event: 'read_work', outcome: 'failed', summary: SUGURU_NAME + 'の出勤を開けませんでした（応答 ' + input.status + '）', detail: { httpStatus: input.status, reason: 'http_error', flowId: ctx.flowId } }],
      '出勤が ' + input.status + ' だった',
    );
  }
  const parsed = parseSuguruSchedule(input.body);
  if ('error' in parsed) {
    return stop(
      [{ event: 'read_work', outcome: 'failed', summary: SUGURU_NAME + 'の出勤を読み取れませんでした（画面の作りが変わった可能性があります）', detail: { reason: parsed.error, flowId: ctx.flowId } }],
      '出勤を読めない: ' + parsed.error,
    );
  }
  const window = ctx.suguruWindow ?? [];
  const { diffs, skippedDates, missing } = diffSuguruSchedule(parsed.page, window, ctx.suguruWant ?? {}, ctx.suguruNames ?? {});
  const days = window.length - skippedDates.length;
  const people = ctx.suguruPeople ?? 0;
  const summary = SUGURU_NAME + 'の出勤を読みました（' + people + '名・' + days + '日分・コネックエフと違うところ ' + diffs.length + '件）。読んだだけで、何も送っていません';
  const audits: FlowAudit[] = [{
    event: 'plan_work', outcome: 'ok', summary,
    detail: { changes: diffs.length, targets: people, sendable: false, writing: false, days, skippedDates: skippedDates.length, missing: missing.length, blocked: (ctx.suguruBlocked ?? []).length, notes: (ctx.suguruNotes ?? []).length, flowId: ctx.flowId },
  }];
  // ★ 違いの中身を、確かめられるように少しだけ書く（8件まで）。「いま公式HP → コネックエフ」の順
  if (diffs.length > 0) {
    const sample = diffs.slice(0, 8).map((d) => d.name + ' ' + md(d.date) + '（' + d.before + ' → ' + d.after + '）').join('、');
    audits.push({ event: 'plan_work', outcome: 'ok', summary: '違いの例（公式HP → コネックエフ）：' + sample + (diffs.length > 8 ? ' ほか' + (diffs.length - 8) + '件' : ''), detail: { flowId: ctx.flowId } });
  }
  const extra: string[] = [];
  if ((ctx.suguruBlocked ?? []).length > 0) extra.push('結べなかった方 ' + (ctx.suguruBlocked ?? []).length + '名（' + (ctx.suguruBlocked ?? []).slice(0, 5).join('、') + ((ctx.suguruBlocked ?? []).length > 5 ? ' ほか' : '') + '）');
  if ((ctx.suguruNotes ?? []).length > 0) extra.push('時刻を合わせられなかった日 ' + (ctx.suguruNotes ?? []).length + '件（' + (ctx.suguruNotes ?? []).slice(0, 3).join('、') + ((ctx.suguruNotes ?? []).length > 3 ? ' ほか' : '') + '）');
  if (skippedDates.length > 0) extra.push('公式HPの画面に無かった日 ' + skippedDates.map(md).join('・'));
  if (missing.length > 0) extra.push('出勤の画面に行が無かった方 ' + missing.length + '名');
  if (extra.length > 0) audits.push({ event: 'plan_work', outcome: 'ok', summary: SUGURU_NAME + 'の出勤の読み取りで気になったこと：' + extra.join(' ／ '), detail: { flowId: ctx.flowId } });
  return { kind: 'done', audits, note: summary };
}
