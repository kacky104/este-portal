// コネックエフ: /staff から開いたときの店の番号（?act=12）の受け渡し（第2143便・2026-12-20）。
// ★ 番号は「どの店を開きたいか」だけ。開いてよいかは setConecfActingSalon（サーバー）が確かめる。店舗様が付けても何も起きない。
const KEY = 'conecf_next_act';
const valid = (v: string | null): number | null => (v && /^[1-9][0-9]{0,11}$/.test(v) ? Number(v) : null);

/** ログインへ移る前に覚える（このタブだけ） */
export function rememberActParam(): void {
  const id = valid(new URLSearchParams(window.location.search).get('act'));
  if (id == null) return;
  try { window.sessionStorage.setItem(KEY, String(id)); } catch { /* 覚えられなくても、もう一度 /staff から開けばよい */ }
}

/** 開きたい店の番号を取り出す（1回で消す）。無ければ null */
export function takeActParam(): number | null {
  const id = valid(new URLSearchParams(window.location.search).get('act'));
  try {
    const kept = valid(window.sessionStorage.getItem(KEY));
    window.sessionStorage.removeItem(KEY);
    return id ?? kept;
  } catch { return id; }
}
