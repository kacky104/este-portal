// エステ魂の段（状態遷移・第109便・純粋関数）。relayFlow.ts の advanceFlow から呼ばれる。
//
// ★★★ 段の名前を 'esutama_…' で分けている。駅ちか・エステラブの段には一切触れない。
//
//   esutama_login_page  GET /login/            → Cookie と csrf を拾う → 【DB側】が認証情報を足してログイン POST を積む
//   esutama_login       POST /post/login_shop/ → JSON を読む → 名簿 GET を積む
//   esutama_roster      GET /admin/schedule/list/ → 名簿を読む → 【DB側】がフクエスの出勤と突き合わせて計画を文脈に入れ、1人目の出勤表 GET を積む
//   esutama_work_read   GET /admin/schedule/<id>/ → 表を読む → 計画を当てる →
//                         試し打ち: 記録して次の人へ ／ 送信: 変わる人だけ保存 POST を積む
//   esutama_work_save   POST /admin/schedule/post_work_schedule/ → JSON を読む → 照合の GET を積む
//   esutama_work_verify GET /admin/schedule/<id>/ → 送った内容と一致するか → 次の人へ
//
// ★★★ パスワードは文脈に入れない。ログイン POST を組むのは DB 側（startRelayFlow と同じ場所で復号する）。
// ★★★ ここは純粋関数。DBもネットワークも触らない＝自己点検で固定できる（scripts/esutamaflow-selftest.js）。

import { buildEsutamaCastEditReadStep } from './esutamaCastEditFlow';
import type { FlowAudit, FlowOutcome, RelayFlowContext, EsutamaDiffRow, EsutamaPlanSummary } from './relayFlow';
import { mergeCookies } from './relayJob';
// ★ 写真の段（第243便）。★ ログイン後の道分けで1回だけ使う
import { buildEsutamaPhotoReadStep } from './esutamaPhotoFlow';
import { buildEsutamaAppealReadStep } from './esutamaAppealFlow';
import { buildEsutamaOptReadStep } from './esutamaOptionFlow';
import { buildEsutamaPostReadStep } from './esutamaPostFlow';
import { buildEsutamaSortReadStep } from './mediaSortFlow';
import { buildEsutamaRosterRefreshStep } from './esutamaRosterRefresh';
import { readEsutamaCsrf, parseEsutamaJson, parseEsutamaRoster, parseEsutamaCastList, parseEsutamaCastForm } from './esutamaParse';
// ★ 写メ日記の道（第133便）。★ ログインの直後に分かれる
import { buildEsutamaTherapistAdminRequest } from './esutamaRequests';
import {
  parseEsutamaWorkPage, checkEsutamaWorkPage, buildEsutamaPayload, esutamaDayLabel, addDays, countEsutamaWorking,
  type EsutamaWorkPage,
} from './esutamaWorkParse';
import { applyEsutamaPerson, type EsutamaPerson } from './esutamaPlan';
// ★★ 店舗様の画面に出す・出さないの物差し（第149便）。★ キー名をここで書き写さない
import { AUDIT_SHOP_HIDDEN } from './mediaAudit';
// ★★★ 営業日（朝6時始まり）の正本。★ ここで暦日を書かない（第150便）
import { businessDateJSTFrom } from './dutyStatus';
import {
  buildEsutamaRosterRequest, buildEsutamaWorkReadRequest, buildEsutamaWorkSaveRequest,
  buildEsutamaCastListRequest, buildEsutamaCastDisableRequest, buildEsutamaCastDeleteRequest,
  // ★ セラピストの新規登録（第232便）。★ 読む → 組み立てる
  buildEsutamaCastFormRequest, buildEsutamaCastCreateRequest,
} from './esutamaRequests';
// ★★ 名前の突き合わせは【1か所】。★ ここで自前の正規化を書かない（読みが同じでも別文字は別人）
import { normalizeName } from './mediaMatch';

type Input = { status: number; headers: Record<string, string | string[]>; body: string };

/**
 * ★★★ 無人の自動反映（work_auto）をエステ魂で許すか。
 *   ★ 第109便では false（人が押す work_push で実弾を確かめた）。第110便で true。
 *   ★ false にすると work_auto は【試し打ちと同じ】（読んで記録するだけ。1文字も書き換えない）。★ 止めたいときの旗として残す。
 *   ★ 無人のときの守りは afterEsutamaWorkRead（その人の ○ が 0 になる書き換えは自動では送らない）。
 */
export const ESUTAMA_AUTO_WRITE_ENABLED = true;   // ★ 2026-09-02 第110便で true（実弾: 延ばす・戻す の両方が照合まで通った）

function stop(audits: FlowAudit[], note: string): FlowOutcome {
  return { kind: 'stop', audits, note };
}

/** 1人ぶんの「変更の鍵」（dayIndex=送ったあと を並べ替えて連結）。★ 承認した内容と読み直した内容の突き合わせに使う */
export function esutamaPersonKey(changes: ReadonlyArray<{ dayIndex: number; after: string }>): string {
  return changes.map((c) => c.dayIndex + '=' + c.after).sort().join('|');
}

/** 計画全体の指紋（駅ちかの planFingerprint と同じ考え: 誰の・どの日を・どう変えるか だけ） */
export function esutamaFingerprint(diffs: ReadonlyArray<EsutamaDiffRow>): string {
  return diffs.map((d) => d.castId + ':' + d.dayIndex + ':' + d.after).sort().join('|');
}

/** media_work_plans.diff（[{girlId,name,dayIndex,before,after}]）から castId → 鍵 を作る */
export function esutamaApprovedFromDiff(diff: ReadonlyArray<{ girlId?: string; castId?: string; dayIndex: number; after: string }>): Record<string, string> {
  const by = new Map<string, Array<{ dayIndex: number; after: string }>>();
  for (const d of diff) {
    const id = String(d.castId ?? d.girlId ?? '');
    if (!id) continue;
    if (!by.has(id)) by.set(id, []);
    by.get(id)!.push({ dayIndex: Number(d.dayIndex), after: String(d.after) });
  }
  const out: Record<string, string> = {};
  for (const [id, cs] of by) out[id] = esutamaPersonKey(cs);
  return out;
}

function isPushing(ctx: RelayFlowContext): boolean {
  if (ctx.intent === 'work_push') return true;
  if (ctx.intent === 'work_auto') return ESUTAMA_AUTO_WRITE_ENABLED;
  return false;
}

/** ログイン切れの見分け（3xx で /login/ へ、または JSON の REDIRECT） */
function redirectedToLogin(input: Input): boolean {
  if (input.status >= 300 && input.status < 400) {
    const loc = String(input.headers['location'] ?? '');
    return loc.includes('/login');
  }
  return false;
}

// ────────────────────────── ① ログイン画面 ──────────────────────────

export function afterEsutamaLoginPage(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const flowId = ctx.flowId;
  // ★ 第2083便（カッキーさん）: メンテナンス中は、その画面（「エステ魂は現在メンテナンス中です」）が返る。分かるように書く（ID・パスワードの問題ではない）
  // ★ 第2088便: 文字で見分けるのは、ログインの入力欄（csrf）が無い画面のときだけ（ふつうのログイン画面にお知らせで「メンテナンス中」と書かれても止めない）
  if (input.status === 503 || (/メンテナンス中/.test(String(input.body ?? '')) && readEsutamaCsrf(input.body) === null)) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: 'エステ魂がメンテナンス中のため、ログインできませんでした（終わると次の自動更新から元に戻ります）', detail: { httpStatus: input.status, reason: 'maintenance', stage: 'login_page', flowId } }],
      'エステ魂がメンテナンス中（' + input.status + '）',
    );
  }
  if (input.status >= 400) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: 'エステ魂のログイン画面を開けませんでした', detail: { httpStatus: input.status, reason: 'http_error', stage: 'login_page', flowId } }],
      'エステ魂のログイン画面が ' + input.status + ' だった',
    );
  }
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);
  const csrf = readEsutamaCsrf(input.body);
  if (csrf === null) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: 'エステ魂のログイン画面の形が変わったため、ログインできませんでした', detail: { httpStatus: input.status, reason: 'csrf_missing', stage: 'login_page', flowId } }],
      'ログイン画面に csrf_footer が無い（画面の作りが変わった可能性）',
    );
  }
  // ★ ここでは何も記録しない（まだ成否が分からない）。★ ログイン POST は DB 側が組む（認証情報が要る）
  return {
    kind: 'esutama_login_needed',
    csrf,
    context: { ...ctx, cookie, esutamaCsrf: csrf },
    audits: [],
    note: 'エステ魂のログイン画面を読めた（csrf あり）',
  };
}

// ────────────────────────── ② ログイン応答 ──────────────────────────

export function afterEsutamaLogin(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const flowId = ctx.flowId;
  if (input.status >= 400) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: 'エステ魂にログインできませんでした（応答 ' + input.status + '）', detail: { httpStatus: input.status, reason: 'http_error', flowId } }],
      'エステ魂のログインの応答が ' + input.status + ' だった',
    );
  }
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);
  const j = parseEsutamaJson(input.body);
  if (j.kind === 'out') {
    return stop(
      [{
        event: 'login', outcome: 'failed',
        summary: 'エステ魂にログインできませんでした。メールアドレス・パスワードをご確認ください',
        // ★ 文言そのものは入れない（何が違うかを外に出さない）。件数だけ
        detail: { httpStatus: input.status, reason: 'rejected', messages: j.messages.length, flowId },
      }],
      'エステ魂のログインが OUT（入力の不備）: ' + j.messages.length + '件',
    );
  }
  // ★★ 成功の札は REDIRECT_OK だけと決めつけない（2026-09-02 21:05 の実弾で止まった）。
  //   post.js の .send-post は OUT / REDIRECT_OK 以外を「成功→data[1] へ移動」と扱う（ログイン画面の step_3「管理画面に移動します」がそれ）。
  //   → 'ok'（['OK', …]）も成功として先へ進む。★ 本当にログインできたかは次の名簿の段で確かめる（駅ちかと同じ作法）。
  if (j.kind !== 'redirect_ok' && j.kind !== 'ok') {
    return stop(
      [{
        event: 'login', outcome: 'failed',
        summary: 'エステ魂のログインの応答を読み取れませんでした（画面の作りが変わった可能性があります）',
        // ★ 先頭100文字を残す（第107便の作法: 番号だけでは原因が絞れない）。★ 応答は JSON か HTML で、秘密は入らない
        detail: { httpStatus: input.status, reason: 'unexpected_response', kind: j.kind, bodyHead: (input.body ?? '').slice(0, 100), flowId },
      }],
      'エステ魂のログイン応答が REDIRECT_OK / OK ではない（' + j.kind + '）',
    );
  }
  if (!cookie) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: 'エステ魂にログインできませんでした（セッションが返りませんでした）', detail: { httpStatus: input.status, reason: 'no_cookie', flowId } }],
      'エステ魂のログインで Cookie が無い',
    );
  }
  // ★★★ ここで道が分かれる（第133便）。
  //   ★ 写メ日記の用事は【出勤名簿を読まない】。★ 用の無いページを相手に読みに行かない。
  //   ★★ 「ログインできた」の確証は、日記の道では【魂セラピスト一覧が読めたこと】で取る。
  if (ctx.intent === 'diary_dryrun' || ctx.intent === 'diary_push' || ctx.intent === 'diary_auto'
      || ctx.intent === 'sokusera_push' || ctx.intent === 'sokusera_auto') {
    const t = buildEsutamaTherapistAdminRequest(cookie);
    return {
      kind: 'next',
      audits: [],
      note: 'エステ魂にログインできた。魂セラピストの一覧を読みます',
      next: { purpose: 'esutama_therapist_list', method: t.method, url: t.url, headers: t.headers, body: '', context: { ...ctx, cookie, esutamaCsrf: undefined } },
    };
  }

  // ★★ 第1557便: セラピストの並び順（sort_push）は【表示順の画面だけ】を読む
  if (ctx.intent === 'sort_push') {
    return {
      kind: 'next',
      audits: [],
      note: 'エステ魂にログインできた。セラピストの表示順の画面を読みます（★ まだ保存していない）',
      next: buildEsutamaSortReadStep(cookie, ctx),
    };
  }

  // ★★ 第1811便: エステ魂【オプション】の投稿（リアルタイム集客）。★ 新規投稿の画面を読む（まだ送っていない）
  if ((ctx.intent === 'bump_auto' || ctx.intent === 'bump_push') && ctx.esutamaPost) {
    return {
      kind: 'next',
      audits: [],
      note: 'エステ魂にログインできた。投稿（' + ctx.esutamaPost.key + '）の画面を読みます（★ まだ送っていない）',
      next: buildEsutamaPostReadStep(cookie, ctx),
    };
  }

  // ★★ 第1799便: エステ魂【オプション】（文脈に esutamaOpt がある bump_*）は【そのオプションの画面だけ】を読む
  if ((ctx.intent === 'bump_auto' || ctx.intent === 'bump_push') && ctx.esutamaOpt) {
    return {
      kind: 'next',
      audits: [],
      note: 'エステ魂にログインできた。オプション（' + ctx.esutamaOpt.key + '）の画面を読みます（★ まだ押していない）',
      next: buildEsutamaOptReadStep(cookie, ctx),
    };
  }

  // ★★ 第1314便: 集客ワンクリックアピール（bump_auto / bump_push）は【アピールの画面だけ】を読む
  if (ctx.intent === 'bump_auto' || ctx.intent === 'bump_push') {
    return {
      kind: 'next',
      audits: [],
      note: 'エステ魂にログインできた。集客ワンクリックアピールの画面を読みます（★ まだ押していない）',
      next: buildEsutamaAppealReadStep(cookie, ctx),
    };
  }

  // ★★★ 写真（第243便）は【出勤名簿もセラピスト設定も読まない】。
  //   ★ 要るのは **その人の編集ページ**だけ（枠の状態と ctk）。★ 用の無いページを相手に読みに行かない。
  // ★★★ プロフィール更新（第430便）も【その人の編集ページだけ】を読む
  if (ctx.intent === 'cast_edit') {
    return {
      kind: 'next',
      audits: [],
      note: 'エステ魂にログインできた。編集ページを読みます（★ まだ1文字も送っていない）',
      next: buildEsutamaCastEditReadStep(cookie, { ...ctx, esutamaCsrf: undefined }),
    };
  }
  if (ctx.intent === 'cast_photo') {
    return {
      kind: 'next',
      audits: [],
      note: 'エステ魂にログインできた。写真の枠を読みます（★ まだ1枚も送っていない）',
      next: buildEsutamaPhotoReadStep(cookie, { ...ctx, esutamaCsrf: undefined }),
    };
  }

  // ★★★ 非表示（第229便）と 新規登録（第232便）は【出勤名簿を読まない】。
  //   ★ 表示状態も「もう居るか」も、セラピスト設定（/admin/cast/）にしか無い。
  // ★ 第1864便: 削除（girl_delete）も、セラピスト設定を読んでから
  if (ctx.intent === 'cast_hide' || ctx.intent === 'cast_create' || ctx.intent === 'girl_delete') {
    const c = buildEsutamaCastListRequest(cookie);
    return {
      kind: 'next',
      audits: [],
      note: 'エステ魂にログインできた。セラピスト設定を読みます（★ まだ1文字も変えていない）',
      next: { purpose: 'esutama_cast_list', method: c.method, url: c.url, headers: c.headers, body: '', context: { ...ctx, cookie, esutamaCsrf: undefined } },
    };
  }

  const next = buildEsutamaRosterRequest(cookie);
  return {
    kind: 'next',
    audits: [],   // ★ 名簿が読めた段で「ログインできた」を記録する（確証がそこで出る）
    note: 'エステ魂にログインできた（REDIRECT_OK）',
    next: { purpose: 'esutama_roster', method: next.method, url: next.url, headers: next.headers, body: '', context: { ...ctx, cookie, esutamaCsrf: undefined } },
  };
}

// ────────────────────────── ③ 名簿 ──────────────────────────

export function afterEsutamaRoster(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const flowId = ctx.flowId;
  if (redirectedToLogin(input)) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: 'エステ魂にログインできませんでした（ログイン画面へ戻されました）', detail: { httpStatus: input.status, reason: 'back_to_login', flowId } }],
      '名簿がログイン画面へ戻された＝ログインできていない',
    );
  }
  if (input.status >= 300) {
    return stop(
      [{ event: 'read_girls', outcome: 'failed', summary: 'エステ魂のセラピスト一覧を開けませんでした', detail: { httpStatus: input.status, reason: 'http_error', flowId } }],
      '名簿の応答が ' + input.status + ' だった',
    );
  }
  const parsed = parseEsutamaRoster(input.body);
  if (parsed.rows.length === 0) {
    return stop(
      [{ event: 'read_girls', outcome: 'failed', summary: 'エステ魂のセラピスト一覧を読み取れませんでした（画面の作りが変わった可能性があります）', detail: { httpStatus: input.status, reason: 'parse_empty', flowId } }],
      '名簿を1人も読み取れなかった: ' + (parsed.warnings[0] ?? '理由不明'),
    );
  }
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);
  // ★★★★ 【第270便】登録のあとの読み直し（createRosterRefresh）は、ログインはもう済んでいる。★ 記録は1行だけ。
  //   ★ 「ログインしました」を2回書かない。★ 写しの保存は呼び出し側（kind は同じ 'esutama_roster'）。
  if (ctx.createRosterRefresh === true) {
    return {
      kind: 'esutama_roster',
      rows: parsed.rows,
      warnings: parsed.warnings,
      context: { ...ctx, cookie },
      audits: [
        { event: 'read_girls', outcome: 'ok', summary: '登録のあと、エステ魂の名簿を読み直しました（' + parsed.rows.length + '人）', detail: { count: parsed.rows.length, afterCreate: true, warnings: parsed.warnings.length, flowId } },
      ],
      note: '登録のあと名簿を読み直した（' + parsed.rows.length + '人）',
    };
  }
  return {
    kind: 'esutama_roster',
    rows: parsed.rows,
    warnings: parsed.warnings,
    context: { ...ctx, cookie },
    audits: [
      { event: 'login', outcome: 'ok', summary: 'エステ魂にログインしました', detail: { flowId } },
      { event: 'read_girls', outcome: 'ok', summary: 'エステ魂のセラピストを ' + parsed.rows.length + '人 読み取りました', detail: { count: parsed.rows.length, warnings: parsed.warnings.length, flowId } },
    ],
    note: 'エステ魂の名簿 ' + parsed.rows.length + '人',
  };
}

// ───────────── ★★★ 非表示にする（第229便・2026-09-09） ─────────────
//
// ★★★ 段: login → esutama_cast_list（状態と ctk）→ esutama_cast_hide → esutama_cast_list（照合）
//
// ★★ 「非表示」と「表示に戻す」は **口が別**（cast_disabled / cast_enable・2026-09-09 実測）。
//   ★ だからトグルの取り違え事故は起きない。★ それでも状態を読むのは
//     ①「すでに非表示です」と記録に書くため ②押したあとの照合のため。
// ★★★ 成否は【応答では判定しない】。★ もう一度読み直して disabled が付いたことを確かめる。

export function afterEsutamaCastList(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const flowId = ctx.flowId;
  if (redirectedToLogin(input)) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: 'エステ魂にログインできませんでした（ログイン画面へ戻されました）', detail: { httpStatus: input.status, reason: 'back_to_login', flowId } }],
      'セラピスト設定がログイン画面へ戻された＝ログインできていない',
    );
  }
  if (input.status >= 300) {
    return stop(
      [{ event: 'read_girls', outcome: 'failed', summary: 'エステ魂のセラピスト設定を開けませんでした', detail: { httpStatus: input.status, reason: 'http_error', flowId } }],
      'セラピスト設定の応答が ' + input.status + ' だった',
    );
  }

  const parsed = parseEsutamaCastList(input.body);
  if (parsed.rows.length === 0) {
    return stop(
      [{ event: 'read_girls', outcome: 'failed', summary: 'エステ魂のセラピスト設定を読み取れませんでした（画面の作りが変わった可能性があります）', detail: { httpStatus: input.status, reason: 'parse_empty', flowId } }],
      'セラピスト設定を1人も読み取れなかった: ' + (parsed.warnings[0] ?? '理由不明'),
    );
  }

  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);

  // ★★★ 新規登録の道はここで分かれる（第232便）。★ 非表示の判定には一切触れない
  if (ctx.intent === 'cast_create') return castCreateAfterList(parsed.rows, input.body, cookie, ctx);
  // ★ 第1864便: 削除の道（非表示の判定には触れない）
  if (ctx.intent === 'girl_delete') return castDeleteAfterList(parsed.rows, input.body, cookie, ctx);

  const castId = String(ctx.hideCastId ?? '');
  const found = parsed.rows.find((r) => r.castId === castId) ?? null;

  // ── 2回目: 照合 ────────────────────────────────────────────
  if (ctx.hideStage === 'verify') {
    const who = ctx.hideName ? ctx.hideName + 'さん' : 'cast_id ' + castId;
    if (found === null) {
      // ★ 居なくなっている。★ 非表示にしたつもりが消えた、という最悪の形を見逃さない
      return stop(
        [{ event: 'hide_cast', outcome: 'failed', summary: who + 'がエステ魂の一覧から居なくなりました（非表示ではなく消えた可能性があります）', detail: { castId, name: ctx.hideName ?? null, reason: 'gone', flowId } }],
        '非表示のあと、その cast_id が一覧から消えていた',
      );
    }
    if (!found.disabled) {
      return stop(
        [{ event: 'hide_cast', outcome: 'failed', summary: who + 'をエステ魂で非表示にできませんでした（まだ表示中です）', detail: { castId, name: found.name, reason: 'still_shown', flowId } }],
        '非表示を送ったが、読み直すとまだ表示中だった',
      );
    }
    return {
      kind: 'done',
      audits: [{
        event: 'hide_cast', outcome: 'ok',
        summary: who + 'をエステ魂で非表示にしました',
        detail: { castId, name: found.name, people: parsed.rows.length, flowId },
      }],
      note: '非表示を確認した（' + parsed.rows.length + '名を読み直した）',
    };
  }

  // ── 1回目: これから非表示にする ──────────────────────────────
  if (!/^\d{1,12}$/.test(castId)) {
    return stop(
      [{ event: 'hide_cast', outcome: 'stopped', summary: '非表示にする相手が指定されていないため、何もしませんでした', detail: { reason: 'no_cast_id', flowId } }],
      '非表示にする相手（cast_id）が文脈に入っていない',
    );
  }
  if (found === null) {
    return {
      kind: 'done',
      audits: [{ event: 'hide_cast', outcome: 'stopped', summary: 'cast_id ' + castId + ' はエステ魂の一覧に居ないため、何もしませんでした', detail: { castId, people: parsed.rows.length, reason: 'not_listed', flowId } }],
      note: '一覧に居ないので非表示にしない（' + parsed.rows.length + '名を読んだ）',
    };
  }
  if (found.disabled) {
    // ★ すでに非表示。★ 押さない（押しても口が違うので逆にはならないが、無駄な書き込みをしない）
    return {
      kind: 'done',
      audits: [{ event: 'hide_cast', outcome: 'stopped', summary: found.name + 'さんは、すでにエステ魂で非表示です', detail: { castId, name: found.name, reason: 'already_hidden', flowId } }],
      note: 'すでに非表示なので何もしない',
    };
  }
  const ctk = readEsutamaCsrf(input.body);
  if (!ctk) {
    return stop(
      [{ event: 'hide_cast', outcome: 'failed', summary: 'エステ魂の画面から必要な値を読み取れなかったため、非表示にしませんでした', detail: { castId, name: found.name, reason: 'no_ctk', flowId } }],
      'セラピスト設定から ctk（#csrf_footer）を拾えなかった',
    );
  }

  const req = buildEsutamaCastDisableRequest(cookie, castId, ctk);
  return {
    kind: 'next',
    audits: [
      { event: 'login', outcome: 'ok', summary: 'エステ魂にログインしました', detail: { flowId } },
      { event: 'read_girls', outcome: 'ok', summary: 'エステ魂のセラピストを ' + parsed.rows.length + '人 読み取りました', detail: { count: parsed.rows.length, flowId } },
    ],
    note: found.name + 'さん（cast_id ' + castId + '）を非表示にします',
    next: {
      purpose: 'esutama_cast_hide',
      method: req.method, url: req.url, headers: req.headers, body: req.body ?? '',
      context: { ...ctx, cookie, hideStage: 'verify', hideName: found.name },
    },
  };
}

/**
 * 非表示の POST の応答。
 * ★★ ここでは成否を判定しない。★ もう一度読み直して照合する（駅ちかの削除と同じ作法）。
 */
export function afterEsutamaCastHide(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const flowId = ctx.flowId;
  if (redirectedToLogin(input)) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: 'エステ魂のセッションが切れました（非表示は行われていません）', detail: { httpStatus: input.status, reason: 'back_to_login', flowId } }],
      '非表示の応答がログイン画面へ戻された',
    );
  }
  if (input.status >= 400) {
    return stop(
      [{ event: 'hide_cast', outcome: 'failed', summary: 'エステ魂の非表示で想定外の応答がありました', detail: { castId: ctx.hideCastId ?? null, httpStatus: input.status, reason: 'http_error', flowId } }],
      '非表示の応答が ' + input.status + ' だった',
    );
  }
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);
  const c = buildEsutamaCastListRequest(cookie);
  return {
    kind: 'next',
    audits: [],
    note: '非表示を送った。★ 成否は読み直して確かめる（応答では判定しない）',
    next: { purpose: 'esutama_cast_list', method: c.method, url: c.url, headers: c.headers, body: '', context: { ...ctx, cookie, hideStage: 'verify' } },
  };
}

// ───────── ★★★ セラピストを1人 登録する（第232便・2026-09-09）─────────
//
// ★★★ 段: login → esutama_cast_list（もう居ないか＋いまの顔ぶれ）
//            → esutama_cast_form（65部品を読む）→ esutama_cast_create → esutama_cast_list（照合＋cast_id回収）
//
// ★★★ **相手に人を増やす。** ★ だから作法を重ねてある:
//   ① 送る前にセラピスト設定を読み、**同じ名前の人がもう居ないか**を確かめる（居たら作らない）
//   ② そのとき **いまの cast_id を全部 控える**。★ 照合で「増えた1人」を特定するため
//   ③ フォームを毎回読み、**名前・特徴・年齢・サイズだけ差し替えて**返す（決め打ちしない）
//   ④ 押したあと **もう一度読み直し、本当に増えたか**を照合する。★ 応答では判定しない
//   ★★ 名前ではなく **「前に無かった cast_id」** で新しい人を特定する。★ 同名の取り違えを避ける

/** ★ 1回目: もう居ないかを見て、フォームを読みに行く */
function castCreateAfterList(
  rows: ReadonlyArray<{ castId: string; name: string; disabled: boolean }>,
  body: string,
  cookie: string,
  ctx: RelayFlowContext,
): FlowOutcome {
  const flowId = ctx.flowId;
  const want = String(ctx.createValues?.name ?? '').trim();

  // ── 2回目: 照合して cast_id を回収 ──────────────────────────
  if (ctx.createStage === 'verify') {
    const before = new Set(ctx.createBeforeIds ?? []);
    const fresh = rows.filter((r) => !before.has(r.castId));
    if (fresh.length === 0) {
      return stop(
        [{ event: 'create_cast', outcome: 'failed', summary: want + 'さんをエステ魂に登録できませんでした（一覧に増えていません）', detail: { name: want, people: rows.length, reason: 'not_created', flowId } }],
        '登録を送ったが、読み直しても人数が増えていない',
      );
    }
    // ★ 増えたのが2人以上＝こちらの知らない登録が同時に起きた。★ 名前で1人に絞れなければ止める
    // ★★★ 第1290便（2026-10-07）: 増えたのが1人でも、【名前が合うときだけ】その番号を結ぶ。
    //   ★ 直す前は「増えたのが1人ならその方」。こちらの登録が通らず、同じ数分の間に店舗様が相手サイトで別の方を足していると、
    //     その別の方の番号を結んでいた＝そのあとの更新・削除が別の方に当たる（★ 取り返しがつかないほうへ倒さない）。
    //   ★ 比べ方は、登録の前の「もう居ないか」と同じ normalizeName（★ 物差しを2つ持たない）。
    //   ★ 過去の登録（2026-10-07 までの本番の2件＋試し21件）は、相手サイトの名前がこちらの名前のまま載っていた。
    const byName = fresh.filter((r) => normalizeName(r.name) === normalizeName(want));
    const hit = byName.length === 1 ? byName[0] : null;
    if (hit === null && fresh.length === 1) {
      return stop(
        [{
          event: 'create_cast', outcome: 'failed',
          summary: 'エステ魂で1名増えていましたが、名前が「' + fresh[0].name + '」で、登録しようとした「' + want + '」と違うため、連携していません。エステ魂の画面でご確認ください',
          detail: { name: want, added: 1, addedName: fresh[0].name, addedCastId: fresh[0].castId, reason: 'name_mismatch', flowId },
        }],
        '増えた1人の名前が、登録しようとした名前と違う（★ 結ばない）',
      );
    }
    if (hit === null) {
      return stop(
        [{ event: 'create_cast', outcome: 'failed', summary: 'エステ魂で増えた方が' + fresh.length + '名あり、どれを登録したのか決められませんでした', detail: { name: want, added: fresh.length, reason: 'ambiguous', flowId } }],
        '増えた人が複数あり、名前でも1人に絞れなかった（★ 番号は記録に残す）',
      );
    }
    const createdAudit: FlowAudit = {
      event: 'create_cast', outcome: 'ok',
      summary: hit.name + 'さんをエステ魂に登録しました',
      detail: {
        name: hit.name, castId: hit.castId, people: rows.length,
        // ★★★★★ 第267便: 写真を送らなかったなら、その理由も残す（★ 黙って落とさない・駅ちかの第250便と同じ）
        ...(ctx.createPhotoSkip ? { photoSkip: String(ctx.createPhotoSkip).slice(0, 120) } : {}),
        flowId,
      },
    };
    // ★★★ ここで初めて「この人の番号はこれ」と言える。★ 表に書くのは呼び出し側（DBを触るのはあちら）
    const created = { therapistId: Number(ctx.createTherapistId ?? 0), castId: hit.castId, name: hit.name };

    // ★★★★★★ 【第267便】写真の材料（castPhotoFile）が文脈に入っていれば、**そのまま写真の流れへ続ける**。
    //   ★ 駅ちかの第249便（girlCreateAfterGirls）と同じ形。★ 入っていなければ今までどおりここで終わり。
    //   ★★ 送る相手の cast_id は **いま読み直して確かめた hit.castId**（★ 応答から拾った番号ではない・第46便 §35）。
    //   ★★ 枠は選ばない。★ エステ魂がいちばん小さい空き枠へ詰める（第245便）。★ 登録直後は全枠空きなので枠1＝トップ画像になる。
    //   ★★★★★★ `mediaCreated` を**ここで**返すのが要。★ 写真の段で止まっても番号は表に書かれる。
    //     ★ 書かれないまま終わると、次に同じ人を送ろうとして**もう1人作る**（二重掲載・禁則269）。
    if (ctx.castPhotoFile) {
      return {
        kind: 'next',
        audits: [createdAudit],
        note: 'エステ魂に登録できた（cast_id ' + hit.castId + '）。★ 続けて写真を1枚送ります（枠は空き枠へ詰められます）',
        // ★ ここから先は cast_photo の流れそのもの（第243便）。★ 段名（esutama_photo_form …）で分かれるので intent は変えない
        next: buildEsutamaPhotoReadStep(cookie, {
          ...ctx,
          castPhotoCastId: hit.castId,
          castPhotoTherapistId: created.therapistId,
          esutamaCsrf: undefined,
        }),
        mediaCreated: created,
      };
    }

    // ★★★★★ 【第270便】写真が無いときも、ここで終わらずに**名簿を読み直す**（★ 写真ありは写真の照合のあとで同じことをする）。
    //   ★ 画面が見ている写しは「作る前」のまま。★ 読み直さないと、登録できた方が「いません」に見える（2026-09-11 16:15）。
    //   ★ `mediaCreated` はここで返す（★ 名簿の段で止まっても番号は表に書かれる）。
    return {
      kind: 'next',
      audits: [createdAudit],
      note: 'エステ魂に登録できた（cast_id ' + hit.castId + '・' + rows.length + '名を読み直した）。★ 続けて名簿を読み直します',
      next: buildEsutamaRosterRefreshStep(cookie, ctx),
      mediaCreated: created,
    };
  }

  // ── 1回目 ──────────────────────────────────────────────
  if (!want) {
    return stop(
      [{ event: 'create_cast', outcome: 'stopped', summary: '登録する方が指定されていないため、何もしませんでした', detail: { reason: 'no_name', flowId } }],
      '登録する名前が文脈に入っていない',
    );
  }
  // ★★★ 同じ名前がもう居たら作らない。★ 二重掲載を自分で作らないための止め
  const same = rows.find((r) => normalizeName(r.name) === normalizeName(want)) ?? null;
  if (same) {
    // ★ 第1495便: 同じ名前が【ちょうど1人】なら、番号を呼び出し側へ渡す（結ぶかは呼び出し側が番号の空きを見て決める）。
    //   ★ 駅ちかの girlCreateAfterGirls と同じ形。★ 非表示の方でも渡す（結びつけておけば「公開」で戻せる）。
    const sameCount = rows.filter((r) => normalizeName(r.name) === normalizeName(want)).length;
    const therapistId = Number(ctx.createTherapistId ?? 0);
    const canOffer = sameCount === 1 && therapistId > 0;
    return {
      kind: 'done',
      audits: [{
        event: 'create_cast', outcome: 'stopped',
        summary: want + 'さんは、すでにエステ魂に居ます（cast_id ' + same.castId + '）。登録しませんでした',
        detail: { name: want, castId: same.castId, disabled: same.disabled, reason: 'already_listed', sameCount, flowId },
      }],
      note: 'すでに同じ名前が居るので登録しない（' + (same.disabled ? '★ その方はいま非表示' : '表示中') + '）'
        + (canOffer ? '（★ 番号を結びつけられるか、呼び出し側が見る）' : sameCount > 1 ? '（★ 同名が' + sameCount + '人・結ばない）' : ''),
      ...(canOffer ? { mediaFound: { therapistId, castId: same.castId, name: want, mediaName: same.name } } : {}),
    };
  }
  if (!readEsutamaCsrf(body)) {
    // ★ ここで拾えないのは「読めていない」しるし。★ フォームへ進む前に止める
    return stop(
      [{ event: 'create_cast', outcome: 'failed', summary: 'エステ魂の画面を読み取れなかったため、登録しませんでした', detail: { name: want, reason: 'no_ctk', flowId } }],
      'セラピスト設定から ctk を拾えなかった',
    );
  }
  const req = buildEsutamaCastFormRequest(cookie);
  return {
    kind: 'next',
    audits: [
      { event: 'login', outcome: 'ok', summary: 'エステ魂にログインしました', detail: { flowId } },
      { event: 'read_girls', outcome: 'ok', summary: 'エステ魂のセラピストを ' + rows.length + '人 読み取りました', detail: { count: rows.length, flowId } },
    ],
    note: want + 'さんはまだ居ない。追加フォームを読みます（★ まだ1文字も送っていない）',
    next: {
      purpose: 'esutama_cast_form',
      method: req.method, url: req.url, headers: req.headers, body: '',
      // ★★★ いまの顔ぶれを控える。★ これが「増えた1人」を見つける物差しになる
      context: { ...ctx, cookie, createBeforeIds: rows.map((r) => r.castId) },
    },
  };
}

/**
 * 追加フォームを読んだあと。★ ここで**初めて送る形を組み立てる**。
 * ★★ 組み立てが例外を投げたら【送らない】。★ 例外の文言をそのまま記録に残す（人が読んで直せるように）。
 */
export function afterEsutamaCastForm(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const flowId = ctx.flowId;
  const want = String(ctx.createValues?.name ?? '').trim();
  if (redirectedToLogin(input)) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: 'エステ魂のセッションが切れました（登録は行っていません）', detail: { httpStatus: input.status, reason: 'back_to_login', flowId } }],
      '追加フォームがログイン画面へ戻された',
    );
  }
  if (input.status >= 300) {
    return stop(
      [{ event: 'create_cast', outcome: 'failed', summary: 'エステ魂の追加フォームを開けませんでした', detail: { name: want, httpStatus: input.status, reason: 'http_error', flowId } }],
      '追加フォームの応答が ' + input.status + ' だった',
    );
  }
  const form = parseEsutamaCastForm(input.body);
  if (form.fields.length === 0 || form.warnings.length > 0) {
    return stop(
      [{ event: 'create_cast', outcome: 'failed', summary: 'エステ魂の追加フォームを読み取れませんでした（画面の作りが変わった可能性があります）', detail: { name: want, reason: 'parse_failed', note: form.warnings[0] ?? null, flowId } }],
      '追加フォームを読めなかった: ' + (form.warnings[0] ?? '欄が1つも無い'),
    );
  }
  const values = ctx.createValues;
  if (!values) {
    return stop(
      [{ event: 'create_cast', outcome: 'stopped', summary: '送る内容が無いため、登録しませんでした', detail: { reason: 'no_values', flowId } }],
      '送る内容が文脈に入っていない',
    );
  }

  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);
  let req;
  try {
    req = buildEsutamaCastCreateRequest(cookie, form, values);
  } catch (e) {
    // ★★★ 組み立てが止めた＝送ってはいけない形だった。★ 理由をそのまま人に見せる
    const why = e instanceof Error ? e.message : String(e);
    return stop(
      [{ event: 'create_cast', outcome: 'stopped', summary: want + 'さんの登録を止めました（' + why + '）', detail: { name: want, reason: 'blocked', note: why, flowId } }],
      '組み立てが止めた: ' + why,
    );
  }
  return {
    kind: 'next',
    audits: [],
    note: want + 'さんをエステ魂に登録します（特徴タグ ' + (values.typeIds ?? []).join(',') + '）',
    next: {
      purpose: 'esutama_cast_create',
      method: req.method, url: req.url, headers: req.headers, body: req.body ?? '',
      context: { ...ctx, cookie, createStage: 'verify' },
    },
  };
}

/**
 * 登録の POST の応答。
 * ★★ ここでは成否を判定しない。★ もう一度一覧を読んで、本当に増えたかを照合する（非表示と同じ作法）。
 */
export function afterEsutamaCastCreate(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const flowId = ctx.flowId;
  const want = String(ctx.createValues?.name ?? '').trim();
  if (redirectedToLogin(input)) {
    return stop(
      [{ event: 'login', outcome: 'failed', summary: 'エステ魂のセッションが切れました（登録できたか分かりません）', detail: { name: want, httpStatus: input.status, reason: 'back_to_login', flowId } }],
      '登録の応答がログイン画面へ戻された',
    );
  }
  if (input.status >= 400) {
    return stop(
      [{ event: 'create_cast', outcome: 'failed', summary: 'エステ魂の登録で想定外の応答がありました', detail: { name: want, httpStatus: input.status, reason: 'http_error', flowId } }],
      '登録の応答が ' + input.status + ' だった',
    );
  }
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);
  const c = buildEsutamaCastListRequest(cookie);
  return {
    kind: 'next',
    audits: [],
    note: '登録を送った。★ 成否は読み直して確かめる（応答では判定しない）',
    next: { purpose: 'esutama_cast_list', method: c.method, url: c.url, headers: c.headers, body: '', context: { ...ctx, cookie, createStage: 'verify' } },
  };
}

// ────────────────────────── ④ 出勤表（読む→当てる） ──────────────────────────

function currentPerson(ctx: RelayFlowContext): EsutamaPerson | null {
  const people = ctx.esutamaPeople ?? [];
  const i = ctx.esutamaIndex ?? 0;
  return people[i] ?? null;
}

/** 次の人の出勤表 GET を積む。居なければ done */
export function nextEsutamaPerson(ctx: RelayFlowContext, audits: FlowAudit[], note: string): FlowOutcome {
  const people = ctx.esutamaPeople ?? [];
  const i = (ctx.esutamaIndex ?? 0) + 1;
  if (i >= people.length) {
    const changed = ctx.esutamaChanged ?? 0;
    const saved = ctx.esutamaSaved ?? 0;
    const pushing = isPushing(ctx);
    const diffs = ctx.esutamaDiffs ?? [];
    const blocked = ctx.esutamaBlocked ?? [];
    const plan: EsutamaPlanSummary = {
      window: ctx.esutamaWindow ?? [],
      diffs,
      blocked,
      notes: ctx.esutamaNotes ?? [],
      people: people.length,
      changed,
      saved,
      /**
       * ★★★★ 【第393便】（2026-09-15）sendable の意味を駅ちかとそろえた。
       *
       * ★★★ 何が起きていたか — エステ魂だけ「自動更新にできない」状態で詰んでいた。
       *   ★ ここは `diffs.length > 0`（＝送るものがある）を sendable としていた。
       *     ★ 駅ちかの planWork は `sendable: plan.ok`（＝止めた理由が無い）。
       *     ★★ 同じ media_work_plans.sendable に【違う意味】を書いていた。
       *   ★ 第331便で「一致を確かめただけでも1回目の承認とみなす」を入れたが、
       *     その条件は `change_count === 0 && sendable === true`（readWriteHistory）。
       *     ★★ エステ魂は一致すると sendable が false になるので、この道が永久に通らない。
       *       → 送るものが無いのに「送れないから自動にできない」。★ 第331便が塞いだ穴が、
       *         エステ魂にだけ残っていた（★ 2026-09-16 00:33/00:34・ラビリンス様で発現）。
       *   ★★★ しかも blocked が空なので、画面には【理由が1つも出なかった】。
       *
       * ★ 直し方 — ここは「止めた理由が無い」を書く。★ 「送るものがあるか」は change_count が持つ。
       *   ★ 0件で送られる心配は無い: startMediaWorkPush が change_count === 0 を先に断る。
       *   ★ blocked が居ても false にしない（★ 一部が結ばれていない店舗が送れなくなる）。
       */
      sendable: people.length > 0,
      fingerprint: esutamaFingerprint(diffs),
      // ★ 第1696便: 終わった時点でエステ魂に出勤が残っている方（次の計画が「全日休み」を送る相手を決める）
      activeCastIds: ctx.esutamaActive ?? [],
    };
    return {
      kind: 'done',
      esutamaPlan: plan,
      audits: [
        ...audits,
        pushing
          // ★ 第1748便（2026-11-06）: 駅ちかの planWork と同じ鍵（changes・targets・sendable）も書く。
          //   見張り（judgeWriteStall）と自動停止は isInSyncConfirmation でこの3つを見て「既に一致」と数える。
          //   エステ魂だけ people・changed しか書いていなかったので、変更なしで一致を確かめた回が数えられず、
          //   ラビリンス様に「エステ魂の反映が27時間止まっています」と誤って出ていた。
          ? { event: 'write_work', outcome: saved > 0 ? 'ok' : 'stopped', summary: saved > 0 ? 'エステ魂の出勤を ' + saved + '人ぶん 反映しました（' + people.length + '人を確認）' : 'エステ魂の出勤に変更はありませんでした（' + people.length + '人を確認）', detail: { people: people.length, saved, changed, changes: changed, targets: people.length, sendable: people.length > 0, flowId: ctx.flowId } }
          /**
           * ★★★★ 【第393便】（2026-09-16・カッキーさん）確認が終わった記録を 'stopped' から直した。
           *   ★★ ここは【送らずに終わるのが正常】な段（確認）。★ それを 'stopped' にしていたので、
             *     連携の記録に「途中で止めました」と並び、しかも【うまくいかなかったもの】に数えられていた。
           *   ★ 駅ちかの planWork は前から `plan.ok ? 'ok' : 'stopped'`。★ そちらにそろえる。
           *   ★★ 「できました」と読める心配は無い: 第393便で plan_* の 'ok' は
           *     画面で【確かめました】と出る（mediaLogView.outcomeLabel）。★ 送った段とは言い分ける。
           *   ★ 比べる相手が1人も居なければ、確かめられていないので 'stopped' のまま。
           */
          : { event: 'plan_work', outcome: people.length > 0 ? 'ok' : 'stopped', summary: 'エステ魂へ送る内容を確かめました（' + people.length + '人を確認、' + changed + '人に変更があります）。まだ送っていません', detail: { people: people.length, changed, changes: changed, targets: people.length, sendable: people.length > 0, flowId: ctx.flowId } },
      ],
      note: note + ' → 全員ぶん終わり（' + people.length + '人 / 変更' + changed + ' / 保存' + saved + '）',
    };
  }
  const p = people[i];
  const next = buildEsutamaWorkReadRequest(ctx.cookie, p.castId);
  return {
    kind: 'next',
    audits,
    note: note + ' → 次の人（' + (i + 1) + '/' + people.length + '）',
    next: { purpose: 'esutama_work_read', method: next.method, url: next.url, headers: next.headers, body: '', context: { ...ctx, esutamaIndex: i, esutamaExpect: undefined } },
  };
}

function readWorkPageOrStop(input: Input, ctx: RelayFlowContext, stage: string, todayISO: string): { page: EsutamaWorkPage } | { stop: FlowOutcome } {
  const flowId = ctx.flowId;
  if (redirectedToLogin(input)) {
    return { stop: stop([{ event: 'read_work', outcome: 'failed', summary: 'エステ魂のログインが切れました', detail: { httpStatus: input.status, reason: 'back_to_login', stage, flowId } }], '出勤表がログイン画面へ戻された') };
  }
  if (input.status >= 300) {
    return { stop: stop([{ event: 'read_work', outcome: 'failed', summary: 'エステ魂の出勤表を開けませんでした', detail: { httpStatus: input.status, reason: 'http_error', stage, flowId } }], '出勤表の応答が ' + input.status + ' だった') };
  }
  const page = parseEsutamaWorkPage(input.body);
  const problems = checkEsutamaWorkPage(page);
  if (problems.length > 0) {
    return { stop: stop([{ event: 'read_work', outcome: 'failed', summary: 'エステ魂の出勤表を読み取れませんでした（画面の作りが変わった可能性があります）', detail: { httpStatus: input.status, reason: 'parse_failed', problems: problems.length, stage, flowId } }], '出勤表が送れる形でない: ' + problems.join(' / ')) };
  }
  const person = currentPerson(ctx);
  if (person && page.castId !== person.castId) {
    return { stop: stop([{ event: 'read_work', outcome: 'failed', summary: 'エステ魂の出勤表が別の人のものでした', detail: { reason: 'cast_mismatch', stage, flowId } }], '読んだ cast_id ' + page.castId + ' が計画の ' + person.castId + ' と違う') };
  }
  if ((page.days[0]?.date ?? '') !== todayISO) {
    // ★★★ 第112便（2026-09-03）: 【何日とずれたか】を監査に残す。
    //   ★ これまでは reason だけで、相手の1日目が何日だったかが**どこにも残らなかった**。
    //     ★ note には書いていたが、note は VPS への応答に混ざって消える
    //       （relay.sh は ok:false のときしかログに書かない）。
    //   ★★ 「止めた」ことは分かるのに「何とずれたか」が分からないと、
    //     深夜の切り替わり時刻のような **相手の性質** を、何度流しても絞れない。
    //   ★ どちらもただの日付。★ 秘密でも宛先でもないので detail に入れてよい。
    return { stop: stop([{ event: 'read_work', outcome: 'failed', summary: 'エステ魂の出勤表の1日目がこちらの今日と違うため止めました', detail: { reason: 'date_shifted', mediaFirstDate: page.days[0]?.date ?? '', fukuesToday: todayISO, stage, flowId } }], '1日目 ' + (page.days[0]?.date ?? '') + ' ≠ 今日 ' + todayISO) };
  }
  return { page };
}

/**
 * エステ魂の表の1日目にあたる日（'YYYY-MM-DD'）。★ 文脈の startedAt から決める（純粋にするため）。
 *
 * ★★★ 第150便（2026-09-05）: ここは【暦日】だった。★ それが間違いだった。
 *   ★ 実測（salon_media_audit の date_shifted・第112便が残した mediaFirstDate より）:
 *
 *     09/04 00:01 / 01:01 / 02:01 / 03:01 / 04:01 / 05:01 と 09/05 00:20 の【7回とも】
 *     相手の1日目 = こちらの今日 − 1日。★ 06:01 の周は1度も落ちていない。
 *
 *   ★★ つまり **エステ魂の1日は午前6時に始まる**。★ フクエスと同じ（DAY_START_HOUR）。
 *   ★★★ しかもフクエスの `therapist_schedules.schedule_date` は元から営業日。
 *     ★ 暦日で窓を取ると、深夜0〜6時は【いま出勤中の日】を窓から落としていた。
 *     ★ 守り（1日目の照合）が止めてくれていたので、ずれた書き込みは起きていない。
 *
 *   ★ 決め方はここに書かない。正本は src/lib/dutyStatus.ts の businessDateJSTFrom。
 */
export function esutamaTodayISO(ctx: RelayFlowContext, now?: number): string {
  const t = Number.isFinite(now) ? (now as number) : Date.parse(ctx.startedAt);
  return businessDateJSTFrom(t);
}

export function afterEsutamaWorkRead(input: Input, ctx: RelayFlowContext, now?: number): FlowOutcome {
  const flowId = ctx.flowId;
  const person = currentPerson(ctx);
  if (!person) return stop([], '計画に人が居ないのに出勤表を読んだ');
  const r = readWorkPageOrStop(input, ctx, 'read', esutamaTodayISO(ctx, now));
  if ('stop' in r) return r.stop;
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);
  const applied = applyEsutamaPerson(r.page, person);
  const d = applied.diff;
  const readAudit: FlowAudit = {
    event: 'read_work', outcome: 'ok',
    summary: 'エステ魂の出勤表を読みました（' + ((ctx.esutamaIndex ?? 0) + 1) + '人目）',
    // ★★★ 人ごとの読み取りは【こちらの作業ログ】。記録には残すが、店舗様の画面には出さない（第149便）。
    //   ★ 23人居れば23行並ぶ。★ 押したご本人が「何か動き続けている」と不安になった。
    //   ★ 何人を確認したかは、最後のまとめの1行に入っている。
    detail: { ...AUDIT_SHOP_HIDDEN, days: r.page.days.length, changes: d.changes.length, skipped: d.skipped.length, workingBefore: d.workingBefore, workingAfter: d.workingAfter, flowId },
  };
  // ★ 変わる日を1行ずつ（人の名前は出さない。castId と日付だけ）
  const lines = d.changes.map((c) => c.dateISO + ' ' + c.before + '→' + c.after);
  const skips = d.skipped.map((s) => s.dateISO + '（' + s.reason + '）');
  const changedCount = (ctx.esutamaChanged ?? 0) + (d.changed ? 1 : 0);
  // ★ 店舗の画面に出す「変わるところ」（第110便）。dayIndex は窓の添え字
  const window = ctx.esutamaWindow ?? [];
  const rows: EsutamaDiffRow[] = d.changes.map((c) => ({
    castId: d.castId, name: d.name, dayIndex: window.indexOf(c.dateISO), before: c.before, after: c.after,
  }));
  // ★★ 第1696便（A-1）: いまエステ魂に出勤（○）が残っているかを控える（送って照合できたら afterEsutamaWorkVerify が付け直す）
  const base: RelayFlowContext = {
    ...ctx, cookie, esutamaChanged: changedCount, esutamaDiffs: [...(ctx.esutamaDiffs ?? []), ...rows],
    esutamaActive: markEsutamaActive(ctx.esutamaActive, d.castId, d.workingBefore > 0),
  };

  if (!isPushing(ctx)) {
    const planAudit: FlowAudit = {
      event: 'plan_work', outcome: 'stopped',
      summary: (d.changed ? '変更 ' + d.changes.length + '日: ' + lines.join(' / ') : '変更なし') + (skips.length ? ' ／ 触らない: ' + skips.join(' ') : ''),
      // ★★ 同じ理由で隠す（第149便）。★ 変更の中身は「出勤を送る」の画面に表で出ている
      detail: { ...AUDIT_SHOP_HIDDEN, castId: d.castId, changes: d.changes.length, skipped: d.skipped.length, flowId },
    };
    return nextEsutamaPerson(base, [readAudit, planAudit], '試し打ち: ' + (d.changed ? '変更' + d.changes.length + '日' : '変更なし'));
  }
  if (!d.changed) {
    return nextEsutamaPerson(base, [readAudit], '変更なし');
  }
  // ★★★ 店舗が画面で承認した内容と同じか（第110便・人ごと）。★ 違えばその人は送らない（駅ちかの指紋と同じ守り）
  if (ctx.esutamaApproved !== undefined) {
    const want = ctx.esutamaApproved[d.castId];
    const got = esutamaPersonKey(rows);
    if (want === undefined || want !== got) {
      // ★ 送らなかったぶんは diffs に残る（画面に「送らずに残った」として出る）
      return nextEsutamaPerson(base, [readAudit, {
        event: 'write_work', outcome: 'stopped',
        summary: '内容が新しくなっていたため、この方の出勤は送りませんでした。「出勤をサイトへ」を開き直して、もう一度更新してください',   // ★ 第1294便: 「反映内容を確認」のボタンは、いまは無い
        detail: { castId: d.castId, reason: 'plan_changed', flowId },
      }], '承認した内容と違うので送らない');
    }
  }
  // ★★★ 無人（work_auto）の守り: その人の ○ が全部消える書き換えを、自動では送らない場合がある。
  //   ★★★ 第1274便（2026-10-07・カッキーさんの決定）: 止めるのは【フクエス側の出勤が全員ぶん空】のときだけ（ctx.esutamaHoldClears）。
  //     これまでは1人ずつ必ず止めていたので、当日欠勤と、非公開にした方の出勤が、エステ魂に残り続けていた。
  //     判断は lib/esutamaPlan.ts の shouldHoldEsutamaClears（計画の時点で決めて文脈に入れてある）。
  if (ctx.intent === 'work_auto' && ctx.esutamaHoldClears === true && d.workingBefore > 0 && d.workingAfter === 0) {
    return nextEsutamaPerson(base, [readAudit, {
      event: 'write_work', outcome: 'stopped',
      summary: 'コネックエフに出勤が1件も入っていないため、エステ魂の出勤を消す内容は自動では送りませんでした。「出勤をサイトへ」の「いますぐ更新する」で確認して送ってください',
      detail: { castId: d.castId, reason: 'auto_would_clear', workingBefore: d.workingBefore, flowId },
    }], '無人で全消しはしない（フクエス側が全員ぶん空）');
  }
  // ★★ 送る。読んだ表そのもの（当てたあと）を丸ごと送る
  let fields: Array<[string, string]>;
  try {
    fields = buildEsutamaPayload(applied.page);
  } catch (e) {
    return stop([readAudit, { event: 'write_work', outcome: 'failed', summary: 'エステ魂へ送る形を組み立てられませんでした', detail: { reason: 'payload_failed', flowId } }], String((e as Error).message));
  }
  const next = buildEsutamaWorkSaveRequest(cookie, person.castId, fields);
  return {
    kind: 'next',
    audits: [readAudit],
    note: '保存を積む（変更' + d.changes.length + '日: ' + lines.join(' / ') + '）',
    next: {
      purpose: 'esutama_work_save', method: next.method, url: next.url, headers: next.headers, body: next.body ?? '',
      context: { ...base, esutamaExpect: d.changes.map((c) => ({ dateISO: c.dateISO, after: c.after })) },
    },
  };
}

// ────────────────────────── ⑤ 保存の応答 ──────────────────────────

export function afterEsutamaWorkSave(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const flowId = ctx.flowId;
  const person = currentPerson(ctx);
  if (!person) return stop([], '計画に人が居ないのに保存した');
  const j = input.status >= 400 ? null : parseEsutamaJson(input.body);
  if (!j || j.kind !== 'ok') {
    const reason = !j ? 'http_error' : j.kind === 'redirect' ? 'back_to_login' : j.kind === 'error' ? 'rejected' : 'unexpected_response';
    return stop(
      [{
        event: 'write_work', outcome: 'failed',
        summary: reason === 'back_to_login' ? 'エステ魂のログインが切れたため、保存できませんでした' : reason === 'rejected' ? 'エステ魂が保存を受け付けませんでした' : 'エステ魂の保存の応答を読み取れませんでした',
        detail: { httpStatus: input.status, reason, castId: person.castId, bodyHead: (input.body ?? '').slice(0, 100), flowId },
      }],
      '保存の応答が OK でない（' + (j ? j.kind : input.status) + '）',
    );
  }
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);
  const next = buildEsutamaWorkReadRequest(cookie, person.castId);
  return {
    kind: 'next',
    audits: [],   // ★ 「反映した」は照合してから言う
    note: '保存 OK → 照合を積む',
    next: { purpose: 'esutama_work_verify', method: next.method, url: next.url, headers: next.headers, body: '', context: { ...ctx, cookie } },
  };
}

// ────────────────────────── ⑥ 照合 ──────────────────────────

export function afterEsutamaWorkVerify(input: Input, ctx: RelayFlowContext, now?: number): FlowOutcome {
  const flowId = ctx.flowId;
  const person = currentPerson(ctx);
  if (!person) return stop([], '計画に人が居ないのに照合した');
  const r = readWorkPageOrStop(input, ctx, 'verify', esutamaTodayISO(ctx, now));
  if ('stop' in r) return r.stop;
  const expect = ctx.esutamaExpect ?? [];
  const mismatches: string[] = [];
  for (const e of expect) {
    const day = r.page.days.find((d) => d.date === e.dateISO);
    const got = day ? esutamaDayLabel(day) : '（日が無い）';
    if (got !== e.after) mismatches.push(e.dateISO + ' 期待 ' + e.after + ' / 実際 ' + got);
  }
  if (mismatches.length > 0) {
    // ★★ 一致しなければ、その先の人へ進まない（同じ作りで送り続けない）
    return stop(
      [{ event: 'verify_work', outcome: 'failed', summary: 'エステ魂へ送った出勤が画面に反映されていません（' + mismatches.length + '日）。この先の送信を止めました', detail: { castId: person.castId, mismatches: mismatches.length, expected: expect.length, flowId } }],
      '照合が一致しない: ' + mismatches.join(' / '),
    );
  }
  const saved = (ctx.esutamaSaved ?? 0) + 1;
  const audit: FlowAudit = {
    event: 'verify_work', outcome: 'ok',
    summary: 'エステ魂に反映されました（' + expect.map((e) => e.dateISO.slice(5) + ' ' + e.after).join(' / ') + '）',
    detail: { castId: person.castId, days: expect.length, flowId },
  };
  // ★ 送れた人の行は「残り」から外す（第110便: 画面には送らずに残ったものだけを出す）
  const rest = (ctx.esutamaDiffs ?? []).filter((r) => r.castId !== person.castId);
  // ★ 第1696便: 送ったあとの表で付け直す（全日休みを送った方は、ここで控えから外れる）
  const active = markEsutamaActive(ctx.esutamaActive, person.castId, countEsutamaWorking(r.page) > 0);
  return nextEsutamaPerson({ ...ctx, esutamaSaved: saved, esutamaDiffs: rest, esutamaActive: active }, [audit], '照合 OK');
}

/**
 * ★★ 第1696便（A-1）: 「エステ魂に出勤（○）が残っている方」の控えを付け直す（純粋関数）。
 *   ★ 送らずに終わった方（変更なし・承認と違う・無人の全消し止め）は、読んだときの値のまま＝残っていれば控えに残り、次の周でまた消しに行く。
 */
export function markEsutamaActive(list: ReadonlyArray<string> | undefined, castId: string, working: boolean): string[] {
  const out = (list ?? []).filter((c) => c !== castId);
  if (working && castId) out.push(castId);
  return out;
}

/** 計画に入れる窓（今日〜13日後）。★ 表の日数と揃える。DB 側が出勤を読むときに使う */
export function esutamaWindowDates(todayISO: string, days = 14): string[] {
  const out: string[] = [];
  for (let i = 0; i < days; i++) out.push(addDays(todayISO, i));
  return out;
}

// ───────── ★★★ 第1864便: セラピストを1人 削除する（2026-11-09・カッキーさん・オイルクエスト様）─────────
//   段: login → esutama_cast_list（居るか＋ctk）→ esutama_cast_delete → esutama_cast_list（照合: 居なくなったか）
//   ★ 記録は駅ちかの削除と同じ event='delete_girl'（ok／stopped・not_listed）。コネックエフの削除の続き（girlDeleteFinish）がこれを見る。
//   ★ 戻せない。★ 成否は応答では判定せず、読み直して確かめる。
function castDeleteAfterList(rows: Array<{ castId: string; name: string }>, body: string, cookie: string, ctx: RelayFlowContext): FlowOutcome {
  const flowId = ctx.flowId;
  const castId = String(ctx.deleteCastId ?? '');
  const found = rows.find((r) => r.castId === castId) ?? null;
  if (ctx.deleteStage === 'verify') {
    const who = ctx.deleteName ? ctx.deleteName + 'さん' : 'cast_id ' + castId;
    if (found !== null) {
      return stop(
        [{ event: 'delete_girl', outcome: 'failed', summary: who + 'をエステ魂から削除できませんでした（まだ一覧にいます）', detail: { castId, name: found.name, reason: 'still_listed', flowId } }],
        '削除を送ったが、読み直すとまだ一覧に居た',
      );
    }
    return {
      kind: 'done',
      audits: [{ event: 'delete_girl', outcome: 'ok', summary: who + 'をエステ魂から削除しました', detail: { castId, name: ctx.deleteName ?? null, people: rows.length, flowId } }],
      note: '削除を確認した（' + rows.length + '名を読み直した）',
    };
  }
  if (!/^\d{1,12}$/.test(castId)) {
    return stop([{ event: 'delete_girl', outcome: 'stopped', summary: '削除する相手が指定されていないため、何もしませんでした', detail: { reason: 'no_cast_id', flowId } }], '削除する相手が文脈に無い');
  }
  if (found === null) {
    return {
      kind: 'done',
      audits: [{ event: 'delete_girl', outcome: 'stopped', summary: 'cast_id ' + castId + ' はエステ魂の一覧に居ないため、何もしませんでした', detail: { castId, people: rows.length, reason: 'not_listed', flowId } }],
      note: '一覧に居ないので削除しない',
    };
  }
  const ctk = readEsutamaCsrf(body);
  if (!ctk) {
    return stop([{ event: 'delete_girl', outcome: 'failed', summary: 'エステ魂の画面から必要な値を読み取れなかったため、削除しませんでした', detail: { castId, name: found.name, reason: 'no_ctk', flowId } }], 'ctk を拾えなかった');
  }
  const req = buildEsutamaCastDeleteRequest(cookie, castId, ctk);
  return {
    kind: 'next',
    audits: [{ event: 'login', outcome: 'ok', summary: 'エステ魂にログインしました', detail: { flowId } }],
    note: found.name + 'さん（cast_id ' + castId + '）を削除します',
    next: {
      purpose: 'esutama_cast_delete',
      method: req.method, url: req.url, headers: req.headers, body: req.body ?? '',
      context: { ...ctx, cookie, deleteStage: 'verify', deleteName: found.name },
    },
  };
}

/** 削除の POST の応答。★ 成否はここでは決めず、読み直して照合する */
export function afterEsutamaCastDelete(input: Input, ctx: RelayFlowContext): FlowOutcome {
  const flowId = ctx.flowId;
  if (redirectedToLogin(input)) {
    return stop([{ event: 'login', outcome: 'failed', summary: 'エステ魂のセッションが切れました（削除は行われていません）', detail: { httpStatus: input.status, reason: 'back_to_login', flowId } }], '削除の応答がログイン画面へ戻された');
  }
  if (input.status >= 400) {
    return stop([{ event: 'delete_girl', outcome: 'failed', summary: 'エステ魂の削除で想定外の応答がありました', detail: { castId: ctx.deleteCastId ?? null, httpStatus: input.status, reason: 'http_error', flowId } }], '削除の応答が ' + input.status);
  }
  const cookie = mergeCookies(ctx.cookie, input.headers['set-cookie'] as string | string[] | undefined);
  const c = buildEsutamaCastListRequest(cookie);
  return {
    kind: 'next',
    audits: [],
    note: '削除を送った。★ 成否は読み直して確かめる',
    next: { purpose: 'esutama_cast_list', method: c.method, url: c.url, headers: c.headers, body: '', context: { ...ctx, cookie, deleteStage: 'verify' } },
  };
}
