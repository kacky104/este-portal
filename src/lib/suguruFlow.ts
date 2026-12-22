// 公式HP「すぐるくん」の段（状態遷移・第2174便・2026-12-22・純粋関数）。relayFlow.ts の advanceFlow から呼ばれる。
//
// ★★★ 段の名前を 'suguru_…' で分けている。ほかのサイトの段には一切触れない。
//
//   suguru_login_page  GET  /admin/                → Cookie と隠し値 token を拾う → 【DB側】が認証情報を足してログイン POST を積む
//   suguru_login       POST /admin/admin/login     → 応答を読む → セラピスト一覧 GET を積む
//   suguru_roster      GET  /admin/proto/cast_list → 一覧を読む（読めた＝ログインできた）→ 【DB側】が写しを残し、結びつけと7日分のあるべき姿を文脈に入れて出勤の GET を積む
//   suguru_sch_read    GET  /admin/proto/cast_sch  → 7日分を読む → コネックエフの出勤と比べる → 読むだけ: 違いを記録して終わる ／ 送る: 違うマスを積む
//   suguru_cell_save   POST /admin/proto/cast_set_indiv → 違うマスを1つずつ送る（第2178便）
//   suguru_sch_verify  GET  /admin/proto/cast_sch  → 送ったあとに読み直して、同じになったかを確かめる
//
// ★★★ 相手を書き換えるのは suguru_cell_save（と、保存の試しの suguru_test_set・suguru_test_clear）だけ。SUGURU_WRITE_ENABLED が false のあいだは、work_push / work_auto でも読むだけ。
// ★★★ パスワードは文脈に入れない（ログイン POST を組むのは DB 側）。お店のドメインは文脈の suguruHost（表にあるドメインだけ）。

import type { FlowAudit, FlowOutcome, RelayFlowContext, EsutamaPlanSummary } from './relayFlow';
import { mergeCookies } from './relayJob';
import { looksLikeSuguruLoginPage, readSuguruLoginForm, parseSuguruCastList, parseSuguruSchedule, diffSuguruSchedule, pickSuguruTestCell, suguruCellLabel, SUGURU_OFF } from './suguruParse';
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

/** 1回の流れで送るマスの上限。超えた分は次の周に回す（1マス = 1回の通信なので、1回で長くなりすぎないように） */
export const SUGURU_MAX_CELLS = 80;

/** この流れで書き込んでよいか。★ writeEnabled は点検のためだけに外から渡せる（ふだんは SUGURU_WRITE_ENABLED） */
export function suguruCanWrite(ctx: RelayFlowContext, writeEnabled: boolean = SUGURU_WRITE_ENABLED): boolean {
  return writeEnabled && (ctx.intent === 'work_push' || ctx.intent === 'work_auto');
}

type QueueCell = NonNullable<RelayFlowContext['suguruQueue']>[number];

function planSummary(ctx: RelayFlowContext, diffs: ReadonlyArray<{ castId: string; name: string; dayIndex: number; before: string; after: string }>, sendable: boolean): EsutamaPlanSummary {
  return {
    window: ctx.suguruWindow ?? [],
    diffs: diffs.map((d) => ({ castId: d.castId, name: d.name, dayIndex: d.dayIndex, before: d.before, after: d.after })),
    blocked: ctx.suguruBlocked ?? [],
    notes: ctx.suguruNotes ?? [],
    people: ctx.suguruPeople ?? 0,
    changed: ctx.suguruChanged ?? 0,
    saved: ctx.suguruSaved ?? 0,
    sendable,
    fingerprint: diffs.map((d) => d.castId + ':' + d.dayIndex + ':' + d.after).sort().join('|'),
  };
}

function extraAudit(ctx: RelayFlowContext, skippedDates: string[], missing: string[], unselectable: string[] = []): FlowAudit[] {
  const extra: string[] = [];
  if ((ctx.suguruBlocked ?? []).length > 0) extra.push('結べなかった方 ' + (ctx.suguruBlocked ?? []).length + '名（' + (ctx.suguruBlocked ?? []).slice(0, 5).join('、') + ((ctx.suguruBlocked ?? []).length > 5 ? ' ほか' : '') + '）');
  if ((ctx.suguruNotes ?? []).length > 0) extra.push('時刻を合わせられなかった日 ' + (ctx.suguruNotes ?? []).length + '件（' + (ctx.suguruNotes ?? []).slice(0, 3).join('、') + ((ctx.suguruNotes ?? []).length > 3 ? ' ほか' : '') + '）');
  if (skippedDates.length > 0) extra.push('公式HPの画面に無かった日 ' + skippedDates.map(md).join('・'));
  if (missing.length > 0) extra.push('出勤の画面に行が無かった方 ' + missing.length + '名');
  // ★ 第2181便: お店の設定で選べない時刻（営業時間の外など）の日は送らない
  if (unselectable.length > 0) extra.push('公式HPで選べない時刻のため送らない日 ' + unselectable.length + '件（' + unselectable.slice(0, 3).join('、') + (unselectable.length > 3 ? ' ほか' : '') + '）');
  return extra.length > 0 ? [{ event: 'plan_work', outcome: 'ok', summary: SUGURU_NAME + 'の出勤の読み取りで気になったこと：' + extra.join(' ／ '), detail: { flowId: ctx.flowId } }] : [];
}

function saveStep(ctx: RelayFlowContext, audits: FlowAudit[], note: string): FlowOutcome {
  const q = ctx.suguruQueue ?? [];
  const cell = q[0];
  if (!cell || !ctx.suguruHost) {
    // ★ 送り終わった → 読み直して確かめる
    const r = buildSuguruScheduleRequest(ctx.suguruHost ?? '', ctx.cookie);
    return { kind: 'next', next: { purpose: 'suguru_sch_verify', method: r.method, url: r.url, headers: r.headers, body: '', context: ctx }, audits, note: note + ' → 読み直す' };
  }
  const r = buildSuguruCellSaveRequest(ctx.suguruHost, ctx.cookie, { castId: cell.castId, date: cell.date, attend: cell.attend, start: cell.start, end: cell.end });
  return { kind: 'next', next: { purpose: 'suguru_cell_save', method: r.method, url: r.url, headers: r.headers, body: r.body, context: ctx }, audits, note };
}

export function afterSuguruSchRead(input: Input, ctx: RelayFlowContext, opts?: { writeEnabled?: boolean }): FlowOutcome {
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
  const cookie = cookieOf(input, ctx);
  const writeEnabled = opts?.writeEnabled ?? SUGURU_WRITE_ENABLED;
  const window = ctx.suguruWindow ?? [];
  const all = diffSuguruSchedule(parsed.page, window, ctx.suguruWant ?? {}, ctx.suguruNames ?? {});
  // ★ 自動の周で、フクエス側の出勤が全員空のときは「消すだけ」の変更を止める（全国エステランキングと同じ守り。取り込みの失敗などで全員の出勤を消さない）
  const hold = ctx.intent === 'work_auto' && ctx.suguruHoldClears === true;
  const diffs = hold ? all.diffs.filter((d) => d.after !== SUGURU_OFF) : all.diffs;
  const held = all.diffs.length - diffs.length;
  const days = window.length - all.skippedDates.length;
  const people = ctx.suguruPeople ?? 0;

  if (!suguruCanWrite(ctx, writeEnabled) || diffs.length === 0) {
    const writing = suguruCanWrite(ctx, writeEnabled);
    const summary = writing
      ? SUGURU_NAME + 'の出勤は、コネックエフと同じでした（' + people + '名・' + days + '日分）。送るものはありません'
      : SUGURU_NAME + 'の出勤を読みました（' + people + '名・' + days + '日分・コネックエフと違うところ ' + diffs.length + '件）。読んだだけで、何も送っていません';
    const audits: FlowAudit[] = [{
      event: 'plan_work', outcome: 'ok', summary,
      detail: { changes: diffs.length, targets: people, sendable: diffs.length === 0 ? true : writeEnabled, writing, held, days, skippedDates: all.skippedDates.length, missing: all.missing.length, blocked: (ctx.suguruBlocked ?? []).length, notes: (ctx.suguruNotes ?? []).length, flowId: ctx.flowId },
    }];
    // ★ 違いの中身を、確かめられるように少しだけ書く（8件まで）。「いま公式HP → コネックエフ」の順
    if (diffs.length > 0) {
      const sample = diffs.slice(0, 8).map((d) => d.name + ' ' + md(d.date) + '（' + d.before + ' → ' + d.after + '）').join('、');
      audits.push({ event: 'plan_work', outcome: 'ok', summary: '違いの例（公式HP → コネックエフ）：' + sample + (diffs.length > 8 ? ' ほか' + (diffs.length - 8) + '件' : ''), detail: { flowId: ctx.flowId } });
    }
    audits.push(...extraAudit(ctx, all.skippedDates, all.missing, all.unselectable));
    const done: FlowOutcome = { kind: 'done', audits, note: summary };
    // ★ 出勤の用事（試し打ち・送信・自動）のときは、計画を残す（「出勤をサイトへ」の画面が読む）。接続テストでは残さない
    return ctx.intent === 'connect_test' ? done : { ...done, esutamaPlan: planSummary({ ...ctx, cookie }, diffs, writeEnabled) };
  }

  // ── 送る（違うマスだけ・1マスずつ）──
  const queue: QueueCell[] = diffs.slice(0, SUGURU_MAX_CELLS).map((d) => {
    const attend = d.after !== SUGURU_OFF;
    const parts = attend ? d.after.split('-') : [];
    return { castId: d.castId, date: d.date, attend, start: parts[0] ?? '', end: parts[1] ?? '', name: d.name, dayIndex: d.dayIndex, before: d.before, after: d.after };
  });
  const nextCtx: RelayFlowContext = { ...ctx, cookie, suguruQueue: queue, suguruChanged: queue.length, suguruSaved: 0, suguruSaveFailed: [], suguruHeld: held };
  return saveStep(nextCtx, extraAudit(ctx, all.skippedDates, all.missing, all.unselectable), '出勤を読んだ（違い ' + diffs.length + '件' + (diffs.length > queue.length ? '・今回送るのは ' + queue.length + '件' : '') + '）→ 送る');
}

/** 1マス送った応答。★ 応答が 200 で、いつもの返事（ln）なら送れたと数える。だめでも止めずに次のマスへ（最後に読み直して確かめる） */
export function afterSuguruCellSave(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const q = ctx.suguruQueue ?? [];
  const cell = q[0];
  const ok = input.status >= 200 && input.status < 300 && /"ln"/.test(input.body ?? '');
  const failed = [...(ctx.suguruSaveFailed ?? [])];
  if (!ok && cell) failed.push(cell.name + ' ' + md(cell.date) + '（応答 ' + input.status + '）');
  const nextCtx: RelayFlowContext = { ...ctx, cookie: cookieOf(input, ctx), suguruQueue: q.slice(1), suguruSaved: (ctx.suguruSaved ?? 0) + (ok ? 1 : 0), suguruSaveFailed: failed };
  // ★ ログインが切れたら、残りは送らない（ログイン画面へ向けて送り続けない）
  if (looksLikeSuguruLoginPage(input.body) || (input.status >= 300 && input.status < 400)) {
    return stop([{ event: 'login', outcome: 'failed', summary: SUGURU_NAME + 'のログインが途中で切れたため、出勤の送信を止めました（送れた ' + (ctx.suguruSaved ?? 0) + '／' + (ctx.suguruChanged ?? 0) + '件）', detail: { httpStatus: input.status, reason: 'login_page', stage: 'cell_save', flowId: ctx.flowId } }], '保存の途中でログインが切れた');
  }
  return saveStep(nextCtx, [], cell ? cell.name + ' ' + cell.date + ' を送った（' + input.status + '）' : '送るマスが無い');
}

/** 送り終わったあとの読み直し。★ まだ違うマスが残っていれば、それを書き残す */
export function afterSuguruSchVerify(input: Input, ctx: RelayFlowContext, opts?: { writeEnabled?: boolean }): FlowOutcome {
  const changed = ctx.suguruChanged ?? 0;
  const saved = ctx.suguruSaved ?? 0;
  const failed = ctx.suguruSaveFailed ?? [];
  const sentLine: FlowAudit = {
    event: 'write_work', outcome: failed.length === 0 ? 'ok' : 'failed',
    summary: SUGURU_NAME + 'へ出勤を送りました（' + (ctx.suguruWindow ?? []).length + '日分・保存 ' + saved + '／' + changed + '件）' + (failed.length > 0 ? '。送れなかったマス：' + failed.slice(0, 5).join('、') + (failed.length > 5 ? ' ほか' : '') : ''),
    detail: { changes: changed, saved, failed: failed.length, held: ctx.suguruHeld ?? 0, writing: true, flowId: ctx.flowId },
  };
  const parsed = input.status < 300 && !looksLikeSuguruLoginPage(input.body) ? parseSuguruSchedule(input.body) : { error: '応答 ' + input.status };
  if ('error' in parsed) {
    return stop([sentLine, { event: 'verify_work', outcome: 'failed', summary: SUGURU_NAME + 'へ送ったあと、出勤を読み直せませんでした（送った内容が入ったかは未確認です）', detail: { reason: parsed.error, httpStatus: input.status, flowId: ctx.flowId } }], '送ったあと読み直せない');
  }
  const all = diffSuguruSchedule(parsed.page, ctx.suguruWindow ?? [], ctx.suguruWant ?? {}, ctx.suguruNames ?? {});
  const hold = ctx.intent === 'work_auto' && ctx.suguruHoldClears === true;
  const remaining = hold ? all.diffs.filter((d) => d.after !== SUGURU_OFF) : all.diffs;
  const audits: FlowAudit[] = [sentLine];
  if (remaining.length === 0) {
    audits.push({ event: 'verify_work', outcome: 'ok', summary: SUGURU_NAME + 'の出勤を読み直しました。コネックエフと同じになっています', detail: { flowId: ctx.flowId, remaining: 0 } });
  } else {
    // ★ 1回に送る上限を超えた分は、次の周で送る（失敗ではない）
    const overflow = saved === changed && failed.length === 0 && changed >= SUGURU_MAX_CELLS;
    const sample = remaining.slice(0, 5).map((d) => d.name + ' ' + md(d.date) + '（' + d.before + ' → ' + d.after + '）').join('、');
    audits.push({
      event: 'verify_work', outcome: overflow ? 'ok' : 'failed',
      summary: SUGURU_NAME + 'の出勤を読み直しました。' + (overflow ? '残り ' + remaining.length + '件は次の更新で送ります' : 'まだ違うところが ' + remaining.length + '件あります（' + sample + (remaining.length > 5 ? ' ほか' : '') + '）'),
      detail: { flowId: ctx.flowId, remaining: remaining.length },
    });
  }
  const summary = sentLine.summary ?? '';
  return { kind: 'done', audits, note: summary, esutamaPlan: planSummary({ ...ctx, cookie: cookieOf(input, ctx) }, remaining, opts?.writeEnabled ?? SUGURU_WRITE_ENABLED) };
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
