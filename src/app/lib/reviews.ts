// 口コミ（therapist_reviews）の公開/共通の読み取り。
// 公開ページ（ISR）から呼ぶため、必ず cookieレス匿名クライアント createPublicClient を使う
// ＝ cookies() を呼ばないので動的化せず revalidate が効く。
//
// therapist_reviews と profiles/therapists の間には PostgREST の FK 埋め込みが使えないため、
// 「reviews を取得 → user_id / therapist_id を集めて別クエリで引き、JS 側でマッピング」する方式にする。
//
// ★「総合」「店舗評価」は保存しない＝計算で出す
//  - 各口コミの総合 = (rating_service + rating_technique + rating_reception) / 3（表示時に計算）。
//  - 店舗の評価 = その店舗に salon_id で属する is_active=true セラピストへの承認済み口コミを束ね、
//    3軸平均・総合平均・総件数を計算で出す（salons に評価列は作らない）。

import { createPublicClient } from '@/app/lib/supabase/public';
import { loadTherapistPlaceholders } from '@/app/lib/therapistPlaceholder';
import { pickWithTable } from '@/lib/therapistPlaceholder';
import { createServiceClient } from '@/app/lib/supabase/service';

export type ApprovedReview = {
  id: string;
  therapistId: number | null; // 店舗宛て（無料掲載枠・第368便）は null。セラピスト宛ては従来どおり数値。
  ratingService: number;
  ratingTechnique: number;
  ratingReception: number;
  overall: number; // 3軸平均（小数1位）
  body: string;
  visitedOn: string; // 'YYYY-MM-DD'
  createdAt: string;
  nickname: string; // 無ければ 'ゲスト'
  therapistName?: string; // サロン単位の一覧で「○○さんへの口コミ」表示に使う。セラピスト単位の取得では付与しない。
  therapistImage?: string | null; // サロン単位の一覧で丸アイコン表示に使う。セラピスト単位の取得では付与しない。
  salonName?: string; // 全店舗一覧（/reviews）で所属店名を表示・リンクするのに使う。他の取得では付与しない。
  salonId?: number; // 全店舗一覧（/reviews）で /salon/[id] へのリンクに使う。
};

export type ReviewStats = {
  count: number;
  avgService: number | null;
  avgTechnique: number | null;
  avgReception: number | null;
  avgOverall: number | null; // 全行 overall の平均（0件は null）
};

// 配列の平均を小数1位で返す（空なら null）。
function avg1(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const sum = nums.reduce((a, b) => a + b, 0);
  return Math.round((sum / nums.length) * 10) / 10;
}

// 1件の3軸から総合（小数1位）を計算。
function overallOf(service: number, technique: number, reception: number): number {
  return Math.round(((service + technique + reception) / 3) * 10) / 10;
}

type ReviewRow = {
  id: string | number;
  therapist_id: number | null; // 店舗宛て（無料掲載枠・第368便）は null。
  salon_id: number | null; // 店舗宛てのときだけ入る（セラピスト宛ては null）。
  // 退会済み会員の口コミは NULL（therapist_reviews_user_id_fkey が ON DELETE SET NULL）。
  // 本文は残し、表示名だけ「ゲスト」に落とす＝匿名化（2026-08-03）。
  user_id: string | null;
  rating_service: number | string;
  rating_technique: number | string;
  rating_reception: number | string;
  body: string | null;
  visited_on: string;
  created_at: string;
};

const REVIEW_COLUMNS =
  'id, therapist_id, salon_id, user_id, rating_service, rating_technique, rating_reception, body, visited_on, created_at';

// user_id → nickname のマップを引く（空配列なら空マップ）。nickname 未設定/空白は載せない。
// 退会済み（user_id が NULL）の行は引く対象から外す。
async function fetchNicknameMap(
  supabase: ReturnType<typeof createPublicClient>,
  userIds: (string | null)[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const ids = userIds.filter((id): id is string => !!id);
  if (ids.length === 0) return map;
  const { data: profiles } = await supabase
    .from('profiles')
    .select('id, nickname')
    .in('id', ids);
  (profiles ?? []).forEach((p) => {
    const nn = (p.nickname as string | null)?.trim();
    if (nn) map.set(p.id as string, nn);
  });
  return map;
}

// 表示名の解決。未設定・退会済み（user_id が NULL）はどちらも「ゲスト」。
function nicknameOf(map: Map<string, string>, userId: string | null): string {
  return (userId ? map.get(userId) : undefined) ?? 'ゲスト';
}

// 3軸の数値配列から ReviewStats を組み立てる（取得済み行を渡す）。
function statsFromRows(rows: ReviewRow[]): ReviewStats {
  if (rows.length === 0) {
    return { count: 0, avgService: null, avgTechnique: null, avgReception: null, avgOverall: null };
  }
  const services = rows.map((r) => Number(r.rating_service));
  const techniques = rows.map((r) => Number(r.rating_technique));
  const receptions = rows.map((r) => Number(r.rating_reception));
  const overalls = rows.map((_, i) => overallOf(services[i], techniques[i], receptions[i]));
  return {
    count: rows.length,
    avgService: avg1(services),
    avgTechnique: avg1(techniques),
    avgReception: avg1(receptions),
    avgOverall: avg1(overalls),
  };
}

// 承認済みの口コミを新しい順で取得し、各レビューに overall と nickname（無ければ 'ゲスト'）を付与。
export async function getApprovedReviews(therapistId: number): Promise<ApprovedReview[]> {
  if (!Number.isFinite(therapistId)) return [];
  const supabase = createPublicClient();

  const { data, error } = await supabase
    .from('therapist_reviews')
    .select(REVIEW_COLUMNS)
    .eq('therapist_id', therapistId)
    .eq('status', 'approved')
    .order('created_at', { ascending: false });
  if (error || !data || data.length === 0) return [];
  const rows = data as unknown as ReviewRow[];

  const userIds = [...new Set(rows.map((r) => r.user_id))];
  const nameMap = await fetchNicknameMap(supabase, userIds);

  return rows.map((r) => {
    const s = Number(r.rating_service);
    const t = Number(r.rating_technique);
    const rc = Number(r.rating_reception);
    return {
      id: String(r.id),
      therapistId: r.therapist_id,
      ratingService: s,
      ratingTechnique: t,
      ratingReception: rc,
      overall: overallOf(s, t, rc),
      body: r.body ?? '',
      visitedOn: String(r.visited_on),
      createdAt: String(r.created_at),
      nickname: nicknameOf(nameMap, r.user_id),
    };
  });
}

// セラピスト単位の承認済み集計（件数・3軸平均・総合平均）。
export async function getReviewStats(therapistId: number): Promise<ReviewStats> {
  if (!Number.isFinite(therapistId)) {
    return { count: 0, avgService: null, avgTechnique: null, avgReception: null, avgOverall: null };
  }
  const supabase = createPublicClient();

  const { data, error } = await supabase
    .from('therapist_reviews')
    .select('rating_service, rating_technique, rating_reception')
    .eq('therapist_id', therapistId)
    .eq('status', 'approved');
  if (error || !data) {
    return { count: 0, avgService: null, avgTechnique: null, avgReception: null, avgOverall: null };
  }
  return statsFromRows(data as unknown as ReviewRow[]);
}

// 店舗単位の承認済み集計：salon_id で属する is_active=true セラピストへの承認済み口コミを束ねて計算。
export async function getSalonReviewStats(salonId: number): Promise<ReviewStats> {
  const empty: ReviewStats = {
    count: 0,
    avgService: null,
    avgTechnique: null,
    avgReception: null,
    avgOverall: null,
  };
  if (!Number.isFinite(salonId)) return empty;
  const supabase = createPublicClient();

  // 1. 在籍（is_active=true）セラピストの id 一覧。
  const { data: therapists } = await supabase
    .from('therapists')
    .select('id')
    .eq('salon_id', salonId)
    .eq('is_active', true);
  const ids = (therapists ?? []).map((t) => t.id as number);
  if (ids.length === 0) return empty;

  // 2. その therapist_id 群に対する承認済み口コミ。
  const { data, error } = await supabase
    .from('therapist_reviews')
    .select('rating_service, rating_technique, rating_reception')
    .in('therapist_id', ids)
    .eq('status', 'approved');
  if (error || !data) return empty;

  return statsFromRows(data as unknown as ReviewRow[]);
}

// サロン単位の承認済み口コミ一覧（在籍 is_active=true セラピストへの承認済みを新しい順）。
// 各口コミに対象セラピスト名（therapistName）を付与する。getApprovedReviews/getSalonReviewStats のロジックを組み合わせ。
export async function getSalonApprovedReviews(salonId: number): Promise<ApprovedReview[]> {
  if (!Number.isFinite(salonId)) return [];
  const supabase = createPublicClient();

  // 1. 在籍（is_active=true）セラピストの id, name, 画像 → id→{name, image} マップ。
  const { data: therapists } = await supabase
    .from('therapists')
    .select('id, name, profile_image_url')
    .eq('salon_id', salonId)
    .eq('is_active', true);
  const therapistRows = therapists ?? [];
  if (therapistRows.length === 0) return [];
  // ★ 既定画像（第217便）: 口コミの横の顔。★ 本人 → 店舗 → 運営。
  const phTable = await loadTherapistPlaceholders(supabase, [salonId]);
  const byId = new Map<number, { name: string; image: string | null }>();
  therapistRows.forEach((t) =>
    byId.set(t.id as number, {
      name: (t.name as string) ?? '',
      image: pickWithTable((t.profile_image_url as string | null) ?? null, salonId, phTable),
    }),
  );
  const ids = [...byId.keys()];

  // 2. その therapist_id 群への承認済み口コミ（新しい順）。
  const { data, error } = await supabase
    .from('therapist_reviews')
    .select(REVIEW_COLUMNS)
    .in('therapist_id', ids)
    .eq('status', 'approved')
    .order('created_at', { ascending: false });
  if (error || !data || data.length === 0) return [];
  const rows = data as unknown as ReviewRow[];

  // 3. nickname を別クエリ解決（無ければ 'ゲスト'）。
  const userIds = [...new Set(rows.map((r) => r.user_id))];
  const nameMap = await fetchNicknameMap(supabase, userIds);

  return rows.map((r) => {
    const s = Number(r.rating_service);
    const t = Number(r.rating_technique);
    const rc = Number(r.rating_reception);
    return {
      id: String(r.id),
      therapistId: r.therapist_id,
      ratingService: s,
      ratingTechnique: t,
      ratingReception: rc,
      overall: overallOf(s, t, rc),
      body: r.body ?? '',
      visitedOn: String(r.visited_on),
      createdAt: String(r.created_at),
      nickname: nicknameOf(nameMap, r.user_id),
      therapistName: byId.get(r.therapist_id as number)?.name ?? '',
      therapistImage: byId.get(r.therapist_id as number)?.image ?? null,
    };
  });
}

// ── 無料掲載店の店舗宛て口コミ（第368便）─────────────────────────
// 店舗宛て＝ therapist_id NULL・salon_id 一致・承認済み。無料掲載店の簡易ページ／口コミ一覧だけで使う。
// ★ 本契約店の表示（getSalonReviewStats・getSalonApprovedReviews）はこれと別で、1ミリも変えない。

/** 無料掲載店の店舗宛て口コミの集計（第368便）。therapist_id NULL・salon_id 一致・承認済み。 */
export async function getFreeSalonReviewStats(salonId: number): Promise<ReviewStats> {
  const empty: ReviewStats = { count: 0, avgService: null, avgTechnique: null, avgReception: null, avgOverall: null };
  if (!Number.isFinite(salonId)) return empty;
  const supabase = createPublicClient();

  const { data, error } = await supabase
    .from('therapist_reviews')
    .select('rating_service, rating_technique, rating_reception')
    .eq('salon_id', salonId)
    .is('therapist_id', null)
    .eq('status', 'approved');
  if (error || !data) return empty;
  return statsFromRows(data as unknown as ReviewRow[]);
}

/** 無料掲載店の店舗宛て口コミを新しい順（limit 省略で全件）。therapistName は付けない。 */
export async function getFreeSalonApprovedReviews(salonId: number, limit?: number): Promise<ApprovedReview[]> {
  if (!Number.isFinite(salonId)) return [];
  const supabase = createPublicClient();

  let query = supabase
    .from('therapist_reviews')
    .select(REVIEW_COLUMNS)
    .eq('salon_id', salonId)
    .is('therapist_id', null)
    .eq('status', 'approved')
    .order('created_at', { ascending: false });
  if (typeof limit === 'number') query = query.limit(limit);
  const { data, error } = await query;
  if (error || !data || data.length === 0) return [];
  const rows = data as unknown as ReviewRow[];

  const userIds = [...new Set(rows.map((r) => r.user_id))];
  const nameMap = await fetchNicknameMap(supabase, userIds);

  return rows.map((r) => {
    const s = Number(r.rating_service);
    const t = Number(r.rating_technique);
    const rc = Number(r.rating_reception);
    return {
      id: String(r.id),
      therapistId: null,
      ratingService: s,
      ratingTechnique: t,
      ratingReception: rc,
      overall: overallOf(s, t, rc),
      body: r.body ?? '',
      visitedOn: String(r.visited_on),
      createdAt: String(r.created_at),
      nickname: nicknameOf(nameMap, r.user_id),
    };
  });
}

// 全店舗の承認済み口コミを新着順で取得（/reviews 用）。
// 公開ルール：非表示サロン所属・非在籍（is_active=false）セラピストの口コミは除外。
// 各口コミに therapistName/Image＋salonName/Id を付与し、一覧で「誰・どの店」を出せるようにする。
// created_at 降順で最新 limit 件を取得してから公開フィルタ（件数は緩めに取る）。
export async function getAllApprovedReviews(limit = 200): Promise<ApprovedReview[]> {
  const supabase = createPublicClient();

  // 1. 最新の承認済み口コミ（新着順・上限 limit）。
  const { data, error } = await supabase
    .from('therapist_reviews')
    .select(REVIEW_COLUMNS)
    .eq('status', 'approved')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error || !data || data.length === 0) return [];
  const rows = data as unknown as ReviewRow[];

  // 2. 対象セラピスト → 名前/画像/所属店（公開・在籍のみ）。非表示店/非在籍はここで落ちる。
  // ★ 店舗宛て（therapist_id=null・第368便）はここで除外＝/reviews と TOP 新着には出さない（§12 で対応予定）。
  const therapistIds = [...new Set(rows.map((r) => r.therapist_id))].filter((x): x is number => x != null);
  const { data: therapists } = await supabase
    .from('therapists')
    .select('id, name, profile_image_url, salon_id, salons!therapists_salon_id_fkey!inner(name, is_hidden)')
    .in('id', therapistIds)
    .eq('is_active', true)
    .eq('salons.is_hidden', false);
  // ★ 既定画像（第217便）: 口コミの横の顔。★ 本人 → 店舗 → 運営。
  const phTable = await loadTherapistPlaceholders(supabase, (therapists ?? []).map((t) => t.salon_id as number));
  const byId = new Map<number, { name: string; image: string | null; salonId: number; salonName: string }>();
  for (const t of therapists ?? []) {
    const s = Array.isArray(t.salons) ? t.salons[0] : t.salons;
    byId.set(t.id as number, {
      name: (t.name as string) ?? '',
      image: pickWithTable((t.profile_image_url as string | null) ?? null, t.salon_id as number, phTable),
      salonId: t.salon_id as number,
      salonName: ((s as { name?: string } | null)?.name as string) ?? '',
    });
  }

  // 3. nickname を別クエリ解決（無ければ 'ゲスト'）。
  const userIds = [...new Set(rows.map((r) => r.user_id))];
  const nameMap = await fetchNicknameMap(supabase, userIds);

  // 4. 公開対象（byId に残った）口コミだけを組み立て（新着順は rows の順序を維持）。
  return rows
    .filter((r) => r.therapist_id != null && byId.has(r.therapist_id))
    .map((r) => {
      const info = byId.get(r.therapist_id as number)!;
      const s = Number(r.rating_service);
      const t = Number(r.rating_technique);
      const rc = Number(r.rating_reception);
      return {
        id: String(r.id),
        therapistId: r.therapist_id,
        ratingService: s,
        ratingTechnique: t,
        ratingReception: rc,
        overall: overallOf(s, t, rc),
        body: r.body ?? '',
        visitedOn: String(r.visited_on),
        createdAt: String(r.created_at),
        nickname: nicknameOf(nameMap, r.user_id),
        therapistName: info.name,
        therapistImage: info.image,
        salonName: info.salonName,
        salonId: info.salonId,
      };
    });
}

// ── 指定した店舗の新着口コミ（/area/[slug] と /salon/[id] のブロック用）──────
//
// ★★★ なぜ「全店の新着を取ってから絞る」ではないか
//   全店の新着N件を取ってからエリアで間引くと、そのエリアに最近の口コミが無いだけで
//   【古い口コミがあっても0件】になる。0件の理由が「本当に無い」のか
//   「窓から溢れただけ」なのか、画面からは区別がつかない（第35便の反省6と同じ形）。
//   → ★ 先に店舗で絞り、そのうえで新着N件を取る。この順序でしか「無い」と言い切れない。
//
// ★★ 公開ルールは getAllApprovedReviews と同じ（非在籍セラピスト・非表示店を除く）。
//   ここでは埋め込み（therapists!inner → salons!inner）でDB側に判定させている。
//   ★ 一覧（/reviews）と食い違わせないこと。食い違うと「一覧に無い口コミがエリアに出る」になる。
export async function getLatestReviewsForSalons(
  salonIds: number[],
  limit = 3,
): Promise<ApprovedReview[]> {
  if (salonIds.length === 0) return [];
  const supabase = createPublicClient();

  const { data, error } = await supabase
    .from('therapist_reviews')
    .select(
      `${REVIEW_COLUMNS}, therapists!inner(id, name, profile_image_url, salon_id, salons!therapists_salon_id_fkey!inner(name, is_hidden))`,
    )
    .eq('status', 'approved')
    .eq('therapists.is_active', true)
    .eq('therapists.salons.is_hidden', false)
    .in('therapists.salon_id', salonIds)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error || !data || data.length === 0) return [];

  type Embedded = ReviewRow & {
    therapists:
      | { id: number; name: string; profile_image_url: string | null; salon_id: number; salons: { name?: string } | { name?: string }[] | null }
      | Array<{ id: number; name: string; profile_image_url: string | null; salon_id: number; salons: { name?: string } | { name?: string }[] | null }>
      | null;
  };
  const rows = data as unknown as Embedded[];

  const nameMap = await fetchNicknameMap(supabase, rows.map((r) => r.user_id));
  // ★ 既定画像（第217便）: 口コミの横の顔。★ 本人 → 店舗 → 運営。
  const phTable = await loadTherapistPlaceholders(supabase, salonIds);

  return rows.map((r) => {
    // 埋め込みは1件でも配列で返ることがある（PostgREST の関係の解釈による）。両方に耐える。
    const t = Array.isArray(r.therapists) ? r.therapists[0] : r.therapists;
    const sal = t ? (Array.isArray(t.salons) ? t.salons[0] : t.salons) : null;
    const service = Number(r.rating_service);
    const technique = Number(r.rating_technique);
    const reception = Number(r.rating_reception);
    return {
      id: String(r.id),
      therapistId: r.therapist_id,
      ratingService: service,
      ratingTechnique: technique,
      ratingReception: reception,
      overall: overallOf(service, technique, reception),
      body: r.body ?? '',
      visitedOn: String(r.visited_on),
      createdAt: String(r.created_at),
      nickname: nicknameOf(nameMap, r.user_id),
      therapistName: t?.name ?? '',
      therapistImage: pickWithTable(t?.profile_image_url ?? null, t?.salon_id ?? null, phTable),
      salonName: sal?.name ?? '',
      salonId: t?.salon_id,
    };
  });
}

// ── 口コミ数によるセラピストランキング（/reviews のタブ用） ──
// 「セラピスト」タブ＝殿堂入りに届かない件数を多い順（TOP50人まで）／「殿堂入り」タブ＝下の本数以上。
//
// ★★★ 殿堂入りの本数は【この定数ただ1つ】が正（2026-09-09・カッキーさんの指示で 51件 → 21件）。
//   ★ 画面の説明文（/reviews のタブ）もこの定数から作る。★ 数字を直に書かない
//     （★ 前は本文に「51件」と3か所書いてあり、変えるたびに書き忘れが出る形だった）。
// 同数のときは総合平均が高い順 → さらに同点なら最新口コミが新しい順。
/** 殿堂入りに必要な口コミ件数（これ以上で殿堂入り）。 */
export const HALL_OF_FAME_MIN = 21;

/**
 * ★ 第922便（カッキーさん）: 口コミ数ランキングに載る【下値】（この件数以上で載る）。
 *   ★ 今は1件から。載るセラピストが増えてきたら 2 → 3 … と切り上げる（この1か所を変えるだけ）。
 *   ★ 下値を上げても順位は「件数だけ・詰めて数える」のまま（一番多い件数が1位）。/cast の札も同じ判定。
 */
export const REVIEW_RANK_MIN = 1;

export type TherapistReviewRankItem = {
  id: number;
  rank: number; // 各リスト内の順位（1始まり）
  name: string;
  image: string | null;
  salonId: number;
  salonName: string;
  reviewCount: number;
  avgOverall: number; // 3軸平均の総合を全口コミで平均（小数1位）
};

export type TherapistReviewRanking = {
  ranking: TherapistReviewRankItem[]; // HALL_OF_FAME_MIN 未満・順位50位まで（同じ件数は同じ順位・第920便）
  hallOfFame: TherapistReviewRankItem[]; // HALL_OF_FAME_MIN 以上（殿堂入り）
};

export async function getTherapistReviewRanking(): Promise<TherapistReviewRanking> {
  const empty: TherapistReviewRanking = { ranking: [], hallOfFame: [] };
  const supabase = createPublicClient();

  // 1. 承認済み口コミの3軸＋対象IDを全件取得（PostgREST の1リクエスト上限対策に1000件ずつページング）。
  type CountRow = {
    therapist_id: number | null; // 店舗宛て（無料掲載枠・第368便）は null。
    rating_service: number | string;
    rating_technique: number | string;
    rating_reception: number | string;
    created_at: string;
  };
  const all: CountRow[] = [];
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('therapist_reviews')
      .select('therapist_id, rating_service, rating_technique, rating_reception, created_at')
      .eq('status', 'approved')
      .order('created_at', { ascending: false })
      .range(from, from + PAGE - 1);
    if (error || !data || data.length === 0) break;
    all.push(...(data as unknown as CountRow[]));
    if (data.length < PAGE) break;
  }
  if (all.length === 0) return empty;

  // 2. therapist_id ごとに件数・総合値・最新口コミ日時を集計。
  const agg = new Map<number, { count: number; overalls: number[]; latest: string }>();
  for (const r of all) {
    // ★ 店舗宛て（無料掲載枠・第368便）は therapist_id NULL。ここで弾かないと agg に null キーが入り、
    //   後段の therapistIds に null が混ざって .in('id', [null, …]) になり、セラピストランキングが空になりうる。
    if (r.therapist_id == null) continue;
    const o = overallOf(Number(r.rating_service), Number(r.rating_technique), Number(r.rating_reception));
    const cur = agg.get(r.therapist_id);
    if (cur) {
      cur.count += 1;
      cur.overalls.push(o);
      if (r.created_at > cur.latest) cur.latest = r.created_at;
    } else {
      agg.set(r.therapist_id, { count: 1, overalls: [o], latest: String(r.created_at) });
    }
  }

  // 3. 公開対象セラピストの情報（在籍 is_active=true・非表示サロン除外）。getAllApprovedReviews と同じ公開ルール。
  const therapistIds = [...agg.keys()];
  const { data: therapists } = await supabase
    .from('therapists')
    .select('id, name, profile_image_url, salon_id, salons!therapists_salon_id_fkey!inner(name, is_hidden)')
    .in('id', therapistIds)
    .eq('is_active', true)
    .eq('salons.is_hidden', false);

  // 4. 表示アイテムを組み立て → 件数降順 → 総合平均降順 → 最新口コミ降順でソート。
  // ★ 既定画像（第217便）: 口コミランキングの顔。★ 本人 → 店舗 → 運営。
  const phTable = await loadTherapistPlaceholders(supabase, (therapists ?? []).map((t) => t.salon_id as number));
  const items: (TherapistReviewRankItem & { latest: string })[] = [];
  for (const t of therapists ?? []) {
    const a = agg.get(t.id as number);
    if (!a) continue;
    const s = Array.isArray(t.salons) ? t.salons[0] : t.salons;
    items.push({
      id: t.id as number,
      rank: 0, // 後で採番
      name: (t.name as string) ?? '',
      image: pickWithTable((t.profile_image_url as string | null) ?? null, t.salon_id as number, phTable),
      salonId: t.salon_id as number,
      salonName: ((s as { name?: string } | null)?.name as string) ?? '',
      reviewCount: a.count,
      avgOverall: avg1(a.overalls) ?? 0,
      latest: a.latest,
    });
  }
  items.sort(
    (x, y) =>
      y.reviewCount - x.reviewCount ||
      y.avgOverall - x.avgOverall ||
      (y.latest > x.latest ? 1 : y.latest < x.latest ? -1 : 0),
  );

  // 5. 殿堂入り未満＝通常ランキング（TOP50人まで）／HALL_OF_FAME_MIN 以上＝殿堂入り。各リスト内で1位から採番。
  //    ★ 人数の上限（TOP50人）は口コミの本数とは別の話。★ ここは変えていない。
  //
  // ★★ 第920便（2026-09-27・カッキーさん）: 順位は【口コミの件数だけ】で決める（同じ件数は同じ順位）。
  //   ★ 順位の数え方は「詰めて数える」: 2件が2人＝1位・1件が100人＝全員2位。
  //     1人が3件になったら 3件＝1位・2件＝2位・1件＝3位（1件の子は「4位」ではなく「3位」）。
  //   ★ 載せるのは【順位が50位まで】の全員（人数ではない）。★ 殿堂入り未満は最大20件＝最大20段なので、
  //     今の決まりでは口コミが1件でもある子は全員載る。
  //   ★ 同じ順位の中の並びは今までどおり（総合平均が高い順 → 最新口コミが新しい順）。順位の数字には関係しない。
  const RANK_LIMIT = 20; // ★ 第921便: 見出し「TOP20」に合わせた（殿堂入り未満は最大20段なので、実際に切れることはない）
  const ranking: TherapistReviewRankItem[] = [];
  let denseRank = 0;
  let prevCount: number | null = null;
  for (const { latest: _latest, ...t } of items.filter((x) => x.reviewCount < HALL_OF_FAME_MIN && x.reviewCount >= REVIEW_RANK_MIN)) {
    if (t.reviewCount !== prevCount) { denseRank += 1; prevCount = t.reviewCount; }
    if (denseRank > RANK_LIMIT) break;
    ranking.push({ ...t, rank: denseRank });
  }
  const hallOfFame = items
    .filter((t) => t.reviewCount >= HALL_OF_FAME_MIN)
    .map(({ latest: _latest, ...t }, i) => ({ ...t, rank: i + 1 }));
  return { ranking, hallOfFame };
}

// 承認済み口コミからサロンの rating/review_count を計算し salons に焼き込む（キャッシュ列同期）。
// 評価の定義は getSalonReviewStats と同一（is_active セラピストの承認済み口コミの総合平均・件数）。
// 同じ計算ヘルパー（overallOf/avg1 → statsFromRows）を使い回し、カードと詳細で値がズレないようにする。
// salons への書き込みは service_role が必要なため createServiceClient を使う。
// 承認/却下/削除アクションから、DB更新が成功した後に呼ぶ。
export async function syncSalonRating(salonId: number): Promise<void> {
  if (!Number.isFinite(salonId)) return;
  const svc = createServiceClient();

  // 1. 在籍（is_active=true）セラピストの id 群。
  // ★ 第2207便（2026-12-30）: 下の3つの読み取りのどれかが失敗したら、書き込まずに戻る。
  //   これまでは読めないと「口コミ0件」として rating=0・review_count=0 を焼いてしまうおそれがあった。
  //   （戻っても、次に口コミを承認・却下・削除したときにまた計算し直される）
  const { data: therapists, error: tErr } = await svc
    .from('therapists')
    .select('id')
    .eq('salon_id', salonId)
    .eq('is_active', true);
  if (tErr || !therapists) { console.error('[syncSalonRating] therapists を読めないので書き込まない', salonId, tErr?.message); return; }
  const ids = (therapists ?? []).map((t) => t.id as number);

  // 2. その therapist_id 群の承認済み口コミ3軸（0人/0件なら空配列＝rating0/count0）。
  let rows: ReviewRow[] = [];
  if (ids.length > 0) {
    const { data, error: rErr } = await svc
      .from('therapist_reviews')
      .select('rating_service, rating_technique, rating_reception')
      .in('therapist_id', ids)
      .eq('status', 'approved');
    if (rErr || !data) { console.error('[syncSalonRating] 口コミを読めないので書き込まない', salonId, rErr?.message); return; }
    rows = (data ?? []) as unknown as ReviewRow[];
  }

  // 2b. 店舗宛ての承認済み口コミ（無料掲載枠・第368便。therapist_id NULL・salon_id 一致）も足す。
  //     ★ 無料掲載店には在籍セラピストがいないので、この行が無いと rating/review_count が焼けない。
  const { data: storeRows, error: sErr } = await svc
    .from('therapist_reviews')
    .select('rating_service, rating_technique, rating_reception')
    .eq('salon_id', salonId)
    .is('therapist_id', null)
    .eq('status', 'approved');
  if (sErr || !storeRows) { console.error('[syncSalonRating] 店舗宛ての口コミを読めないので書き込まない', salonId, sErr?.message); return; }
  rows = rows.concat((storeRows ?? []) as unknown as ReviewRow[]);

  // 3. getSalonReviewStats と同一の計算（statsFromRows）で総合平均・件数。
  const stats = statsFromRows(rows);
  const rating = stats.avgOverall ?? 0; // 0件は 0
  const reviewCount = stats.count;

  // 4. salons の既存 rating/review_count 列に焼き込む（新規列は作らない）。
  await svc.from('salons').update({ rating, review_count: reviewCount }).eq('id', salonId);
}

// 投稿フォームの選択肢用：在籍（is_active=true）セラピストを name 昇順で返す。
// 在籍一覧自体は公開情報なので createPublicClient でよい。
export async function getSalonActiveTherapists(
  salonId: number,
): Promise<{ id: number; name: string }[]> {
  if (!Number.isFinite(salonId)) return [];
  const supabase = createPublicClient();

  const { data } = await supabase
    .from('therapists')
    .select('id, name')
    .eq('salon_id', salonId)
    .eq('is_active', true)
    .order('name', { ascending: true });
  return (data ?? []).map((t) => ({ id: t.id as number, name: (t.name as string) ?? '' }));
}
