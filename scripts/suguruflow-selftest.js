// 公式HP「すぐるくん」の段（src/lib/suguruFlow.ts）の自己点検（第2178便・2026-12-22）。
//
// ★ にせの公式HP（マスの状態を持つだけ）を相手に、段を最後まで回す。
//   ① 読むだけ（試し打ち）… 違いを数えて計画を返す。1マスも送らない
//   ② 送る … 違うマスだけを1つずつ送り、読み直して同じになる
//   ③ 書き込みを開けていないあいだは、送る用事でも読むだけ
//   ④ 自動の周で、こちらの出勤が全員空なら「消すだけ」は送らない
//   ⑤ 保存の試し … 1マス入れて、必ず戻す（入らなかったときも・読み直せなかったときも）
//
//   使い方:  npm run check:suguruflow

const path = require('path');
const f = require(path.join(__dirname, '..', '_tmpcheck', 'suguruFlow.js'));

let fail = 0;
const eq = (name, got, want) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { console.log('NG ' + name + '\n   got  ' + a + '\n   want ' + b); fail++; }
  else console.log('ok ' + name);
};

const HOST = 'relaxation-spa-aillis.com';
const DATES = ['2026-12-22', '2026-12-23', '2026-12-24'];
const TIMES = ['10:00', '12:00', '18:00', '20:00', '25:00', '29:00'];

/** にせの公式HP。cells[番号][日付] = { attend, start, end } */
function makeSite(init, opts = {}) {
  const cells = JSON.parse(JSON.stringify(init));
  const posts = [];
  const page = () => {
    const opt = (v, t, sel) => '<option value="' + v + '"' + (sel ? ' selected' : '') + '>' + t + '</option>';
    let h = '<form><input type="hidden" name="token" value="0123456789abcdef0123456789abcdef01234567"><input type="hidden" name="start" value="' + DATES[0] + '"><table>';
    for (const id of Object.keys(cells)) {
      h += '<tr><td>x</td>';
      for (const d of DATES) {
        const c = cells[id][d];
        h += '<td>出勤 <input type="checkbox" name="' + d + '_' + id + '_attend" value="1"' + (c.attend ? ' checked' : '') + '>' +
          '<select name="' + d + '_' + id + '_start">' + opt('00:00', '', false) + TIMES.map((t) => opt(t, t, c.start === t)).join('') + '</select>' +
          '<select name="' + d + '_' + id + '_end">' + opt('00:00', '', false) + TIMES.map((t) => opt(t, t, c.end === t)).join('') + '</select></td>';
      }
      h += '</tr>';
    }
    return h + '</table></form>';
  };
  const respond = (req) => {
    if (req.method === 'GET') {
      if (opts.failGetAt && --opts.failGetAt === 0) return { status: 500, headers: {}, body: 'error' };
      return { status: 200, headers: {}, body: page() };
    }
    const p = Object.fromEntries(new URLSearchParams(req.body));
    posts.push(p);
    if (opts.ignorePosts) return { status: 200, headers: {}, body: '{"ln":"0","nn":"0"}' };
    if (opts.failPostFor === p.gal_id) return { status: 500, headers: {}, body: 'Internal Error' };
    cells[p.gal_id][p.date] = p.holiday === '1' ? { attend: false, start: '', end: '' } : { attend: true, start: p.start === '00:00' ? '' : p.start, end: p.end === '00:00' ? '' : p.end };
    return { status: 200, headers: {}, body: '{"ln":"1","nn":"0"}' };
  };
  return { cells, posts, respond };
}

/** 段を最後まで回す。first は最初の要求（purpose・method・url・body・context） */
function run(site, first, handlers) {
  let req = first; const audits = []; const purposes = [];
  for (let i = 0; i < 400; i += 1) {
    purposes.push(req.purpose);
    const out = handlers[req.purpose](site.respond(req), req.context);
    audits.push(...out.audits);
    if (out.kind !== 'next') return { out, audits, purposes };
    req = out.next;
  }
  throw new Error('終わらない');
}

const blank = { attend: false, start: '', end: '' };
const base = {
  '65': { '2026-12-22': { attend: true, start: '10:00', end: '18:00' }, '2026-12-23': blank, '2026-12-24': blank },
  '122': { '2026-12-22': { attend: true, start: '20:00', end: '29:00' }, '2026-12-23': { attend: true, start: '12:00', end: '18:00' }, '2026-12-24': blank },
  '274': { '2026-12-22': { attend: true, start: '', end: '29:00' }, '2026-12-23': blank, '2026-12-24': blank },
};
// コネックエフ（フクエス）のあるべき姿。違うのは 122 の 12/22（消す）・122 の 12/24（入れる）・274 の 12/22（開始を直す）の3マス
const want = {
  '2026-12-22': { '65': '10:00-18:00', '122': '─', '274': '25:00-29:00' },
  '2026-12-23': { '65': '─', '122': '12:00-18:00', '274': '─' },
  '2026-12-24': { '65': '─', '122': '10:00-18:00', '274': '─' },
};
const ctxOf = (intent, extra = {}) => ({
  flowId: 'f1', intent, cookie: 'a=b', suguruHost: HOST,
  suguruWindow: DATES, suguruWant: want, suguruNames: { '65': 'せら', '122': 'ゆい', '274': 'つきの' }, suguruPeople: 3, suguruBlocked: [], suguruNotes: [], ...extra,
});
const handlersOf = (writeEnabled) => ({
  suguru_sch_read: (i, c) => f.afterSuguruSchRead(i, c, { writeEnabled }),
  suguru_cell_save: (i, c) => f.afterSuguruCellSave(i, c),
  suguru_sch_verify: (i, c) => f.afterSuguruSchVerify(i, c, { writeEnabled }),
});
const firstRead = (ctx) => ({ ...f.suguruScheduleRequest(ctx), context: ctx });

console.log('── ① 読むだけ（試し打ち）──');
{
  const site = makeSite(base);
  const r = run(site, firstRead(ctxOf('work_dryrun')), handlersOf(true));
  eq('終わる', r.out.kind, 'done');
  eq('★★ 1マスも送らない', site.posts.length, 0);
  eq('違いは3件（計画に残る）', r.out.esutamaPlan.diffs.map((d) => [d.castId, d.dayIndex, d.before, d.after]),
    [['122', 0, '20:00-29:00', '─'], ['274', 0, '?-29:00', '25:00-29:00'], ['122', 2, '─', '10:00-18:00']]);
  eq('書き込みを開けていれば「送れる」', r.out.esutamaPlan.sendable, true);
  const r2 = run(makeSite(base), firstRead(ctxOf('connect_test')), handlersOf(true));
  eq('接続テストでは計画を残さない', 'esutamaPlan' in r2.out, false);
}

console.log('── ② 送る ──');
{
  const site = makeSite(base);
  const r = run(site, firstRead(ctxOf('work_push')), handlersOf(true));
  eq('終わる', r.out.kind, 'done');
  eq('段の並び（読む → 3マス送る → 読み直す）', r.purposes, ['suguru_sch_read', 'suguru_cell_save', 'suguru_cell_save', 'suguru_cell_save', 'suguru_sch_verify']);
  eq('★★ 送ったのは違う3マスだけ（5つの項目・消すときは 00:00 と holiday=1）', site.posts, [
    { gal_id: '122', date: '2026-12-22', start: '00:00', end: '00:00', holiday: '1' },
    { gal_id: '274', date: '2026-12-22', start: '25:00', end: '29:00', holiday: '0' },
    { gal_id: '122', date: '2026-12-24', start: '10:00', end: '18:00', holiday: '0' },
  ]);
  eq('★ 同じだったマスは触っていない', site.cells['65'], base['65']);
  eq('読み直すと、違いは残っていない', r.out.esutamaPlan.diffs.length, 0);
  eq('保存 3／3', [r.out.esutamaPlan.saved, r.out.esutamaPlan.changed], [3, 3]);
  eq('うまくいかなかった行は無い', r.audits.filter((a) => a.outcome === 'failed').length, 0);
  const again = run(site, firstRead(ctxOf('work_auto')), handlersOf(true));
  eq('★ もう一度回すと、送るものが無い', [again.purposes, site.posts.length], [['suguru_sch_read'], 3]);
}

console.log('── ②b 1マスだけ送れなかったとき ──');
{
  const site = makeSite(base, { failPostFor: '274' });
  const r = run(site, firstRead(ctxOf('work_push')), handlersOf(true));
  eq('止めずに残りを送り、最後まで行く', [r.out.kind, site.posts.length], ['done', 3]);
  eq('保存 2／3・残った違いは1件', [r.out.esutamaPlan.saved, r.out.esutamaPlan.changed, r.out.esutamaPlan.diffs.map((d) => d.castId)], [2, 3, ['274']]);
  eq('★ うまくいかなかった行が残る（送信の行・読み直しの行）', r.audits.filter((a) => a.outcome === 'failed').map((a) => a.event), ['write_work', 'verify_work']);
}

console.log('── ③ 書き込みを開けていないあいだ ──');
{
  const site = makeSite(base);
  const r = run(site, firstRead(ctxOf('work_push')), handlersOf(false));
  eq('★★ 送る用事でも読むだけ', [r.out.kind, site.posts.length, r.purposes], ['done', 0, ['suguru_sch_read']]);
  eq('「送れる」は false', r.out.esutamaPlan.sendable, false);
  eq('いまの設定は閉じている', f.SUGURU_WRITE_ENABLED, false);
}

console.log('── ④ 自動の周で、こちらの出勤が全員空 ──');
{
  const empty = { '2026-12-22': { '65': '─', '122': '─', '274': '─' }, '2026-12-23': { '65': '─', '122': '─', '274': '─' }, '2026-12-24': { '65': '─', '122': '─', '274': '─' } };
  const site = makeSite(base);
  const r = run(site, firstRead(ctxOf('work_auto', { suguruWant: empty, suguruHoldClears: true })), handlersOf(true));
  eq('★★ 「消すだけ」は送らない（全員の出勤を消さない）', [r.out.kind, site.posts.length], ['done', 0]);
  const site2 = makeSite(base);
  run(site2, firstRead(ctxOf('work_push', { suguruWant: empty, suguruHoldClears: true })), handlersOf(true));
  eq('人が押したときは送る（4マス）', site2.posts.length, 4);
}

console.log('── ⑤ 保存の試し（1マス入れて戻す）──');
const testHandlers = {
  suguru_test_read: f.afterSuguruTestRead, suguru_test_set: f.afterSuguruTestSet, suguru_test_verify: f.afterSuguruTestVerify,
  suguru_test_clear: f.afterSuguruTestClear, suguru_test_final: f.afterSuguruTestFinal,
};
const testCtx = () => ({ flowId: 'f2', intent: 'connect_test', cookie: 'a=b', suguruHost: HOST, suguruNames: { '65': 'せら' }, suguruTest: {} });
{
  const site = makeSite(base);
  const r = run(site, f.suguruTestFirstRequest(testCtx()), testHandlers);
  eq('成功して終わる', [r.out.kind, r.audits[r.audits.length - 1].outcome], ['done', 'ok']);
  eq('★★ いちばん先の日の空のマスに入れて、戻す（2回だけ送る）', site.posts, [
    { gal_id: '65', date: '2026-12-24', start: '12:00', end: '18:00', holiday: '0' },
    { gal_id: '65', date: '2026-12-24', start: '00:00', end: '00:00', holiday: '1' },
  ]);
  eq('★★ 終わったあと、公式HPは元どおり', site.cells, base);
}
{
  const site = makeSite(base, { ignorePosts: true });
  const r = run(site, f.suguruTestFirstRequest(testCtx()), testHandlers);
  eq('★ 保存が入らなかったときも、戻す要求は送る', site.posts.map((p) => p.holiday), ['0', '1']);
  eq('「入りませんでした」で終わる（元どおり）', [r.out.kind, r.audits[r.audits.length - 1].outcome, site.cells], ['done', 'failed', base]);
}
{
  const site = makeSite(base, { failGetAt: 2 });   // 入れたあとの読み直しが 500
  const r = run(site, f.suguruTestFirstRequest(testCtx()), testHandlers);
  eq('★★ 読み直せなくても、必ず戻しに行く', [site.posts.map((p) => p.holiday), site.cells], [['0', '1'], base]);
  eq('元どおりは確かめられたが、入ったかは分からない＝失敗の行', r.audits[r.audits.length - 1].outcome, 'failed');
}
{
  const fullDay = JSON.parse(JSON.stringify(base));
  for (const id of Object.keys(fullDay)) fullDay[id]['2026-12-24'] = { attend: true, start: '10:00', end: '18:00' };
  const site = makeSite(fullDay);
  const r = run(site, f.suguruTestFirstRequest(testCtx()), testHandlers);
  eq('★ 空のマスが無ければ、何も送らない', [r.out.kind, site.posts.length], ['stop', 0]);
}

console.log(fail === 0 ? '\nすべて通りました' : '\n' + fail + '件 失敗');
process.exit(fail === 0 ? 0 : 1);
