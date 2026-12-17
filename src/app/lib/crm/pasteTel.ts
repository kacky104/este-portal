// フクエスCRM「コピーした番号」の読み取り（第2133便・2026-12-17・ラビリンス様の要望）。
// iPhone はウェブから電話の履歴を読めないので、履歴でコピーした番号をボタン1つで受付に入れる。
// ★ iPhone は、押した直後に readText を呼ばないと読めない（前に await を挟まない）。押すと iPhone が「ペースト」を1回だけ聞く。

import { normalizePhone } from '@/app/lib/validation/phone';

/**
 * コピーした文字 → 台帳の形（数字のみ 10〜13 桁）。電話番号【だけ】のときに限る（文章の中の数字は拾わない）。
 *   "+81 90-1234-5678" → "09012345678"。iPhone が前後に付ける見えない文字・カッコ・点は外す。
 */
export function telFromText(raw: string): string | null {
  let s = normalizePhone(String(raw ?? ''))
    .replace(/^tel:/i, '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF()（）.・]/g, '')
    .replace(/^＋/, '+');
  if (s.startsWith('+81')) s = `0${s.slice(3).replace(/^0/, '')}`;
  return /^0\d{9,12}$/.test(s) ? s : null;
}

export type PasteTelResult = { ok: true; tel: string } | { ok: false; error: string };

/** ボタンの onClick から直接呼ぶ */
export async function readCopiedTel(): Promise<PasteTelResult> {
  let text: string;
  try {
    text = await navigator.clipboard.readText();
  } catch {
    return { ok: false, error: 'コピーした番号を読めませんでした。もう一度押して、出てきた「ペースト」を押してください' };
  }
  const tel = telFromText(text);
  return tel ? { ok: true, tel } : { ok: false, error: '電話番号がコピーされていません。電話の履歴で番号をコピーしてから押してください' };
}
