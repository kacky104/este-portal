// 運営スタッフの「4つの数字」の決めごと（第2163便・2026-12-20・カッキーさん）。純粋関数だけ（画面とサーバーの両方で使う）。
export const STAFF_PIN_HOURS = 4; // ★ 第2164便（カッキーさん）: 12 → 4

export const isPinFormat = (v: string) => /^[0-9]{4}$/.test(v);

/** 分かりやすすぎる数字か（同じ数字4つ・1ずつ増える/減る並び） */
export function isWeakPin(v: string): boolean {
  const d = [...v].map(Number);
  const step = d[1] - d[0];
  return Math.abs(step) <= 1 && d.every((n, i) => i === 0 || n - d[i - 1] === step);
}
