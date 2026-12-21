// 媒体サイトの表と見せ方（src/lib/mediaSites.ts）の自己点検（第63便・㉞ その5）。
//
// ★★★ ここで危ないのは【送れないものを送れると見せること】。
//   ★ 読めないサイトを「取り込んでいます」と見せる
//   ★ 読み込めていないだけなのに「未登録」と言い切る
//   この2つを、対になる主張で押さえる。
//
//   使い方:  npm run check:mediasites

const v = require(require('path').join(__dirname, '..', '_tmpcheck', 'mediaSites.js'));

let fail = 0;
const eq = (name, got, want) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a !== b) { console.log('NG ' + name + '\n   got  ' + a + '\n   want ' + b); fail++; }
  else console.log('ok ' + name);
};

const site = (o) => Object.assign(
  { provider: 'x', name: 'テスト', can: ['work'], slots: 2, readable: false, accepting: false, notYet: '', idLabel: '', idHint: '' },
  o || {}
);


// ── ★★ stageNote（いまどこまでできるか・第80便）──
// ★ accepting が false のサイトは notYet を出すので、stageNote は空であること
//   （2つ同時に出すと、どちらを読めばよいか分からなくなる）
eq('★ 受け付けていないサイトに stageNote を書かない',
  v.MEDIA_SITES.filter(s => !s.accepting && s.stageNote !== '').length, 0);
// ★ 受け付けていないサイトには理由がある（§185）
eq('受け付けていないサイトには理由がある',
  v.MEDIA_SITES.filter(s => !s.accepting && !s.notYet).length, 0);
// ★ 受け付けているサイトに notYet を残さない（古い理由が出続けるため）
eq('★ 受け付けたら notYet を消す',
  v.MEDIA_SITES.filter(s => s.accepting && s.notYet !== '').length, 0);
// ★ 第82便でエステラブを閉じ直したので、stageNote は空・notYet に理由がある
eq('エステラブは受け付けていない', v.findMediaSite('esulove').accepting, false);
eq('★ 閉じたので stageNote は空', v.findMediaSite('esulove').stageNote, '');
eq('駅ちかは段の断りが要らない', v.findMediaSite('ekichika').stageNote, '');


// ── ★★ 店舗IDを預かるか（第81便）──
// ★ エステラブはログインに店舗IDを使わない（実測）。★ 出すとオーナーが「？」になる
eq('★ エステラブは店舗IDを預からない', v.findMediaSite('esulove').needsShopId, false);
// ★ 受け付けていないので画面には出ないが、決めたことは残す
// ★★★ 2026-09-03（第117便）: 駅ちかも預からないことにした。
//   ★ 実物はログインIDと同じ番号だった／★ 駅ちかのログインでも送っていない（form の外の hidden）
eq('★★★ 駅ちかも店舗IDを預からない（第117便）', v.findMediaSite('ekichika').needsShopId, false);
eq('★ 預からないので見出しも説明も持たない',
   [v.findMediaSite('ekichika').idLabel, v.findMediaSite('ekichika').idHint], ['', '']);
// ★ 預からないサイトでは、欄の見出しも説明も持たない（出さないものに文言を残さない）
eq('★ 預からないサイトに欄の見出しを残さない', v.findMediaSite('esulove').idLabel, '');
eq('★ 預からないサイトに説明を残さない', v.findMediaSite('esulove').idHint, '');
// ★ 預かるサイトには必ず見出しと説明がある（空欄だけ出さない）
eq('預かるサイトには見出しがある',
  v.MEDIA_SITES.filter((s) => s.needsShopId && (!s.idLabel || !s.idHint)).length, 0);

console.log('── 1. 表そのもの ──');
eq('7サイトある（第1903便でバニラ・第2073便ではじめての風俗アルバイト・第2173便で公式HP すぐるくん）', v.MEDIA_SITES.length, 7);
eq('★ 第2173便: 運営が ON にした店だけに出すのは、公式HP（すぐるくん）だけ', v.MEDIA_SITES.filter((s) => s.adminGated).map((s) => s.provider), ['suguru']);
eq('★ 読めるのは1つだけ（駅ちか）', v.MEDIA_SITES.filter((s) => s.readable).length, 1);
eq('★ 読めるのは駅ちか', v.MEDIA_SITES.find((s) => s.readable).provider, 'ekichika');
// ★ 第80便でエステラブを開けたが、★ 第82便で閉じ直した（403・追記61 §333）。
//   ★ 増やす／減らすときは、ここも一緒に直す
// ★ 第1769便: 全国エステランキングを受け付け始めた（出勤を読むところまで）
eq('★ いま受け付けているのは駅ちか・エステ魂・全国（第1769便）・バニラ（第1903便）',
   v.MEDIA_SITES.filter((s) => s.accepting).map((s) => s.provider), ['ekichika', 'esutama', 'zenkoku', 'vanilla', 'job109', 'suguru']);
// ★★ 受け付けていないサイトには、必ず理由の文がある（黙って押せない口を作らない）
eq('★★ 受け付けないサイトには理由が書いてある',
   v.MEDIA_SITES.filter((s) => !s.accepting).every((s) => s.notYet.length > 0), true);
eq('★ 受け付けているサイトに理由は要らない',
   v.MEDIA_SITES.filter((s) => s.accepting).every((s) => s.notYet === ''), true);
eq('provider が重複していない',
   new Set(v.MEDIA_SITES.map((s) => s.provider)).size, v.MEDIA_SITES.length);

console.log('\n── 2. 送れるもの（カッキーさんの要望・可視化）──');
// ★★★ 2026-09-04（第142便）: 'therapist' を外した。
//   ★ 実際にできるのは【運営が手で写真を1枚送る】だけで、店舗様は画面から使えなかった。
//   ★★ 「送れるもの」は、店舗様が【いま使えるもの】を並べる欄。
//     ★ 将来できることを先に並べると、聞かれたときに言い訳になる。
// ★★★ 2026-09-06（第188便）: 新着情報を足した（★ 手でも自動でも公開ページまで届いたのを実測してから）
// ★★★ 2026-09-11（第262便）: セラピストを**戻した**。★ 同じ物差し（動いてから足す）で:
//   ・店舗様の画面（セラピスト一覧）に【駅ちかへ登録】が付き（第260便）、
//   ・運営の店（てすと10・10:09）と店舗様の店（ラビリンス様ひより・10:46）で、画面から押して
//     登録 → 枠1に写真1枚 → 名簿で「います」まで実弾で通ってから足した。
eq('★★★ 駅ちかは5つ送れる（★ セラピストを戻した・第262便）',
   v.siteCapabilityLabels(v.findMediaSite('ekichika')), ['出勤', 'セラピスト', '写メ日記', '即ヒメ', '新着情報']);
// ★★★ 「セラピスト」を送れるのは駅ちかだけ（★ エステ魂は材料の切り出しが先・第259便 §3-1。★ 通ってから足す）
// ★★★ 2026-09-11（第265便）: エステ魂も足した（★ テスト11 で画面から登録 → 「います」まで実弾で通ってから）
eq('★★★ 「セラピスト」を送れるのは駅ちかとエステ魂',
   v.MEDIA_SITES.filter((s) => s.can.includes('therapist')).map((s) => s.provider), ['ekichika', 'esutama']);
eq('★ エステラブは出勤と写メ日記',
   v.siteCapabilityLabels(v.findMediaSite('esulove')), ['出勤', '写メ日記']);
// ★★★ 第141便: 2026-09-04 18:01、自動でエステ魂へ写メ日記が載ったのを実測して足した
// ★★★ 第146便: 2026-09-04 21:56、フクエスの「今すぐ」から即セラが ON になったのを実測して足した
// ★★★ 第265便: セラピストを足した（★ 出勤の次・駅ちかと同じ並び）
eq('★★★ エステ魂は出勤とセラピストと写メ日記と即セラ',
   v.siteCapabilityLabels(v.findMediaSite('esutama')), ['出勤', 'セラピスト', '写メ日記', '即セラ']);
eq('★★ 全国エステランキングにも写メ日記は無い',
   v.siteCapabilityLabels(v.findMediaSite('zenkoku')), ['出勤']);
// ★★ 写メ日記が送れるサイト（2026-08-30 カッキーさん確認 → 第141便でエステ魂を追加）
eq('★★ 写メ日記が送れるのは3サイト',
   v.MEDIA_SITES.filter((s) => s.can.includes('diary')).map((s) => s.provider), ['ekichika', 'esulove', 'esutama']);
eq('★ 知らない種別は空文字', v.capabilityLabel('nanika'), '');
eq('★★ 知らない種別は一覧から落とす（「その他」と書かない）',
   v.siteCapabilityLabels({ can: ['work', 'nanika'] }), ['出勤']);

console.log('\n── 3. サイトの引き当て ──');
eq('駅ちかが引ける', v.findMediaSite('ekichika').name, '駅ちか');
eq('★ 知らない provider は null（既定に読み替えない）', v.findMediaSite('unknown'), null);
eq('★ 空文字も null', v.findMediaSite(''), null);
eq('★ 数字を渡しても null', v.findMediaSite(1), null);

console.log('\n── 4. 枠 ──');
// ★ 第937便（2026-09-28・カッキーさん）で 3→2 枠。点検は第1067便で追随
eq('駅ちかは5枠（第1756便・それまで第937便の2枠）', v.mediaSiteSlots(v.findMediaSite('ekichika')), [1, 2, 3, 4, 5]);
eq('エステラブは2枠', v.mediaSiteSlots(v.findMediaSite('esulove')), [1, 2]);
eq('★ 0枠でも1枠は出す（登録の口を消さない）', v.mediaSiteSlots({ slots: 0 }), [1]);
eq('★ 壊れていても1枠', v.mediaSiteSlots({ slots: NaN }), [1]);
eq('★ 多すぎるときは20で止める', v.mediaSiteSlots({ slots: 999 }).length, 20);

console.log('\n── 5. ★★★ 「未登録」と「まだ分からない」を混ぜない ──');
const st = (o) => v.siteLoginStatus(Object.assign({ known: true, rows: [] }, o || {}));
// ★★★ 対になる主張。同じ「行が無い」で、読めたかどうかで答えが割れる
eq('★★ 読めていて行が無い → 未登録', st({ known: true, rows: [] }), 'unregistered');
eq('★★ 読めていなくて行が無い → まだ分からない', st({ known: false, rows: [] }), 'unknown');
// ★★★ もう一組。同じ「止めてある1行」でも割れる
eq('★★ 読めていて全部停止 → 停止中', st({ known: true, rows: [{ isEnabled: false }] }), 'disabled');
eq('★★ 読めていなければ、行があっても分からない',
   st({ known: false, rows: [{ isEnabled: false }] }), 'unknown');
eq('1つでも動いていれば連携中',
   st({ rows: [{ isEnabled: false }, { isEnabled: true }] }), 'enabled');
eq("★ known が 'true' という文字列なら unknown", st({ known: 'true' }), 'unknown');
eq('★ isEnabled が 1 では連携中にしない', st({ rows: [{ isEnabled: 1 }] }), 'disabled');
eq('★ rows が壊れていても落ちない', st({ rows: null }), 'unregistered');

console.log('\n── 5-2. 言い方 ──');
eq('enabled の言い方', v.loginStatusLabel('enabled'), '連携中');
eq('disabled の言い方', v.loginStatusLabel('disabled'), '停止中');
eq('unregistered の言い方', v.loginStatusLabel('unregistered'), '未登録');
eq('unknown の言い方', v.loginStatusLabel('unknown'), 'まだ分かりません');
eq('★ 知らない値は断定しない側へ', v.loginStatusLabel('なにか'), 'まだ分かりません');
// ★★ 「未登録」と書いてよいのは unregistered だけ
eq('★★ unregistered 以外に「未登録」と書かない',
   ['enabled', 'disabled', 'unknown'].some((s) => v.loginStatusLabel(s) === '未登録'), false);

console.log('\n── 6. ★★★ 数えられないものを 0 と書かない ──');
eq('読めていれば数える',
   v.loginTally({ known: true, statuses: ['enabled', 'unregistered', 'unregistered', 'unregistered'] }),
   { enabled: 1, disabled: 0, unregistered: 3, closed: 0 });
// ★★★ 対になる主張。同じ「enabled が無い」でも、読めたかどうかで 0 と null に割れる
eq('★★ 読めていて1つも無ければ 0',
   v.loginTally({ known: true, statuses: ['unregistered'] }), { enabled: 0, disabled: 0, unregistered: 1, closed: 0 });
eq('★★ 読めていなければ null（★ 0 と書かない）',
   v.loginTally({ known: false, statuses: ['enabled'] }), null);
eq("★ known が 'true' という文字列なら null", v.loginTally({ known: 'true', statuses: [] }), null);

console.log('\n── 7. ★★★ 読めないサイトを「取り込んでいます」と見せない ──');
// ★★★ 対になる主張。同じ link_mode 'read' が、サイトによって割れる
eq('★★ 駅ちか＋read → read', v.loginDirection({ readable: true, linkMode: 'read' }), 'read');
eq('★★ エステラブ＋read → send_only（読む口が無い）',
   v.loginDirection({ readable: false, linkMode: 'read' }), 'send_only');
eq('★★ 書くだけのサイトは link_mode が null でも send_only',
   v.loginDirection({ readable: false, linkMode: null }), 'send_only');
// ★★★ 第111便（2026-09-02）: 'none' だけは例外。★ 【店舗が選んだ結果】は媒体の性質より強い。
//   ★ 書くだけの媒体にも「反映しない」を選べるようにした（mediaOverview.switchChoices）。
//   ★ ここを直さないと、止めた店の画面に「送るだけです」と出たままになる。
//     ★★ 送っていないのに送っていると書くことになる（§223 の逆）。
eq("★★★ 書くだけのサイトでも 'none' は off（第111便）",
   v.loginDirection({ readable: false, linkMode: 'none' }), 'off');
eq('★★ 対になる主張: 書くだけ＋write は send_only のまま',
   v.loginDirection({ readable: false, linkMode: 'write' }), 'send_only');
eq('write は write', v.loginDirection({ readable: true, linkMode: 'write' }), 'write');
eq('★ write_auto も画面上は write', v.loginDirection({ readable: true, linkMode: 'write_auto' }), 'write');
eq('★ 駅ちかで link_mode が null なら unset', v.loginDirection({ readable: true, linkMode: null }), 'unset');
// ★★ 第87便で 'none' は off（選んだ結果）になった。★ unset（まだ決めていない）と分ける
eq("★★ 'none' は off。unset と混ぜない", v.loginDirection({ readable: true, linkMode: 'none' }), 'off');
eq('★ readable が 1 では読める側にしない',
   v.loginDirection({ readable: 1, linkMode: 'read' }), 'send_only');

console.log('\n── 7-2. 向きの文 ──');
eq('★★ send_only は「読み取りません」と書く',
   v.loginDirectionText('send_only', 'エステ魂').desc.includes('反映することはありません'), true);
eq('★★ send_only では「取り込んでいます」と書かない',
   v.loginDirectionText('send_only', 'エステ魂').title.includes('取り込'), false);
eq('read はサイト名が入る', v.loginDirectionText('read', '駅ちか').title, '駅ちかの情報をフクエスに反映中');
// ★★★ 第91便: §351 で消したはずの「取り込」が、この画面にだけ残っていた。
//   ★ カッキーさんが実機で見つけた。★ もう戻らないように、全部の状態で見張る。
eq('★★★ どの状態の見出しにも「取り込」を書かない',
   ['send_only', 'read', 'write', 'off', 'unset'].some(
     (d) => v.loginDirectionText(d, '駅ちか').title.includes('取り込')), false);
eq('★★★ どの状態の説明にも「取り込」を書かない',
   ['send_only', 'read', 'write', 'off', 'unset'].some(
     (d) => v.loginDirectionText(d, '駅ちか').desc.includes('取り込')), false);
// ★★ 動いている2つには「中」を付ける（ホームの homeHeadline と揃える・第90便）
eq('★★ read と write の見出しは「中」で終わる',
   ['read', 'write'].every((d) => v.loginDirectionText(d, '駅ちか').title.endsWith('中')), true);
eq('★★ 止まっている2つには「中」を付けない',
   ['off', 'unset'].some((d) => v.loginDirectionText(d, '駅ちか').title.endsWith('中')), false);
// ★ off の見出しは、ボタンの文字と同じ言葉にする（第90便・§358）
eq('★★ off の見出しに「反映しない」が入る',
   v.loginDirectionText('off', '駅ちか').title.includes('反映しない'), true);
eq('★★ unset で「連携しません」と言い切らない',
   v.loginDirectionText('unset', '駅ちか').title, '出勤を入力する場所が、まだ決まっていません');
eq('★ 知らない値は unset の文', v.loginDirectionText('なにか', '駅ちか').title,
   v.loginDirectionText('unset', '駅ちか').title);
// ★★★ 「フクエスだけで使う」は選んだ結果（第87便）。★ 未設定と混ぜない
eq("★★ link_mode が 'none' なら off",
   v.loginDirection({ readable: true, linkMode: 'none' }), 'off');
eq('★★ off と unset で違う文を出す',
   v.loginDirectionText('off', '駅ちか').title === v.loginDirectionText('unset', '駅ちか').title, false);
eq('★★ off で「決まっていません」と書かない',
   v.loginDirectionText('off', '駅ちか').title.includes('決まっていません'), false);
eq('★★ off では送らないことと、向こうから来ないことの両方を書く',
   v.loginDirectionText('off', '駅ちか').desc.includes('どのサイトへも送りません')
   && v.loginDirectionText('off', '駅ちか').desc.includes('フクエスへの反映もしません'), true);

console.log('\n── 8. 受け付けているか ──');
eq('駅ちかは受け付ける', v.canRegisterSite(v.findMediaSite('ekichika')), true);
// ★★ 第82便で閉じ直した。★ 送り先が無いのに鍵だけ預からない（§185）
eq('★ エステラブは受け付けない（第82便で閉じ直した）',
   v.canRegisterSite(v.findMediaSite('esulove')), false);
// ★ 閉じたなら、理由が書いてあること
eq('★ 閉じた理由が書いてある', v.findMediaSite('esulove').notYet.length > 0, true);
eq('★ 写メ日記は使えることも書く（全部止まったと読ませない）',
   /写メ日記/.test(v.findMediaSite('esulove').notYet), true);
eq('★ エステ魂は受け付ける（第109便・VPS から開けることを確かめてから）', v.canRegisterSite(v.findMediaSite('esutama')), true);
// ★★ 第116便: 「メールアドレスを入れる」ことは【欄の名前】が言う。★ 注意書きに頼らない
//   ★ 注意書きは読み飛ばされる。★ 読み飛ばした店舗様は店舗IDを入れて詰まる
eq('★★ エステ魂はメールアドレスだと欄の名前で分かる',
   /メールアドレス/.test(v.loginIdLabelOf(v.findMediaSite('esutama'))), true);
// ★★ 第117便: 名簿の結びの断りも落とした（カッキーさん）。
//   ★ 結びは【セラピスト一覧】の画面にその場で書いてある。★ ここで先に言う話ではない
eq('★ エステ魂の段の断りは空', v.findMediaSite('esutama').stageNote, '');
eq('★ 第1769便: 全国は受け付ける（ログイン名で）', [v.canRegisterSite(v.findMediaSite('zenkoku')), v.loginIdLabelOf(v.findMediaSite('zenkoku'))], [true, 'ログイン名']);
eq('★ 全国は段の断りを出す（書き込みはまだ）', v.findMediaSite('zenkoku').stageNote.length > 0, true);
eq('★ accepting が 1 では受け付けない側に倒す', v.canRegisterSite(site({ accepting: 1 })), false);


// ── ★★★ 7-b. サイト側の都合で使えない（第83便）──
// ★ 第82便でエステラブを閉じ直したあと、画面に【連携中】と【準備中】が同時に出た。
//   ★ 「連携中」が accepting を見ていなかった。★ 送れないのに「連携中」＝§185 の逆
eq('★★ 受け付けていないのに登録が残っていれば site_closed',
   st({ rows: [{ isEnabled: true }], accepting: false }), 'site_closed');
// ★ 受け付けていなくて登録が無ければ、今までどおり「未登録」（エステ魂・全国）
eq('受け付けていなくて登録が無ければ unregistered',
   st({ rows: [], accepting: false }), 'unregistered');
// ★ 受け付けていれば今までどおり
eq('受け付けていれば enabled', st({ rows: [{ isEnabled: true }], accepting: true }), 'enabled');
eq('accepting を渡さなければ今までどおり', st({ rows: [{ isEnabled: true }] }), 'enabled');
// ★★ 「停止中」と混ぜない（あちらは店舗が止めたもの）
eq('★ 停止中とは別の言い方', v.loginStatusLabel('site_closed'), '使えません');
eq('★ 停止中と同じ言葉にしない',
   v.loginStatusLabel('site_closed') === v.loginStatusLabel('disabled'), false);
// ★★ 数え落とさない（合計がサイト数に足りなくなるのは §210 の逆）
eq('★ 使えないものも数える',
   v.loginTally({ known: true, statuses: ['enabled', 'site_closed', 'unregistered', 'unregistered'] }),
   { enabled: 1, disabled: 0, unregistered: 2, closed: 1 });
eq('★★ 4つの合計がサイト数と一致する', (() => {
     const t = v.loginTally({ known: true, statuses: ['enabled', 'site_closed', 'unregistered', 'unregistered'] });
     return t.enabled + t.disabled + t.unregistered + t.closed;
   })(), 4);
// ★ site_closed を enabled に数えない（「連携中 2」になっていた不具合そのもの）
eq('★★ 使えないものを連携中に数えない',
   v.loginTally({ known: true, statuses: ['enabled', 'site_closed'] }).enabled, 1);


// ── ★★ 写メ日記の投稿先アドレスを、どう手に入れるか（第84便）──
// ★ エステラブは /admin へ到達できない（403）。★ 読み取れないので手で入れてもらう
eq('★ エステラブは手で入れる', v.findMediaSite('esulove').diaryAddressSource, 'manual');
eq('駅ちかは読み取れる（/admin/maillist/）', v.findMediaSite('ekichika').diaryAddressSource, 'read');
// ★ 写メ日記を受け取れないサイトは 'none'
// ★★★ 「写メ日記を送れる」と「メールで受け取れる」は別（第141便）。
//   ★ エステ魂はメール投稿の口が無い。★ 代理ログインでご本人のアカウントへ投稿する。
//   ★★ だから can に 'diary' があっても diaryAddressSource は 'none' のまま。
//     ★ ここを 'manual' にすると、要らないアドレスを店舗様に入力させてしまう。
eq('★★★ エステ魂はメールでは受け取れない（アドレスは預からない）',
   v.findMediaSite('esutama').diaryAddressSource, 'none');
eq('全国も写メ日記を受け取れない', v.findMediaSite('zenkoku').diaryAddressSource, 'none');
// ★★★ can に diary があるサイトは、必ず【送る手段】がある。
//   ★ 送れると書いて手が無い状態を作らない。
//   ★★ 2026-09-04（第141便）: エステ魂を足したらこの見張りが落ちた。★ 正しく働いた。
//     ★ エステ魂は【手が無い】のではなく【手が違う】（メールではなく代理ログイン）。
//     → 見張りを緩めず、diaryPostMethod を型に足して表した。
eq('★★★ 写メ日記が送れるサイトには、必ず送る手段がある',
  v.MEDIA_SITES.filter((s) => s.can.includes('diary') && s.diaryPostMethod === 'none').length, 0);
// ★ 逆も。★ 送る手段があるのに「送れる」と書いていないのはおかしい
eq('★★★ 送る手段があるサイトは、写メ日記が送れると書いてある',
  v.MEDIA_SITES.filter((s) => s.diaryPostMethod !== 'none' && !s.can.includes('diary')).length, 0);
// ★★ メールで送るサイトには、必ずアドレスの入手手段がある（★ 元の見張りはこれだった）
eq('★★★ メールで送るサイトには、必ずアドレスの入手手段がある',
  v.MEDIA_SITES.filter((s) => s.diaryPostMethod === 'mail' && s.diaryAddressSource === 'none').length, 0);
// ★★★ 代理ログインで送るサイトは、アドレスを預からない（★ 要らないものを聞かない）
eq('★★★ 代理ログインで送るサイトはアドレスを預からない',
  v.MEDIA_SITES.filter((s) => s.diaryPostMethod === 'proxy' && s.diaryAddressSource !== 'none').length, 0);
eq('★ エステ魂は代理ログイン', v.findMediaSite('esutama').diaryPostMethod, 'proxy');
eq('★ 駅ちかはメール', v.findMediaSite('ekichika').diaryPostMethod, 'mail');
// ★★ 逆も。read/manual なのに can に diary が無いのはおかしい
eq('★ 入手手段があるサイトは、写メ日記が送れると書いてある',
  v.MEDIA_SITES.filter((s) => s.diaryAddressSource !== 'none' && !s.can.includes('diary')).length, 0);

console.log('\n── ★★ ログインID欄の呼び名（第116便）──');
// ★★★ エステ魂はメールアドレスでログインする（2026-09-02 実測）。★ 欄の名前を媒体に合わせる
eq('★★★ エステ魂は「メールアドレス」', v.loginIdLabelOf(v.findMediaSite('esutama')), 'メールアドレス');
eq('★ 駅ちかは「ログインID」（既定）', v.loginIdLabelOf(v.findMediaSite('ekichika')), 'ログインID');
// ★★ 空・未知・null でも欄が名無しにならない（画面のラベルが消えると何を入れるか分からない）
eq('★★ 空なら既定に落ちる', v.loginIdLabelOf({ loginIdLabel: '' }), 'ログインID');
eq('★★ 空白だけでも既定に落ちる', v.loginIdLabelOf({ loginIdLabel: '  ' }), 'ログインID');
eq('★★ 持っていなくても落ちない', v.loginIdLabelOf({}), 'ログインID');
eq('★★★ null でも落ちない（サイトが見つからないとき）', v.loginIdLabelOf(null), 'ログインID');
// ★ 全サイトが必ず答えを持つ（増やしたときの書き忘れを拾う）
eq('★ 全サイトで空にならない',
  v.MEDIA_SITES.filter((s) => !v.loginIdLabelOf(s)).length, 0);
// ★★ 欄の名前で言えることを、注意書き（stageNote）で二重に言わない
eq('★★ 欄の名前になったので stageNote から「ログインID欄には」を落とす',
  v.MEDIA_SITES.filter((s) => s.stageNote.indexOf('ログインID欄') >= 0).length, 0);

console.log('\n── ★★ 使えないサイトの分け方と並び（第117便）──');
// ★★★ 「準備中（待てば使える）」と「接続できない（待っても使えない）」は別のこと
eq('★★★ エステラブは接続できない側', v.findMediaSite('esulove').notYetKind, 'blocked');
eq('★ 第1769便: 全国は受け付けたので種類を持たない', v.findMediaSite('zenkoku').notYetKind, '');
eq('★ 受け付けているサイトは種類を持たない',
   v.MEDIA_SITES.filter((s) => s.accepting && s.notYetKind !== '').map((s) => s.provider), []);
eq('★★ 札の言葉が分かれる',
   [v.notYetLabel(v.findMediaSite('esulove')), v.notYetLabel({ accepting: false, notYetKind: 'preparing' })],
   ['接続できません', '準備中']);
eq('★ 受け付けているサイトには札を出さない', v.notYetLabel(v.findMediaSite('ekichika')), '');
// ★ 種類を書き忘れても「準備中」に落ちる（言葉が消えない）
eq('★★ 種類が無ければ準備中に落ちる', v.notYetLabel({ accepting: false }), '準備中');

console.log('\n── ★★ ログイン情報の並び ──');
{
  const order = v.sortSitesForLogin(v.MEDIA_SITES).map((s) => s.provider);
  eq('★★★ 接続できないサイトがいちばん下', order[order.length - 1], 'esulove');
  eq('★★ 使えるサイトが先（駅ちか・エステ魂）', order.slice(0, 2), ['ekichika', 'esutama']);
  eq('★ 全部そろっている（落ちも増えもしない）', order.length, v.MEDIA_SITES.length);
  eq('★ 同じ組の中では元の並びのまま',
     v.sortSitesForLogin([
       { provider: 'a', accepting: true }, { provider: 'b', accepting: true },
     ]).map((s) => s.provider), ['a', 'b']);
  // ★★ 元の表は並べ替えない（他の画面もこの順を使う）
  eq('★★ MEDIA_SITES そのものは動かない',
     v.MEDIA_SITES.map((s) => s.provider), ['ekichika', 'esulove', 'esutama', 'zenkoku', 'vanilla', 'job109', 'suguru']);
}

console.log('\n── ★★★ いま送れるもの（第117便）──');
// ★★★ 「全部だめ」でも「全部いける」でもない。★ 送れるものだけを出す
eq('★★★ エステラブは写メ日記だけ送れる（出勤は403で送れない）',
   v.sendableCapabilities(v.findMediaSite('esulove')), ['diary']);
eq('★ 駅ちかは can のまま', v.sendableCapabilities(v.findMediaSite('ekichika')),
   [...v.findMediaSite('ekichika').can]);
// ★★★ 第141便: 2026-09-04 18:01 に、自動でエステ魂へ写メ日記が載ったのを実測して足した
// ★★★ 第146便: 2026-09-04 21:56 に、即セラを ON にできたのを実測して足した
// ★★★ 第265便: セラピストを足した（★ 実弾のあと）
eq('★ エステ魂は出勤とセラピストと写メ日記と即セラ',
   v.sendableCapabilities(v.findMediaSite('esutama')), ['work', 'therapist', 'diary', 'sokusera']);
// ★★ 準備中はまだ何も送れない（★ 空を返す。★ can をそのまま出さない）
eq('★★ 準備中は空', v.sendableCapabilities({ accepting: false, notYetKind: 'preparing', can: ['work'] }), []);
eq('★ 第1769便: 全国は出勤', v.sendableCapabilities(v.findMediaSite('zenkoku')), ['work']);
// ★★ 写メ日記の口が無い媒体では、接続できなくても何も残らない
eq('★★ メールの口が無ければ空',
   v.sendableCapabilities({ accepting: false, notYetKind: 'blocked', can: ['work', 'diary'], diaryAddressSource: 'none' }), []);
eq('★ can が空でも落ちない', v.sendableCapabilities({ accepting: true, can: [] }), []);

// ── ★★★ 第146便: エステ魂の「送れるもの」に 即セラ ──────────────────────────
//   ★ 2026-09-04 21:56 に実物で ON にできて、22:03 に自動化まで入れてから足した。
//   ★★ 「将来できること」を先に並べない（第141便で決めた物差し）。
{
  const es = v.findMediaSite('esutama');
  eq('★ エステ魂に 即セラ がある', es.can.includes('sokusera'), true);
  // ★ 第265便: セラピストが入って4つ
  eq('★★ 画面の並び', v.siteCapabilityLabels(es), ['出勤', 'セラピスト', '写メ日記', '即セラ']);
  eq('★ 即セラ の見出し', v.capabilityLabel('sokusera'), '即セラ');
  // ★★★ 駅ちかの「即ヒメ」と混ぜない。★ 別の媒体の別の機能
  eq('★★★ 駅ちかは 即ヒメ のまま', v.siteCapabilityLabels(v.findMediaSite("ekichika")).includes('即ヒメ'), true);
  eq('★★★ 駅ちかに 即セラ を足していない', v.findMediaSite("ekichika").can.includes('sokusera'), false);
  eq('★ エステラブには 即セラ を足していない', v.findMediaSite("esulove").can.includes('sokusera'), false);
}

// ── ★★★ 第188便: 駅ちかの「送れるもの」に 新着情報 ────────────────────────────
//   ★ 2026-09-06 15:46 に周が自分の時刻で出して公開ページまで届いたのを実測してから足した。
//   ★★ 「将来できること」を先に並べない（第141便で決めた物差し）。
{
  const ek = v.findMediaSite('ekichika');
  eq('★ 駅ちかに 新着情報 がある', ek.can.includes('news'), true);
  // ★ 第262便: セラピストが戻ったので5つ（★ 出勤の次・第142便で外す前の並び）
  eq('★★ 画面の並び（★ 左メニューと同じ言葉）', v.siteCapabilityLabels(ek), ['出勤', 'セラピスト', '写メ日記', '即ヒメ', '新着情報']);
  eq('★ 新着情報 の見出し', v.capabilityLabel('news'), '新着情報');
  // ★★★ 「お知らせ」と書かない。★ フクエス自身のお知らせタブ（駅ちかへは送らない）と混ざる
  eq('★★★ どの種別にも「お知らせ」という見出しは無い',
     ['work', 'therapist', 'diary', 'sokuhime', 'sokusera', 'news'].map(v.capabilityLabel).includes('お知らせ'), false);
  // ★★★ 駅ちかにしか作っていない（★ エステ魂は AI広報部が既に1日10回出している・設計メモ §1）
  eq('★★★ 新着情報 を送れるのは駅ちかだけ',
     v.MEDIA_SITES.filter((s) => s.can.includes('news')).map((s) => s.provider), ['ekichika']);
  // ★ 受け付けている駅ちかでは「いま送れるもの」にも出る
  eq('★ いま送れるものにも 新着情報 が出る', v.sendableCapabilities(ek).includes('news'), true);
}

console.log(fail === 0 ? '\n★ すべて通った' : '\n★ NG ' + fail + ' 件');
process.exit(fail === 0 ? 0 : 1);
