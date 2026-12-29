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
