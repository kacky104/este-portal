import { createPublicClient } from '@/app/lib/supabase/public';
import { fillTherapistImages } from '@/app/lib/therapistPlaceholder';
import { getAllApprovedReviews, type ApprovedReview } from '@/app/lib/reviews';

// ★ 第2223便（2026-12-31・カッキーさん OK）: 全国版の見本（/zenkoku）に出す、福岡の実際の情報。
//   ★ 公開の情報を読むだけ（cookie を読まない匿名クライアント）。書き込みはしない。
//   ★ 数え方・公開の条件は、今のトップ（app/page.tsx）と写メ日記の一覧（diary/DiaryListBody.tsx）に合わせてある。片方を変えたらこちらも見る。
//   ★ 第2224便（カッキーさん）: 数は「全国の掲載数」として出す。県で絞らず全店を数えているので、ほかの県の店が増えれば自動で足される（いまは福岡だけ）。
//   ★ 読めなかった項目は出さない（0 や空の枠を見せない）。

export type ZenkokuStat = { label: string; count: number; unit: string };
export type ZenkokuDiary = {
  id: number; image: string | null; title: string; createdAt: string;
  salonId: number | null; salonName: string; therapistName: string; therapistImage: string | null;
};
export type ZenkokuLive = { stats: ZenkokuStat[]; reviews: ApprovedReview[]; diaries: ZenkokuDiary[] };

type Client = ReturnType<typeof createPublicClient>;
type NameRef = { name: string | null };
type FaceRef = { name: string | null; profile_image_url: string | null };
type DiaryRow = {
  id: number; images: string[] | null; title: string | null; created_at: string; salon_id: number | null;
  therapists: FaceRef | FaceRef[] | null; salons: NameRef | NameRef[] | null;
};

function one<T>(v: T | T[] | null): T | null {
  return Array.isArray(v) ? (v[0] ?? null) : v;
}

async function fetchStats(supabase: Client): Promise<ZenkokuStat[]> {
  const [salons, freeText, therapists, reviews, diaries, members] = await Promise.all([
    supabase.from('salons').select('id', { count: 'exact', head: true }).eq('is_hidden', false),
    supabase.from('free_salon_listings').select('id', { count: 'exact', head: true }).eq('is_active', true),
    supabase
      .from('therapists')
      .select('id, salons!therapists_salon_id_fkey!inner(id)', { count: 'exact', head: true })
      .eq('is_active', true)
      .eq('salons.is_hidden', false),
    supabase.from('therapist_reviews').select('id', { count: 'exact', head: true }).eq('status', 'approved'),
    supabase
      .from('diary_posts')
      .select('id, salons!inner(id)', { count: 'exact', head: true })
      .eq('salons.is_hidden', false)
      .eq('salons.listing_plan', 'standard'),
    // ★ 第2255便（カッキーさん）: 総会員数。会員はどの都道府県の人か分からないので、県で分けず全体の数を出す（県ごとのページでも同じ数）。
    //   今のトップと同じ関数（件数だけ返す）。読めなければ出さない。
    supabase.rpc('public_member_count'),
  ]);
  const memberCount = members.error ? null : Number(members.data);
  const list: { label: string; count: number | null; unit: string }[] = [
    { label: '掲載店舗', count: salons.count == null ? null : salons.count + (freeText.error ? 0 : (freeText.count ?? 0)), unit: '店' },
    { label: 'セラピスト', count: therapists.count, unit: '人' },
    { label: '口コミ', count: reviews.count, unit: '件' },
    { label: '写メ日記', count: diaries.count, unit: '件' },
    { label: '総会員数', count: Number.isFinite(memberCount) ? memberCount : null, unit: '人' },
  ];
  return list.filter((x): x is ZenkokuStat => typeof x.count === 'number' && x.count > 0);
}

async function fetchDiaries(supabase: Client, limit: number): Promise<ZenkokuDiary[]> {
  const { data, error } = await supabase
    .from('diary_posts')
    .select('id, images, title, created_at, salon_id, therapists(name, profile_image_url), salons!inner(name)')
    .eq('salons.is_hidden', false)
    .eq('salons.listing_plan', 'standard')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error || !data) return [];
  const rows = (data as unknown as DiaryRow[]).map((r) => {
    const t = one(r.therapists);
    return {
      id: r.id,
      image: (r.images ?? [])[0] ?? null,
      title: r.title ?? '',
      createdAt: r.created_at,
      salonId: r.salon_id,
      salonName: one(r.salons)?.name ?? '',
      therapistName: t?.name ?? '',
      therapistImage: t?.profile_image_url ?? null,
    };
  });
  return fillTherapistImages(supabase, rows, {
    salonId: (d) => d.salonId,
    image: (d) => d.therapistImage,
    set: (d, url) => ({ ...d, therapistImage: url }),
  });
}

export async function fetchZenkokuLive(): Promise<ZenkokuLive> {
  const supabase = createPublicClient();
  const [stats, reviews, diaries] = await Promise.all([
    fetchStats(supabase).catch(() => []),
    // 40件取ってから公開の条件で落とすので、3件だけ読まない（今のトップと同じ）
    getAllApprovedReviews(40).then((r) => r.slice(0, 3)).catch(() => []),
    fetchDiaries(supabase, 8).catch(() => []),
  ]);
  return { stats, reviews, diaries };
}
