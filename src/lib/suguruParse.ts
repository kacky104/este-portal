// 公式HP「すぐるくん」の管理画面を読む（第2174便・2026-12-22・純粋関数）。
//
// ★ 実測（2026-12-22・アイリス様・App Ver-1.6.5）
//   ログイン前の /admin/ … <form action="/admin/admin/login" method="post"> token（隠し値・40文字）／id／password／login_req（送信ボタン）
//   セラピスト一覧 /admin/proto/cast_list … 1人 = 1行（ページ分けなし・110行）。列は
//     全て（チェック id_番号）／ID／表示／表示順／画像／名前と3サイズ（<em>名前</em>(年齢)…）／編集（cast_edit?id=番号 ほか）／最終更新日時
//     ★ 「表示」の列の中身は「有効」（12/22・110人とも「有効」。表示しない方は「無効」の見込み）
//   出勤 /admin/proto/cast_sch … 110人×7日。1マス = 日付_番号_attend（チェック・value=1）／_start／_end（選ぶ欄）。
//     隠し値は token と start（週の始まりの日付）。開始の選択肢は 空・10:00〜29:00（30分きざみ）・要確認・予約完売・受付終了、終了はそれに LAST が加わる
// ★ ここは読むだけ。相手を書き換える要求は作らない。

import { tagAttrs } from './zenkokuParse';
import { toBusinessDayMinutes } from './workPlan';
import { snapInward, snapNote } from './timeSnap';

function decode(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function textOf(html: string): string {
  return decode(html.replace(/<[^>]*>/g, ' ')).replace(/[\s\u3000]+/g, ' ').trim();
}

/** 未ログインのときに出るログイン画面か（送信ボタン login_req とパスワード欄がある） */
export function looksLikeSuguruLoginPage(html: string): boolean {
  return /name=["']login_req["']/.test(html ?? '') && /name=["']password["']/.test(html ?? '');
}

export type SuguruLoginForm = {
  /** 隠し値 token */
  token: string;
  /** 送り先（同じドメインの /admin/ の下だけ。読めなければ既定の /admin/admin/login） */
  actionPath: string;
  /** 送信ボタンの値（ボタンの名前といっしょに送る） */
  submitValue: string;
};

export const SUGURU_LOGIN_PATH = '/admin/admin/login';

/** ログイン画面から、POST に要る隠し値を拾う。★ token が無ければ null（画面の作りが変わった） */
export function readSuguruLoginForm(html: string): SuguruLoginForm | null {
  const forms = (html ?? '').match(/<form\b[\s\S]*?<\/form>/gi) ?? [];
  const form = forms.find((f) => /name=["']login_req["']/.test(f) && /name=["']password["']/.test(f));
  if (!form) return null;
  const ins = (form.match(/<input\b[^>]*>/gi) ?? []).map(tagAttrs);
  const token = ins.find((x) => x.name === 'token')?.value ?? '';
  if (!token) return null;
  if (!ins.some((x) => x.name === 'id')) return null;
  const head = tagAttrs((form.match(/<form\b[^>]*>/i) ?? ['<form>'])[0]);
  // ★ 送り先は【場所だけ】使う（別のドメインが書いてあっても、そこへは投げない）。/admin/ の下でなければ既定の場所
  let actionPath = String(head.action ?? '').replace(/^https?:\/\/[^/]+/i, '').replace(/[?#].*$/, '');
  if (!/^\/admin\/[a-zA-Z0-9_\/-]+$/.test(actionPath) || actionPath.includes('//')) actionPath = SUGURU_LOGIN_PATH;
  const submitValue = ins.find((x) => x.name === 'login_req')?.value ?? '';
  return { token, actionPath, submitValue };
}

export type SuguruCast = { castId: string; name: string; hidden: boolean };

/**
 * セラピスト一覧を読む。★ 1人 = cast_edit?id=番号 のリンクがある行。
 *   名前は <em>…</em>。表示するかは3列目（「有効」。★ 第2175便: 「無効」か「非」が入っていれば、表示しない方）。
 *   ★ 名前が読めない行は入れない（warnings に残す）。同じ番号が2回出たら1回目だけ。
 */
export function parseSuguruCastList(html: string): { rows: SuguruCast[]; warnings: string[] } {
  const rows: SuguruCast[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();
  for (const tr of (html ?? '').match(/<tr\b[\s\S]*?<\/tr>/gi) ?? []) {
    const m = /cast_edit\?id=(\d+)/.exec(tr);
    if (!m) continue;
    const castId = m[1];
    if (seen.has(castId)) continue;
    seen.add(castId);
    const tds = tr.match(/<td\b[\s\S]*?<\/td>/gi) ?? [];
    const em = /<em\b[^>]*>([\s\S]*?)<\/em>/i.exec(tr);
    let name = em ? textOf(em[1]) : '';
    if (!name && tds.length >= 6) name = textOf(tds[5]).replace(/[\(（].*$/, '').trim();
    if (!name) { warnings.push('名前を読めない行（番号 ' + castId + '）'); continue; }
    const shown = tds.length >= 3 ? textOf(tds[2]) : '';
    if (tds.length < 3 || shown === '') warnings.push('表示・非表示を読めない行（番号 ' + castId + '）');
    rows.push({ castId, name, hidden: /無効|非/.test(shown) });
  }
  return { rows, warnings };
}

// ────────────────────────── 出勤（第2175便・読むだけ）──────────────────────────

/** 1マス。attend=false は出勤なし（開始・終了は空）。start・end は選ばれていた値そのまま（'10:00'・'LAST'・'要確認' など。選ばれていなければ ''） */
export type SuguruCell = { attend: boolean; start: string; end: string };
export type SuguruSchedule = {
  /** 保存に要る隠し値（読むだけの流れでは使わない） */
  token: string;
  /** 画面の週の始まり（YYYY-MM-DD） */
  start: string;
  /** 画面に出ている日付（左から） */
  dates: string[];
  /** セラピスト番号 → 日付 → マス */
  cells: Record<string, Record<string, SuguruCell>>;
  /** ★ 第2181便: この店の画面で選べる時刻（開始・終了）。お店の設定（営業時間）で違う。読めなければ空（＝選べるかを見ない） */
  startOptions: string[];
  endOptions: string[];
};

/**
 * 出勤の画面を読む。★ チェック（attend）のあるマスだけを数える。開始・終了は同じ名前の頭を持つ選ぶ欄から拾う。
 *   ★ マスが1つも無ければ error（画面の作りが変わった・ログインが切れている）。
 */
export function parseSuguruSchedule(html: string): { page: SuguruSchedule } | { error: string } {
  const src = html ?? '';
  const cells: Record<string, Record<string, SuguruCell>> = {};
  const dates: string[] = [];
  const seenDate = new Set<string>();
  let count = 0;
  const cbRe = /<input\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = cbRe.exec(src)) !== null) {
    const a = tagAttrs(m[0]);
    const nm = /^(\d{4}-\d{2}-\d{2})_(\d+)_attend$/.exec(a.name ?? '');
    if (!nm || (a.type ?? '').toLowerCase() !== 'checkbox') continue;
    const [, date, castId] = nm;
    if (!seenDate.has(date)) { seenDate.add(date); dates.push(date); }
    (cells[castId] ??= {})[date] = { attend: 'checked' in a, start: '', end: '' };
    count++;
  }
  if (count === 0) return { error: '出勤のマスが1つも無い' };
  const startOptions: string[] = [];
  const endOptions: string[] = [];
  const selRe = /<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
  while ((m = selRe.exec(src)) !== null) {
    const a = tagAttrs('<select' + m[1] + '>');
    const nm = /^(\d{4}-\d{2}-\d{2})_(\d+)_(start|end)$/.exec(a.name ?? '');
    if (!nm) continue;
    const cell = cells[nm[2]]?.[nm[1]];
    if (!cell) continue;
    let val = '';
    const optTags = m[2].match(/<option\b[^>]*>/gi) ?? [];
    for (const o of optTags) {
      const oa = tagAttrs(o);
      if ('selected' in oa) { val = oa.value ?? ''; break; }
    }
    // ★ 選べる時刻は、最初に出てきた開始・終了の欄から1回だけ読む（どのマスも同じ並び）。空の選択肢（00:00）と、時刻でないもの（要確認・LAST など）は入れない
    const bucket = nm[3] === 'start' ? startOptions : endOptions;
    if (bucket.length === 0) {
      for (const o of optTags) { const v = tagAttrs(o).value ?? ''; if (/^\d{2}:\d{2}$/.test(v) && v !== '00:00') bucket.push(v); }
    }
    // ★ いちばん上の空の選択肢は value="00:00"（文字は空）。選ばれていないのと同じに読む
    if (val === '00:00') val = '';
    if (nm[3] === 'start') cell.start = val; else cell.end = val;
  }
  const ins = (src.match(/<input\b[^>]*>/gi) ?? []).map(tagAttrs).filter((x) => (x.type ?? '').toLowerCase() === 'hidden');
  const token = ins.find((x) => x.name === 'token' && (x.value ?? '').length >= 20)?.value ?? '';
  const start = ins.find((x) => x.name === 'start' && /^\d{4}-\d{2}-\d{2}$/.test(x.value ?? ''))?.value ?? dates[0];
  return { page: { token, start, dates, cells, startOptions, endOptions } };
}

/** 出勤なしの印（ほかのサイトの計画と同じ） */
export const SUGURU_OFF = '─';
/**
 * 時刻の大わく（朝6時〜翌朝6時）。★ 第2181便: 実際に選べる時刻はお店の設定で違う（アイリス様 10:00〜29:00・ジラフ様は 11時開店）ので、
 *   ここでは決めつけず、出勤の画面から読んだ選択肢（startOptions・endOptions）と照らして、選べない時刻の日を外す（diffSuguruSchedule）
 */
const SUGURU_AXIS_START = 6 * 60;
const SUGURU_AXIS_END = 30 * 60;

function hm(min: number): string {
  return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
}

/** マス → 'HH:MM-HH:MM'／出勤なしは '─'。★ 開始か終了が空・時刻以外（要確認・LAST など）でも、選ばれていた値をそのままつなぐ（違いとして見える） */
export function suguruCellLabel(c: SuguruCell): string {
  if (!c.attend) return SUGURU_OFF;
  return (c.start || '?') + '-' + (c.end || '?');
}

/** コネックエフの1人1日（素の時刻 'HH:MM'）→ すぐるくんの 'HH:MM-HH:MM'。★ 30分きざみへは内側へ寄せる。選べる範囲の外は理由を返す */
export function toSuguruRange(start: string, end: string): { ok: true; label: string; note: string | null } | { ok: false; reason: string } {
  const conv = toBusinessDayMinutes(start, end);
  if (!conv.ok) return { ok: false, reason: conv.reason };
  const sn = snapInward(conv.startMin, conv.endMin);
  if (!sn.ok) return { ok: false, reason: sn.reason };
  if (sn.startMin < SUGURU_AXIS_START || sn.endMin > SUGURU_AXIS_END) {
    return { ok: false, reason: '公式HPに入れられる時間（6:00〜翌6:00）の外です（' + start + '〜' + end + '）' };
  }
  return { ok: true, label: hm(sn.startMin) + '-' + hm(sn.endMin), note: snapNote(conv.startMin, conv.endMin, sn) };
}

/**
 * ★★ 第2182便: コネックエフの時刻（25:00 のような、24時より先の書き方）を、この店の画面の選択肢の書き方に直す。
 *   実測（2026-12-22）: アイリス様は 25:00・29:00 のまま。ジラフ様は「25時以降を 01時〜 表記にする」の設定で、24:30 の次が 01:00 … 05:00（29:00 は 05:00）。
 *   ・選択肢にそのままあれば、そのまま
 *   ・無くて、25時より先なら、24時間引いた書き方（29:00 → 05:00）が選択肢にあればそれ
 *   ・どちらも無ければ null（この店では選べない時刻）。選択肢を読めていない（空）ときは、そのまま返す
 */
export function toSuguruOption(time: string, options: ReadonlyArray<string>): string | null {
  if (options.length === 0 || options.includes(time)) return time;
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  if (!m) return null;
  const h = Number(m[1]);
  if (h >= 25) {
    const wrapped = String(h - 24).padStart(2, '0') + ':' + m[2];
    if (options.includes(wrapped)) return wrapped;
  }
  return null;
}

export type SuguruDiff = { castId: string; name: string; dayIndex: number; date: string; before: string; after: string };

/**
 * 画面（いま）と、あるべき姿（want：日付 → 番号 → 'HH:MM-HH:MM' か '─'）を比べる。★ 読むだけ。
 *   ・見るのは want にある番号だけ（コネックエフと結びついている方）。公式HPにだけ居る方は見ない
 *   ・画面に無い日付は skipped、画面に行の無い番号は missing に入れる（違いには数えない）
 *   ・★ 第2181便: あるべき時刻が、この店の画面で選べない時刻のときは unselectable に入れる（違いに数えない＝送らない）
 *   ・★ 第2182便: あるべき時刻は、この店の選択肢の書き方に直してから比べる（29:00 → 05:00 の店がある）。違いの after も、その書き方（＝そのまま送る値）
 */
export function diffSuguruSchedule(
  page: SuguruSchedule,
  window: ReadonlyArray<string>,
  want: Readonly<Record<string, Readonly<Record<string, string>>>>,
  names: Readonly<Record<string, string>>,
): { diffs: SuguruDiff[]; skippedDates: string[]; missing: string[]; unselectable: string[] } {
  const unselectable: string[] = [];
  const diffs: SuguruDiff[] = [];
  const skippedDates: string[] = [];
  const missing = new Set<string>();
  window.forEach((date, dayIndex) => {
    if (!page.dates.includes(date)) { skippedDates.push(date); return; }
    for (const [castId, wanted] of Object.entries(want[date] ?? {})) {
      const cell = page.cells[castId]?.[date];
      if (!cell) { missing.add(castId); continue; }
      const before = suguruCellLabel(cell);
      let after = wanted;
      if (wanted !== SUGURU_OFF) {
        const [st, en] = wanted.split('-');
        const st2 = toSuguruOption(st ?? '', page.startOptions);
        const en2 = toSuguruOption(en ?? '', page.endOptions);
        if (st2 === null || en2 === null) {
          // ★ すでに同じ見た目で入っているなら、気にしない（書き残さない）
          if (before !== wanted) unselectable.push((names[castId] ?? castId) + ' ' + date + '（' + wanted + '）');
          continue;
        }
        after = st2 + '-' + en2;
      }
      if (before !== after) diffs.push({ castId, name: names[castId] ?? castId, dayIndex, date, before, after });
    }
  });
  return { diffs, skippedDates, missing: [...missing], unselectable };
}

// ────────────────────────── 保存の試し（第2177便）──────────────────────────

/**
 * 「1マス送って戻す」試しに使うマスを選ぶ。
 *   ★ 画面のいちばん先の日（お客様が見て予約を決める今日・明日を避ける）
 *   ★ その日に出勤が入っていなくて、開始・終了も空の方（戻すときに「出勤なし・空」にすれば元どおり）
 *   ★ 番号の小さい方から。居なければ null（その日は全員に何か入っている＝試さない）
 */
export function pickSuguruTestCell(page: SuguruSchedule): { castId: string; date: string } | null {
  const date = page.dates[page.dates.length - 1];
  if (!date) return null;
  const ids = Object.keys(page.cells).sort((a, b) => Number(a) - Number(b));
  for (const castId of ids) {
    const c = page.cells[castId]?.[date];
    if (c && !c.attend && c.start === '' && c.end === '') return { castId, date };
  }
  return null;
}
