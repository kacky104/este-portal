import { readAllRows } from '@/lib/readAllRows';

// 第2215便（2026-12-31）: 「写メ日記がある人」の印を、軽く読む。
// ★ これまでは印のためだけに、その店の写メ日記の行を【全部】読んでいた（アロマメイ様で約1,150行・1回 23KB。日記が増えるほど重くなる）。
// ★ DB の関数 therapists_with_diary（SQL/追加SQL_第2215便_…）に id を渡すと、日記が1件でもある人の id だけが返る
//   （1人につき索引を1回引くだけ）。
// ★ 関数がまだ無い・失敗したときは、今までどおりの読み方に戻る（SQL を流す前に PUSH しても壊れない）。
// ★ 返す形は今までと同じ「therapist_id の入った行の並び」（1人1行）。呼ぶ側の数え方・Set の作り方はそのまま使える。
// ★ サーバーでもブラウザでも使える（supabase のクライアントを受け取るだけ）。

type RpcResult = { data: unknown; error: { message: string } | null };
type Client = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<RpcResult>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- supabase の from() の型は呼ぶ側のクライアントに任せる
  from: (table: string) => any;
};

export async function readDiaryMarkRows(
  supabase: Client,
  therapistIds: readonly unknown[],
): Promise<{ data: Array<{ therapist_id: unknown }> | null }> {
  if (therapistIds.length === 0) return { data: [] };
  const ids = therapistIds.map((v) => Number(v)).filter((n) => Number.isFinite(n));
  try {
    const { data, error } = await supabase.rpc('therapists_with_diary', { p_ids: ids });
    if (!error && Array.isArray(data)) {
      return {
        data: data.map((v) => ({
          therapist_id: v != null && typeof v === 'object' ? Object.values(v as Record<string, unknown>)[0] : v,
        })),
      };
    }
  } catch { /* 下の読み方に戻る */ }
  const res = await readAllRows<{ therapist_id: unknown }, { message: string }>((lo, hi) => supabase
    .from('diary_posts')
    .select('therapist_id')
    .in('therapist_id', therapistIds as unknown[])
    .order('id').range(lo, hi));
  return { data: res.data };
}
