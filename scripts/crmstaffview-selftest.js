// フクエスCRM「スタッフ用ページ（部屋の空き状況）」の計算（src/lib/crmStaffView.ts）の自己点検（第2183便・2026-12-23）。
//
// ★ この点検の芯
//   ① お客様が居る時間に「空き」と出さない（続けて入っている予約は、ひと続きの「使用中」）
//   ② 次の予約が近いときは「まもなく予約」
//   ③ 鍵の形が合わないものは通さない
//
//   使い方:  npm run check:crmstaffview

const path = require('path');
const m = require(path.join(__dirname, '..', '_tmpcheck', 'crmStaffView.js'));

let fail = 0;
const eq = (name, got, want) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { console.log('NG ' + name + '\n   got  ' + a + '\n   want ' + b); fail++; }
  else console.log('ok ' + name);
};
const at = (hm, dayOffset = 0) => Date.parse('2026-12-23T' + hm + ':00+09:00') + dayOffset * 86400000;
const slot = (a, b, d1 = 0, d2 = d1) => ({ startMs: at(a, d1), endMs: at(b, d2) });

console.log('── 1. 時間帯をまとめる ──');
eq('重なる・くっつく予約は1つに', m.mergeStaffSlots([slot('15:00', '16:30'), slot('13:00', '14:30'), slot('14:30', '15:00')]), [slot('13:00', '16:30')]);
eq('間が空いていれば別々', m.mergeStaffSlots([slot('13:00', '14:00'), slot('14:10', '15:00')]).length, 2);
eq('終わりが始まりより前のものは捨てる', m.mergeStaffSlots([{ startMs: 10, endMs: 5 }, { startMs: NaN, endMs: 5 }]), []);

console.log('── 2. いまの状態 ──');
const day = [slot('13:00', '14:30'), slot('14:30', '16:00'), slot('18:00', '19:10')];
eq('★★ 続けて入っている予約の途中は「使用中」で、終わりは最後の予約の終わり', (() => { const s = m.staffRoomStateAt(day, at('14:29')); return [s.state, s.untilMs === at('16:00'), s.nextMs === at('18:00')]; })(), ['busy', true, true]);
eq('★★ 予約と予約のつなぎ目ちょうども「使用中」', m.staffRoomStateAt(day, at('14:30')).state, 'busy');
eq('終わった直後は「空き」・次は 18:00', (() => { const s = m.staffRoomStateAt(day, at('16:00')); return [s.state, s.nextMs === at('18:00')]; })(), ['free', true]);
eq('★ 次の予約の15分前からは「まもなく予約」', [m.staffRoomStateAt(day, at('17:44')).state, m.staffRoomStateAt(day, at('17:45')).state, m.staffRoomStateAt(day, at('17:59')).state], ['free', 'soon', 'soon']);
eq('最後の予約のあとは「空き」・次は無い', (() => { const s = m.staffRoomStateAt(day, at('19:10')); return [s.state, s.nextMs, s.rest.length]; })(), ['free', null, 0]);
eq('予約が無い部屋は「空き」', m.staffRoomStateAt([], at('12:00')), { state: 'free', untilMs: null, nextMs: null, rest: [] });
eq('このあとの予約には、いまの分も入る', m.staffRoomStateAt(day, at('15:00')).rest.length, 2);

console.log('── 3. 時刻の書き方・窓 ──');
eq('ふつうの時刻', [m.staffClock(at('09:05'), '2026-12-23'), m.staffClock(at('23:30'), '2026-12-23')], ['9:05', '23:30']);
eq('★ 次の日にかかる分は「翌」', m.staffClock(at('01:30', 1), '2026-12-23'), '翌1:30');
eq('窓は朝6時から次の日の朝7時', (() => { const w = m.staffDayWindow('2026-12-23'); return [w.fromMs === at('06:00'), w.toMs === at('07:00', 1)]; })(), [true, true]);

console.log('── 3b. タイムラインの軸と帯（第2184便）──');
const base = m.staffDayBaseMs('2026-12-23');
eq('0:00 が基準', base === at('00:00'), true);
eq('予約が無ければ、お店の表示時間のまま', m.staffAxis(600, 1740, [], base), { startMin: 600, endMin: 1740 });
eq('★ 予約がはみ出していれば広げる（1時間きざみ）', m.staffAxis(720, 1440, [slot('09:30', '10:40'), slot('00:30', '01:40', 1)], base), { startMin: 540, endMin: 1560 });
eq('広げる限りは 6時〜翌7時', m.staffAxis(600, 1740, [{ startMs: at('03:00'), endMs: at('09:00', 1) }], base), { startMin: 360, endMin: 1860 });
const ax = { startMin: 600, endMin: 1800 };
eq('帯の位置（10時始まりの軸で 13:00〜14:30）', m.staffBar(slot('13:00', '14:30'), ax, base), { leftPct: 15, widthPct: 7.5 });
eq('★ 翌1:00〜2:00 は 25時の所', m.staffBar(slot('01:00', '02:00', 1), ax, base), { leftPct: 75, widthPct: 5 });
eq('軸の外にはみ出す分は切る', m.staffBar(slot('09:00', '11:00'), ax, base), { leftPct: 0, widthPct: 5 });
eq('軸に入らない帯は null', m.staffBar(slot('07:00', '09:00'), ax, base), null);

console.log('── 4. 鍵の形 ──');
eq('24文字の鍵は通る', m.STAFF_VIEW_TOKEN_RE.test('AbCdEfGhIjKlMnOpQrStUv-_'), true);
eq('★ 短い・記号入り・空は通さない', ['short', 'AbCdEfGhIjKlMnOpQrSt/v==', '', "AbCdEfGhIjKlMnOpQrStUv' or 1=1"].map((x) => m.STAFF_VIEW_TOKEN_RE.test(x)), [false, false, false, false]);

console.log(fail === 0 ? '\nすべて通りました' : '\n★ NG が ' + fail + ' 件あります');
process.exit(fail === 0 ? 0 : 1);
