// 公式HP「すぐるくん」（src/lib/suguruParse.ts・suguruHosts.ts・suguruRequests.ts）の自己点検（第2174便・2026-12-22）。
//
// ★ この点検の芯
//   ① ログイン画面の隠し値・セラピスト一覧が、実物（12/22 アイリス様の管理画面・App Ver-1.6.5）と同じ形で読める
//   ② お店のドメインは、表にあるものだけ・/admin/ の下だけ（それ以外の要求は組めない）
//
//   使い方:  npm run check:suguru

const path = require('path');
const p = require(path.join(__dirname, '..', '_tmpcheck', 'suguruParse.js'));
const h = require(path.join(__dirname, '..', '_tmpcheck', 'suguruHosts.js'));
const q = require(path.join(__dirname, '..', '_tmpcheck', 'suguruRequests.js'));

let fail = 0;
const eq = (name, got, want) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { console.log('NG ' + name + '\n   got  ' + a + '\n   want ' + b); fail++; }
  else console.log('ok ' + name);
};
const throws = (name, fn) => { let t = false; try { fn(); } catch { t = true; } eq(name, t, true); };

console.log('── 1. ログイン画面 ──');
const loginHtml = '<html><body><h1>見本店様 管理画面</h1><form action="/admin/admin/login" method="post">' +
  '<input type="hidden" name="token" value="0123456789abcdef0123456789abcdef01234567">' +
  '<input type="text" name="id"><input type="password" name="password">' +
  '<input type="submit" name="login_req" value="ログイン"><input type="reset" name="reset" value="リセット"></form>App Ver-1.6.5</body></html>';
eq('ログイン画面だと分かる', p.looksLikeSuguruLoginPage(loginHtml), true);
eq('ふつうの画面はログイン画面ではない', p.looksLikeSuguruLoginPage('<form><input name="q"></form>'), false);
eq('隠し値・送り先・ボタンの値を拾う', p.readSuguruLoginForm(loginHtml), { token: '0123456789abcdef0123456789abcdef01234567', actionPath: '/admin/admin/login', submitValue: 'ログイン' });
eq('★ token が無ければ null', p.readSuguruLoginForm(loginHtml.replace('name="token"', 'name="x"')), null);
eq('★ id の欄が無ければ null', p.readSuguruLoginForm(loginHtml.replace('name="id"', 'name="x"')), null);
eq('★★ 送り先に別のドメインが書いてあっても、場所だけ使う',
  p.readSuguruLoginForm(loginHtml.replace('action="/admin/admin/login"', 'action="https://evil.example/admin/admin/login"')).actionPath, '/admin/admin/login');
eq('★★ 送り先が /admin/ の外なら既定の場所',
  p.readSuguruLoginForm(loginHtml.replace('action="/admin/admin/login"', 'action="/other/login"')).actionPath, '/admin/admin/login');
eq('★ 送り先に .. があれば既定の場所',
  p.readSuguruLoginForm(loginHtml.replace('action="/admin/admin/login"', 'action="/admin/../x"')).actionPath, '/admin/admin/login');

console.log('── 2. セラピスト一覧 ──');
const row = (id, shown, name, age) => '<tr><td><input type="checkbox" class="indiv_check" name="id_' + id + '"></td><td>' + id + '</td><td>' + shown + '</td><td>1</td>' +
  '<td><img src="/x.jpg"></td><td><em>' + name + '</em>(' + age + ')<br>T.160 B.85(D) W.58 H.86</td>' +
  '<td><a class="action" href="/admin/proto/cast_edit?id=' + id + '"><img></a> <a href="/admin/proto/cast_photo?id=' + id + '"><img></a> <a class="action" href="/admin/proto/cast_delete?id=' + id + '"><img></a></td><td>2026-12-21 20:18:32</td></tr>';
const listHtml = '<table><tr><th>全て</th><th>ID</th><th>表示</th><th>表示順</th><th>画像</th><th>名前 / 3サイズ</th><th>編集</th><th>最終更新日時</th></tr>' +
  row(342, '有効', 'あい', 21) + row(77, '無効', 'ゆ&amp;い', 25) + row(342, '有効', 'あい', 21) + '</table>';
const list = p.parseSuguruCastList(listHtml);
eq('2人読める（同じ番号は1回だけ）', list.rows.length, 2);
eq('番号・名前・表示', list.rows[0], { castId: '342', name: 'あい', hidden: false });
eq('★ 表示しない方（無効）・名前の実体参照を戻す', list.rows[1], { castId: '77', name: 'ゆ&い', hidden: true });
eq('気になることは無い', list.warnings, []);
eq('見出しだけの表は0人', p.parseSuguruCastList('<table><tr><th>ID</th></tr></table>').rows.length, 0);
eq('★ 名前を読めない行は入れず、書き残す', p.parseSuguruCastList('<table><tr><td></td><td>5</td><td>表示</td><td><a href="/admin/proto/cast_edit?id=5">x</a></td></tr></table>'),
  { rows: [], warnings: ['名前を読めない行（番号 5）'] });

console.log('── 2b. 出勤（読むだけ）──');
const opt = (v, t, sel) => '<option value="' + v + '"' + (sel ? ' selected' : '') + '>' + t + '</option>';
const cell = (date, id, on, st, en) => '<td><div class="sch_input_box">出勤 <input type="checkbox" name="' + date + '_' + id + '_attend" value="1"' + (on ? ' checked' : '') + '>' +
  '<select name="' + date + '_' + id + '_start" class="start">' + opt('00:00', '', false) + ['10:00', '11:00', '12:00'].map((t) => opt(t, t, st === t)).join('') + opt('要確認', '要確認', st === '要確認') + '</select>▼' +
  '<select name="' + date + '_' + id + '_end" class="end">' + opt('00:00', '', en === '00:00') + ['15:00', '18:00', '20:00'].map((t) => opt(t, t, en === t)).join('') + opt('LAST', 'LAST', en === 'LAST') + '</select></div></td>';
const schHtml = '<form method="get"><input type="hidden" name="start" value="2026-12-22"><input type="button" name="prev"></form>' +
  '<form><input type="hidden" name="token" value="0123456789abcdef0123456789abcdef01234567"><input type="hidden" name="start" value="2026-12-22"><table>' +
  '<tr><td><img src="/a.jpg">あい</td>' + cell('2026-12-22', 65, true, '10:00', '18:00') + cell('2026-12-23', 65, false, '', '') + '</tr>' +
  '<tr><td>ゆい</td>' + cell('2026-12-22', 342, true, '要確認', 'LAST') + cell('2026-12-23', 342, true, '10:00', '00:00') + '</tr></table></form>';
const sch = p.parseSuguruSchedule(schHtml);
eq('読める', 'page' in sch, true);
eq('日付は左から', sch.page.dates, ['2026-12-22', '2026-12-23']);
eq('隠し値（token・週の始まり）', [sch.page.token.length, sch.page.start], [40, '2026-12-22']);
eq('出勤のマス（開始・終了）', sch.page.cells['65']['2026-12-22'], { attend: true, start: '10:00', end: '18:00' });
eq('★ チェックの無いマスは出勤なし', sch.page.cells['65']['2026-12-23'], { attend: false, start: '', end: '' });
eq('★ 要確認・LAST はそのまま読む', sch.page.cells['342']['2026-12-22'], { attend: true, start: '要確認', end: 'LAST' });
eq('★ いちばん上の空の選択肢（00:00）は、選んでいないのと同じ', sch.page.cells['342']['2026-12-23'], { attend: true, start: '10:00', end: '' });
eq('★ マスが無ければ読めない（ログイン画面など）', 'error' in p.parseSuguruSchedule(loginHtml), true);

console.log('── 2c. 時刻の寄せと、違い（読むだけ）──');
eq('そのままの時刻', p.toSuguruRange('10:00', '18:00'), { ok: true, label: '10:00-18:00', note: null });
eq('★ 日をまたぐ終わりは 24時より先の書き方', p.toSuguruRange('21:00', '05:00').label, '21:00-29:00');
eq('朝9時からも、ここでは通す（選べるかは、お店の画面の選択肢で見る）', p.toSuguruRange('09:00', '15:00').label, '09:00-15:00');
eq('★ この店で選べる時刻を画面から読む（空・要確認・LAST は入れない）', [sch.page.startOptions, sch.page.endOptions], [['10:00', '11:00', '12:00'], ['15:00', '18:00', '20:00']]);
const un = p.diffSuguruSchedule(sch.page, ['2026-12-22', '2026-12-23'], { '2026-12-22': { '65': '09:00-18:00' }, '2026-12-23': { '65': '10:00-22:00', '342': '─' } }, { '65': 'あい', '342': 'ゆい' });
eq('★★ この店で選べない時刻（開始・終了）の日は、違いに数えない＝送らない', [un.diffs.map((d) => d.name + d.date), un.unselectable], [['ゆい2026-12-23'], ['あい 2026-12-22（09:00-18:00）', 'あい 2026-12-23（10:00-22:00）']]);
eq('マスの書き方（出勤・出勤なし・終了が空）', [p.suguruCellLabel({ attend: true, start: '10:00', end: '18:00' }), p.suguruCellLabel({ attend: false, start: '', end: '' }), p.suguruCellLabel({ attend: true, start: '10:00', end: '' })], ['10:00-18:00', '─', '10:00-?']);
const df = p.diffSuguruSchedule(sch.page, ['2026-12-22', '2026-12-23', '2026-12-24'],
  { '2026-12-22': { '65': '10:00-18:00', '342': '12:00-20:00', '999': '─' }, '2026-12-23': { '65': '11:00-15:00', '342': '─' }, '2026-12-24': { '65': '─' } },
  { '65': 'あい', '342': 'ゆい' });
eq('★ 同じマスは違いに数えない・違うマスだけ', df.diffs.map((d) => [d.name, d.date, d.dayIndex, d.before, d.after]),
  [['ゆい', '2026-12-22', 0, '要確認-LAST', '12:00-20:00'], ['あい', '2026-12-23', 1, '─', '11:00-15:00'], ['ゆい', '2026-12-23', 1, '10:00-?', '─']]);
eq('★ 画面に無い日は比べない', df.skippedDates, ['2026-12-24']);
eq('★ 画面に行の無い方は書き残す（違いに数えない）', df.missing, ['999']);
eq('選べない時刻は無い', df.unselectable, []);

console.log('── 2c-2. 24時より先の書き方が違う店（第2182便・ジラフ様の形）──');
const wrapOpts = ['10:00', '21:00', '24:00', '24:30', '01:00', '04:30', '05:00'];
eq('そのままある時刻はそのまま', [p.toSuguruOption('21:00', wrapOpts), p.toSuguruOption('24:30', wrapOpts)], ['21:00', '24:30']);
eq('★★ 29:00 は 05:00、25:00 は 01:00 に直す', [p.toSuguruOption('29:00', wrapOpts), p.toSuguruOption('25:00', wrapOpts)], ['05:00', '01:00']);
eq('★ 25:00 のままの店（アイリス様の形）は直さない', p.toSuguruOption('29:00', ['10:00', '25:00', '29:00']), '29:00');
eq('★ どちらにも無ければ選べない', [p.toSuguruOption('26:00', wrapOpts), p.toSuguruOption('09:00', wrapOpts)], [null, null]);
eq('選択肢を読めていないときは、そのまま', p.toSuguruOption('29:00', []), '29:00');
const wrapPage = { token: '', start: '2026-12-22', dates: ['2026-12-22'], startOptions: wrapOpts, endOptions: wrapOpts,
  cells: { '1': { '2026-12-22': { attend: true, start: '21:00', end: '05:00' } }, '2': { '2026-12-22': { attend: true, start: '21:00', end: '04:30' } }, '3': { '2026-12-22': { attend: false, start: '', end: '' } } } };
const wd = p.diffSuguruSchedule(wrapPage, ['2026-12-22'], { '2026-12-22': { '1': '21:00-29:00', '2': '21:00-29:00', '3': '25:00-29:00' } }, { '1': 'あ', '2': 'い', '3': 'う' });
eq('★★ 05:00 で入っている方は、29:00 と同じ＝違いに数えない', wd.diffs.map((d) => d.castId), ['2', '3']);
eq('★★ 送る値は、その店の書き方（21:00-05:00・01:00-05:00）', wd.diffs.map((d) => [d.before, d.after]), [['21:00-04:30', '21:00-05:00'], ['─', '01:00-05:00']]);
eq('選べない時刻は無い', wd.unselectable, []);

console.log('── 2d. 保存の試しに使うマス ──');
eq('★ いちばん先の日の、空のマス（番号の小さい方から）', p.pickSuguruTestCell(sch.page), { castId: '65', date: '2026-12-23' });
const full = JSON.parse(JSON.stringify(sch.page)); full.cells['65']['2026-12-23'] = { attend: false, start: '10:00', end: '' };
eq('★ 時刻が残っているマス・出勤のマスは選ばない（空のマスが無ければ試さない）', p.pickSuguruTestCell(full), null);

console.log('── 3. お店のドメイン ──');
eq('https:// と /admin 以下を落とす', h.normalizeSuguruHost(' https://Relaxation-Spa-Aillis.com/admin/proto/signin '), 'relaxation-spa-aillis.com');
eq('ドメインだけはそのまま', h.normalizeSuguruHost('relaxation-spa-aillis.com'), 'relaxation-spa-aillis.com');
eq('★ 読めない形は空', [h.normalizeSuguruHost(''), h.normalizeSuguruHost('localhost'), h.normalizeSuguruHost('a b.com'), h.normalizeSuguruHost('user:pw@x.com'), h.normalizeSuguruHost('x.com:8443')], ['', '', '', '', '']);
eq('表にあるドメイン', h.isSuguruHost('relaxation-spa-aillis.com'), true);
eq('★★ 後ろに足したドメインは通さない', h.isSuguruHost('relaxation-spa-aillis.com.evil.example'), false);
eq('★★ 前に足したドメインは通さない', h.isSuguruHost('evil-relaxation-spa-aillis.com'), false);

console.log('── 4. 要求の宛先 ──');
const host = h.SUGURU_HOSTS[0];
eq('ログイン画面は /admin/', q.buildSuguruLoginPageRequest(host).url, 'https://' + host + '/admin/');
eq('一覧は /admin/proto/cast_list', q.buildSuguruCastListRequest(host, 'a=b').url, 'https://' + host + '/admin/proto/cast_list');
const lr = q.buildSuguruLoginRequest(host, { loginId: 'u ser', password: 'p&w' }, p.readSuguruLoginForm(loginHtml), 'a=b');
eq('ログインの送り先', lr.url, 'https://' + host + '/admin/admin/login');
eq('ログインの中身（4項目・値は符号化）', lr.body, 'token=0123456789abcdef0123456789abcdef01234567&id=u%20ser&password=p%26w&login_req=' + encodeURIComponent('ログイン'));
throws('★★ 表に無いドメインへは組めない', () => q.buildSuguruLoginPageRequest('evil.example'));
throws('★★ /admin/ の外へは組めない', () => q.suguruUrl(host, '/schedule/'));
throws('★ .. の入った場所は組めない', () => q.suguruUrl(host, '/admin/../x'));
const sv = q.buildSuguruCellSaveRequest(host, 'a=b', { castId: '122', date: '2026-12-28', attend: true, start: '12:00', end: '18:00' });
eq('★★ 保存の送り先（実測 12/22）', [sv.method, sv.url], ['POST', 'https://' + host + '/admin/proto/cast_set_indiv']);
eq('★★ 出勤を入れる中身（5つ・holiday=0）', sv.body, 'gal_id=122&date=2026-12-28&start=12%3A00&end=18%3A00&holiday=0');
eq('★★ 出勤を消す中身（時刻は 00:00・holiday=1）', q.buildSuguruCellSaveRequest(host, 'a=b', { castId: '122', date: '2026-12-28', attend: false, start: '12:00', end: '18:00' }).body, 'gal_id=122&date=2026-12-28&start=00%3A00&end=00%3A00&holiday=1');
eq('24時より先の時刻も送れる', q.buildSuguruCellSaveRequest(host, 'a=b', { castId: '1', date: '2026-12-28', attend: true, start: '25:00', end: '29:00' }).body.includes('start=25%3A00&end=29%3A00'), true);
eq('jQuery の ajax と同じ印を付ける', sv.headers['x-requested-with'], 'XMLHttpRequest');
throws('★ 出勤を入れるのに時刻が無ければ組まない', () => q.buildSuguruCellSaveRequest(host, 'a=b', { castId: '122', date: '2026-12-28', attend: true, start: '', end: '18:00' }));
throws('★ 時刻以外（要確認・LAST）は送らない', () => q.buildSuguruCellSaveRequest(host, 'a=b', { castId: '122', date: '2026-12-28', attend: true, start: '要確認', end: 'LAST' }));
throws('★ 番号・日付の形が違えば組まない', () => q.buildSuguruCellSaveRequest(host, 'a=b', { castId: '12x', date: '2026-12-28', attend: false }));
throws('★ Cookie が無いまま保存しない', () => q.buildSuguruCellSaveRequest(host, '', { castId: '122', date: '2026-12-28', attend: false }));
throws('★ Cookie が無いまま一覧を読みに行かない', () => q.buildSuguruCastListRequest(host, ''));
throws('★ パスワードが空ならログインを組まない', () => q.buildSuguruLoginRequest(host, { loginId: 'u', password: '' }, p.readSuguruLoginForm(loginHtml), ''));

console.log(fail === 0 ? '\nすべて通りました' : '\n' + fail + '件 失敗');
process.exit(fail === 0 ? 0 : 1);
