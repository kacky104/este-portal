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
import { looksLikeSuguruLoginPage, readSuguruLoginForm, parseSuguruCastList, parseSuguruSchedule, diffSuguruSchedule, pickSuguruTestCell, suguruCellLabel } from './suguruParse';
import { buildSuguruCastListRequest, buildSuguruScheduleRequest, buildSuguruCellSaveRequest } from './suguruRequests';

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

// ────────────────────────── ⑤ 保存の試し（第2177便・運営だけ）──────────────────────────
//
// ★★★ 「1マス送って戻す」。中継（VPS）からの保存が通るかを、切り替えの日より前に確かめるためのもの（カッキーさんの決定・案A）。
//   suguru_test_read    GET  cast_sch        → いちばん先の日の、空のマスを1つ選ぶ
//   suguru_test_set     POST cast_set_indiv  → そのマスに 12:00〜18:00 の出勤を入れる
//   suguru_test_verify  GET  cast_sch        → 入ったかを読む（入っていなくても、次で必ず消しに行く）
//   suguru_test_clear   POST cast_set_indiv  → 出勤なし・空に戻す
//   suguru_test_final   GET  cast_sch        → 元どおり（出勤なし・空）かを読む
// ★ 相手を書き換えるのは suguru_test_set と suguru_test_clear だけ。触るのは選んだ1マスだけ。
// ★ 入れたあとは、何が起きても消しに行く（入れっぱなしにしない）。
// ★ 文脈の suguruTest があるときだけ、この道に入る（app/lib/media/relayFlow.ts が、運営の操作のときだけ入れる）。

const TEST_START = '12:00';
const TEST_END = '18:00';

function testName(ctx: RelayFlowContext): string {
  const t = ctx.suguruTest;
  if (!t?.castId) return '';
  return (ctx.suguruNames?.[t.castId] ?? '番号 ' + t.castId) + 'さん ' + md(t.date ?? '');
}

type NextReq = Extract<FlowOutcome, { kind: 'next' }>['next'];

function schReq(ctx: RelayFlowContext, purpose: 'suguru_test_read' | 'suguru_test_verify' | 'suguru_test_final'): NextReq {
  const r = buildSuguruScheduleRequest(ctx.suguruHost ?? '', ctx.cookie);
  return { purpose, method: r.method, url: r.url, headers: r.headers, body: '', context: ctx };
}

/** 一覧のあと、試しの最初の要求（出勤の画面を読む） */
export function suguruTestFirstRequest(ctx: RelayFlowContext): NextReq | null {
  if (!ctx.suguruHost || !ctx.cookie) return null;
  return schReq(ctx, 'suguru_test_read');
}

/** 消しに行く要求（入れたあとは、どの道からもここへ来る） */
function clearStep(ctx: RelayFlowContext, audits: FlowAudit[], note: string): FlowOutcome {
  const t = ctx.suguruTest;
  if (!t?.castId || !t.date || !ctx.suguruHost) return stop(audits, note + ' → 消しに行く材料が無い');
  const r = buildSuguruCellSaveRequest(ctx.suguruHost, ctx.cookie, { castId: t.castId, date: t.date, attend: false });
  return { kind: 'next', next: { purpose: 'suguru_test_clear', method: r.method, url: r.url, headers: r.headers, body: r.body, context: ctx }, audits, note };
}

export function afterSuguruTestRead(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const cookie = cookieOf(input, ctx);
  const parsed = input.status < 300 && !looksLikeSuguruLoginPage(input.body) ? parseSuguruSchedule(input.body) : { error: '応答 ' + input.status };
  if ('error' in parsed) {
    return stop([{ event: 'read_work', outcome: 'failed', summary: SUGURU_NAME + 'の保存の試し：出勤の画面を読めなかったので、何も送っていません', detail: { httpStatus: input.status, reason: parsed.error, flowId: ctx.flowId } }], '試し：出勤を読めない');
  }
  const pick = pickSuguruTestCell(parsed.page);
  if (!pick || !ctx.suguruHost) {
    return stop([{ event: 'plan_work', outcome: 'stopped', summary: SUGURU_NAME + 'の保存の試し：いちばん先の日に空のマスが無かったので、何も送っていません', detail: { reason: 'no_empty_cell', flowId: ctx.flowId } }], '試し：空のマスが無い');
  }
  const nextCtx: RelayFlowContext = { ...ctx, cookie, suguruTest: { castId: pick.castId, date: pick.date } };
  const r = buildSuguruCellSaveRequest(ctx.suguruHost, cookie, { castId: pick.castId, date: pick.date, attend: true, start: TEST_START, end: TEST_END });
  return {
    kind: 'next',
    next: { purpose: 'suguru_test_set', method: r.method, url: r.url, headers: r.headers, body: r.body, context: nextCtx },
    audits: [{ event: 'plan_work', outcome: 'ok', summary: SUGURU_NAME + 'の保存の試し：' + testName(nextCtx) + ' のマス（空）に ' + TEST_START + '〜' + TEST_END + ' を入れて、すぐ戻します', detail: { flowId: ctx.flowId, castId: pick.castId, date: pick.date } }],
    note: '試し：' + pick.date + ' の番号 ' + pick.castId + ' を使う',
  };
}

export function afterSuguruTestSet(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const nextCtx: RelayFlowContext = { ...ctx, cookie: cookieOf(input, ctx), suguruTest: { ...(ctx.suguruTest ?? {}), setStatus: input.status, setBody: String(input.body ?? '').slice(0, 80) } };
  const ok = input.status >= 200 && input.status < 300 && /"ln"/.test(input.body ?? '');
  const audit: FlowAudit = {
    event: 'write_work', outcome: ok ? 'ok' : 'failed',
    summary: SUGURU_NAME + 'の保存の試し：' + testName(ctx) + ' に出勤を' + (ok ? '送りました' : '送りましたが、返事がいつもと違いました（応答 ' + input.status + '）'),
    detail: { httpStatus: input.status, flowId: ctx.flowId },
  };
  if (!ctx.suguruHost) return clearStep(nextCtx, [audit], '試し：ドメインが無い');
  // ★ 入ったかを読む。★ 読めなくても・入っていなくても、次で必ず消しに行く
  return { kind: 'next', next: schReq(nextCtx, 'suguru_test_verify'), audits: [audit], note: '試し：入れた（' + input.status + '）' };
}

export function afterSuguruTestVerify(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const t = ctx.suguruTest;
  const parsed = input.status < 300 && !looksLikeSuguruLoginPage(input.body) ? parseSuguruSchedule(input.body) : { error: '応答 ' + input.status };
  const cell = 'page' in parsed && t?.castId && t.date ? parsed.page.cells[t.castId]?.[t.date] : undefined;
  const label = cell ? suguruCellLabel(cell) : '読めず';
  const entered = label === TEST_START + '-' + TEST_END;
  const nextCtx: RelayFlowContext = { ...ctx, cookie: cookieOf(input, ctx), suguruTest: { ...(t ?? {}), entered, enteredLabel: label } };
  return clearStep(nextCtx, [{
    event: 'verify_work', outcome: entered ? 'ok' : 'failed',
    summary: SUGURU_NAME + 'の保存の試し：読み直すと ' + testName(ctx) + ' は「' + label + '」でした（' + (entered ? '入っています' : '入っていません') + '）。これから戻します',
    detail: { flowId: ctx.flowId, entered },
  }], '試し：読み直し ' + label);
}

export function afterSuguruTestClear(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const nextCtx: RelayFlowContext = { ...ctx, cookie: cookieOf(input, ctx), suguruTest: { ...(ctx.suguruTest ?? {}), clearStatus: input.status } };
  const ok = input.status >= 200 && input.status < 300;
  const audit: FlowAudit = {
    event: 'write_work', outcome: ok ? 'ok' : 'failed',
    summary: SUGURU_NAME + 'の保存の試し：' + testName(ctx) + ' を「出勤なし」に' + (ok ? '戻しました' : '戻す要求の返事がいつもと違いました（応答 ' + input.status + '）'),
    detail: { httpStatus: input.status, flowId: ctx.flowId },
  };
  if (!ctx.suguruHost) return stop([audit], '試し：ドメインが無い');
  return { kind: 'next', next: schReq(nextCtx, 'suguru_test_final'), audits: [audit], note: '試し：戻した（' + input.status + '）' };
}

export function afterSuguruTestFinal(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const t = ctx.suguruTest;
  const parsed = input.status < 300 && !looksLikeSuguruLoginPage(input.body) ? parseSuguruSchedule(input.body) : { error: '応答 ' + input.status };
  const cell = 'page' in parsed && t?.castId && t.date ? parsed.page.cells[t.castId]?.[t.date] : undefined;
  const restored = !!cell && !cell.attend && cell.start === '' && cell.end === '';
  const entered = t?.entered === true;
  const label = cell ? suguruCellLabel(cell) + (cell.attend ? '' : (cell.start || cell.end ? '（時刻が残っています：' + (cell.start || '空') + '〜' + (cell.end || '空') + '）' : '')) : '読めず';
  const summary = restored && entered
    ? SUGURU_NAME + 'の保存の試し：成功です。' + testName(ctx) + ' に入れて、元どおり（出勤なし）に戻りました'
    : restored
      ? SUGURU_NAME + 'の保存の試し：保存は入りませんでした（読み直すと「' + (t?.enteredLabel ?? '読めず') + '」）。マスは元どおり（出勤なし）です'
      : SUGURU_NAME + 'の保存の試し：' + testName(ctx) + ' が元どおりになっていません（いま「' + label + '」）。公式HPの管理画面で、このマスを出勤なしに戻してください';
  const audits: FlowAudit[] = [{ event: 'verify_work', outcome: restored && entered ? 'ok' : 'failed', summary, detail: { flowId: ctx.flowId, entered, restored, setStatus: t?.setStatus ?? null, clearStatus: t?.clearStatus ?? null } }];
  return restored ? { kind: 'done', audits, note: summary } : stop(audits, summary);
}
