// 第2203便（2026-12-30・カッキーさん）: Supabase から【1,000件ずつ、最後まで】読む。
// ★★ Supabase は1回に 1,000件までしか返さない。.limit(5000) と書いても効かず、エラーにもならない（静かに切れる）。
//   アロマメイ様の CRM のレポートが、月 1,000件で止まっていた（第2201便）。同じ形をここに通す。
// ★ 返す形は supabase の1回ぶんと同じ { data, error }。呼ぶ側の error の扱いをそのまま使える。
// ★★ 途中で1回でも読めなければ data は null（★ 足りないまま「全部」のふりをしない）。
// ★ 呼ぶ側は必ず、重ならない並び順（.order('id') など）と .range(from, to) を付ける（付けないと、ページの境目で抜けたり重なったりする）。
// ★ サーバーでもブラウザでも使える（読むだけ・何も import しない）。
export const DB_MAX_ROWS = 1000;

export async function readAllRows<T, E extends { message: string }>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: E | null }>,
): Promise<{ data: T[]; error: null } | { data: null; error: E }> {
  const out: T[] = [];
  for (let from = 0; ; from += DB_MAX_ROWS) {
    const { data, error } = await page(from, from + DB_MAX_ROWS - 1);
    if (error) return { data: null, error };
    const rows = data ?? [];
    out.push(...rows);
    if (rows.length < DB_MAX_ROWS) return { data: out, error: null };
  }
}

// 第2253便（2026-12-31・カッキーさん OK）: id の並びを小分けにして、それぞれ最後まで読む。
// ★ .in('列', [何千個]) は URL が長くなりすぎて失敗することがある。1回 1,000件の上限もある。→ 300個ずつに分けて readAllRows。
// ★ 1回でも読めなければ data は null（readAllRows と同じ。足りないまま「全部」のふりをしない）。
// ★ 呼ぶ側は page の中で .in('列', chunk) と、重ならない並び順・.range(lo, hi) を付ける。引数名は (chunk, lo, hi)。
export const IN_CHUNK = 300;

export async function readInChunks<K, T, E extends { message: string }>(
  ids: readonly K[],
  page: (chunk: K[], lo: number, hi: number) => PromiseLike<{ data: T[] | null; error: E | null }>,
): Promise<{ data: T[]; error: null } | { data: null; error: E }> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const chunk = ids.slice(i, i + IN_CHUNK);
    const res = await readAllRows<T, E>((lo, hi) => page(chunk, lo, hi));
    if (res.data === null) return { data: null, error: res.error };
    out.push(...res.data);
  }
  return { data: out, error: null };
}
