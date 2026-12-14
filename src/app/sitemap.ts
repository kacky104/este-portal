import type { MetadataRoute } from 'next';
import { createPublicClient } from '@/app/lib/supabase/public';
import { fetchAllRows } from '@/app/lib/fetchAllRows';
import { fetchActiveJobsForSitemap, fetchAreaTagPairsWithActiveJobs, fetchActiveDispatchJobs } from '@/app/lib/jobs';
import { fetchPublishedArticlesForSitemap } from '@/app/lib/workArticles';
import { fetchPublishedMainArticlesForSitemap } from '@/app/lib/mainArticles';
import { jobsAreaHref, AREA_SLUGS_LIST, areaFromSlug, countSalonsInArea, isAreaPageIndexable, paidAreaRows } from '@/app/lib/areas';
import { fetchAreaSalonRows } from '@/app/lib/areaSalonRows';
import { sanitizeBadges } from '@/lib/therapistBadges';
import { badgeToSlug } from '@/lib/therapistBadgeSlugs';
import { ARTICLE_CATEGORY_ORDER } from '@/app/lib/articleCategories';
import { MAIN_ARTICLE_CATEGORY_ORDER } from '@/app/lib/mainArticleCategories';
import { getAllGlossaryMeta } from '@/app/lib/glossary';
import { getAllWorkGlossaryMeta } from '@/app/lib/workGlossary';

const SITE_URL = 'https://fukues.com';

// ISR：10分ごとに再生成（サイト他ページと同じ周期。新規求人／サロンを反映する）。
export const revalidate = 600;

// lastModified の方針（2026-08-05 変更）:
// 従来は実データの無い行に `new Date()` を入れていたため、revalidate（10分）ごとに
// 「全ページがたった今更新された」という嘘のシグナルを送り続けていた。Google は lastmod が
// 信用できないサイトではこのシグナル自体を無視するため、実更新日時（updated_at 等）を持つ
// エントリだけに lastModified を付け、持たないものは省略する（省略は仕様上問題ない）。

// Supabase(PostgREST) の既定 max-rows=1000 対策の全件ページング。
// /salons でも使うため src/app/lib/fetchAllRows.ts に移した（2026-08-06）。

// サイトマップ（本プロジェクト初の sitemap。求人フェーズ1で新規作成）。
// 公開データのみを anon クライアントで読む（非表示サロンは RLS＋明示フィルタで除外）。
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const supabase = createPublicClient();

  // 公開サロン／公開サロン所属セラピスト／掲載中求人を並列取得。失敗時は空配列（サイトマップは壊さない）。
  // ※salons/therapists/x_profiles/x_posts は fetchAllRows で全件ページング（.order は範囲取得の安定化に必須）。
  //   求人・コラムは件数規模が小さく lib 側取得のまま（1000件が見えてきたら同様にページング化する）。
  const [salonRows, therapistRows, jobs, areaTag, dispatchJobs, columnArticles, mainColumnArticles, xProfileRows, reviewRows] = await Promise.all([
    // updated_at は 20260806 マイグレーションで追加（bump・今すぐ系だけの変更では動かないトリガつき）。
    // courses は /salon/[id]/price を sitemap に入れるかの判定にだけ使う（0件＝準備中表示なので入れない）。
    fetchAllRows<{ id: number; updated_at: string | null; courses: unknown; listing_plan: string }>((from, to) =>
      supabase.from('salons').select('id, updated_at, courses, listing_plan').eq('is_hidden', false).order('id').range(from, to), 'sitemap:salons'),
    // is_active=true のみ。退店・非公開セラピストを載せると 404 が sitemap 経由で発生する
    // （2026-07-28: /therapist/38・/therapist/40 が Search Console で「見つかりませんでした(404)」）。
    //
    // ★★ therapists→salons の埋め込みは必ず `salons!therapists_salon_id_fkey` と名指しする
    //   （第595便で therapistColumns.ts / page.tsx / booking.ts / reviews.ts は直したが、
    //    ここだけ直し漏れていた。2026-09-21 のGSC週次点検で発覚）。
    //   CRM の表（crm_work_days・crm_work_ends・crm_pay_confirms）が salon_id＋therapist_id を
    //   主キーに持つため、名指ししないと PostgREST が「多対多」の道も候補に数えて
    //   PGRST201（あいまい）＝HTTP 300 で失敗する。fetchAllRows は data:null を空配列として扱うので
    //   ★ 失敗が「セラピスト0件」として静かに通り、sitemap から /therapist/[id] が449件まるごと消えていた。
    //   同時に diaryEntries（公開セラピスト集合で突き合わせ）・therapistBadgeEntries・
    //   /salon/[id]/therapists も連鎖で0件になっていた。
    fetchAllRows<{ id: number; salon_id: number; feature_badges: unknown; updated_at: string | null }>((from, to) =>
      supabase.from('therapists').select('id, salon_id, feature_badges, updated_at, salons!therapists_salon_id_fkey!inner(is_hidden)').eq('salons.is_hidden', false).eq('is_active', true).order('id').range(from, to), 'sitemap:therapists'),
    fetchActiveJobsForSitemap(),
    // 求人ありのエリア（areas のみ使う。エリア×タグ pairs は 2026-09-28 から noindex で不使用）。
    fetchAreaTagPairsWithActiveJobs(),
    // 出張専門ページ（/jobs/dispatch）は求人が1件以上あるときのみ列挙（エリアページと同じ「求人あり」方針）。
    fetchActiveDispatchJobs(),
    // 公開コラム（work_articles・published のみ）。詳細URL＋公開記事のあるカテゴリページに使う。
    fetchPublishedArticlesForSitemap(),
    // 本体コラム（main_articles・published のみ）。/column 配下のURLに使う。
    fetchPublishedMainArticlesForSitemap(),
    // fukuX: 承認済みプロフィール全件（個別投稿は 2026-09-28 から noindex で sitemap 対象外）。
    fetchAllRows<{ id: number; handle: string }>((from, to) =>
      supabase.from('x_profiles').select('id, handle').eq('status', 'approved').order('id').range(from, to), 'sitemap:x_profiles'),
    // ★ 2026-12-14（GSC週次点検）: 承認済み口コミ。/salon/[id]/reviews を「1件以上ある店だけ」載せる判定に使う。
    //   数え方は salon/[id]/subpageEmpty.ts の countSalonReviews と同じ
    //   （店宛て＝therapist_id null かつ salon_id 一致 ＋ その店の公開セラピスト宛て）。
    fetchAllRows<{ id: number; salon_id: number | null; therapist_id: number | null }>((from, to) =>
      supabase.from('therapist_reviews').select('id, salon_id, therapist_id').eq('status', 'approved').order('id').range(from, to), 'sitemap:reviews'),
  ]);

  // ★★★ 第1396便（2026-10-11・カッキーさん）: お店が 0件のエリア（/area/…・/working/…）は載せない。
  //   物差しはページ側の noindex と同じ（areas.ts の isAreaPageIndexable）。1件でも入れば、また載る。
  //   数が読めなかったとき（null）は全部載せる（今までどおり）。
  // ★★★ 第1398便: /area は【有料＋無料掲載】で数える（エリアページに無料掲載の店も並ぶ）。
  //   /working は【有料だけ】（無料掲載の店にはセラピストがいない）。ページ側の noindex と同じ分け方。
  const areaRows = await fetchAreaSalonRows();
  const paidRows = areaRows ? paidAreaRows(areaRows) : null;
  const indexableAreaSlugs = AREA_SLUGS_LIST.filter((slug) => {
    const a = areaFromSlug(slug);
    return !a || isAreaPageIndexable(areaRows ? countSalonsInArea(areaRows, a) : null);
  });
  const indexableWorkingSlugs = AREA_SLUGS_LIST.filter((slug) => {
    const a = areaFromSlug(slug);
    return !a || isAreaPageIndexable(paidRows ? countSalonsInArea(paidRows, a) : null);
  });

  // 主要な静的ページ（lastModified は実更新日時を持たないため省略）。
  const staticEntries: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/`, changeFrequency: 'daily', priority: 1 },
    { url: `${SITE_URL}/salons`, changeFrequency: 'daily', priority: 0.9 },
    { url: `${SITE_URL}/diary`, changeFrequency: 'daily', priority: 0.6 },
    // 全店舗の口コミ一覧（新着順）。
    { url: `${SITE_URL}/reviews`, changeFrequency: 'daily', priority: 0.6 },
    // fukuX承認店舗の一覧（TOP「📣 SNS」からの導線・各店 /x/u へのハブページ）。
    { url: `${SITE_URL}/x-shops`, changeFrequency: 'daily', priority: 0.6 },
    // 出勤中一覧・新人一覧・サロン新着情報（2026-07-12 canonical 明示とセットで sitemap 掲載）。
    { url: `${SITE_URL}/working`, changeFrequency: 'daily', priority: 0.6 },
    // ★ 第1081便: エリア別の出勤中（/working/[area]・6本）
    //   ★ 第1396便: お店が 0件のエリアは載せない（第1398便: 有料店だけで数えた indexableWorkingSlugs）
    ...indexableWorkingSlugs.map((slug) => ({ url: `${SITE_URL}/working/${slug}`, changeFrequency: 'daily' as const, priority: 0.5 })),
    // 特徴バッジ・エリアでのセラピスト検索ページ。
    { url: `${SITE_URL}/therapists`, changeFrequency: 'daily', priority: 0.7 },
    // 人気ランキング（トップ・ハンバーガーメニューから導線があり実在するが、
    // sitemap から漏れていた。2026-07-28 追加）。
    { url: `${SITE_URL}/ranking`, changeFrequency: 'daily', priority: 0.7 },
    { url: `${SITE_URL}/therapist/new`, changeFrequency: 'daily', priority: 0.6 },
    { url: `${SITE_URL}/news`, changeFrequency: 'daily', priority: 0.6 },
    { url: `${SITE_URL}/jobs`, changeFrequency: 'daily', priority: 0.8 },
    // お仕事マッチング（求職者向けCVページ。sitemap から漏れていた。2026-08-05 追加）。
    { url: `${SITE_URL}/jobs/matching`, changeFrequency: 'monthly', priority: 0.6 },
    // コラム一覧（公開記事の有無に関わらず存在する静的ページ）。
    { url: `${SITE_URL}/jobs/column`, changeFrequency: 'daily', priority: 0.7 },
    // 本体コラム一覧（/column・利用者向け）。
    { url: `${SITE_URL}/column`, changeFrequency: 'daily', priority: 0.7 },
    // メンズエステ用語集のハブ（/glossary・第349便）。語は下の glossaryEntries。
    { url: `${SITE_URL}/glossary`, changeFrequency: 'weekly', priority: 0.7 },
    // ★ 第970便: フクエスワークのセラピスト用語集のハブ（/jobs/glossary）。語は下の workGlossaryEntries。
    { url: `${SITE_URL}/jobs/glossary`, changeFrequency: 'weekly', priority: 0.6 },
    // ポリシー類（法令対応・E-E-A-T用の静的ページ。更新頻度は低い）。
    // 運営者情報（E-E-A-T用の静的ページ。2026-07-23追加）。
    { url: `${SITE_URL}/about`, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${SITE_URL}/points`, changeFrequency: 'weekly', priority: 0.4 }, // ★ 第1444便: フクエスポイント
    { url: `${SITE_URL}/terms`, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${SITE_URL}/privacy`, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${SITE_URL}/listing`, changeFrequency: 'yearly', priority: 0.3 },
    // /contact は noindex（contact/page.tsx）のため sitemap に載せない（2026-08-05）。
    // noindex ページを sitemap に入れると GSC で「送信されたURLに noindex タグ」エラーになる。
    // 会員登録案内（/join）。ポリシー類より更新頻度は高く、集客導線でもあるので monthly 0.5。
    { url: `${SITE_URL}/join`, changeFrequency: 'monthly', priority: 0.5 },
    // リンクバナー配布ページ（本体・ワーク。fukuX版 /x/banner と同じ yearly 0.3）。
    { url: `${SITE_URL}/banner`, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${SITE_URL}/jobs/banner`, changeFrequency: 'yearly', priority: 0.3 },
    // フクエスワークの規約・ポリシー（本体の特則。/x/terms 等と同じ yearly 0.3）。
    { url: `${SITE_URL}/jobs/terms`, changeFrequency: 'yearly', priority: 0.3 },
    { url: `${SITE_URL}/jobs/privacy`, changeFrequency: 'yearly', priority: 0.3 },
    // 公式ホームページ制作の案内（LP）とデザイン一覧（2026-08-15 追加）。
    // 店舗向けの集客導線なので /join と同じ monthly 0.5、その下層のデザイン一覧は 0.4。
    // どちらも noindex ではなく canonical も自ページを指していることを確認済み。
    // ※店舗ごとの公開HP（/hp/[slug]）は各店の独自ドメインで見せるものなのでここには入れない。
    { url: `${SITE_URL}/hp/templates`, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${SITE_URL}/hp/templates/designs`, changeFrequency: 'monthly', priority: 0.4 },
  ];

  // 本体フクエスのエリア別サロンページ（/area/[slug]・全6スラッグ）。
  //   ★ 第1396便: お店が 0件のエリアは載せない（ページ側も noindex）
  const areaPageEntries: MetadataRoute.Sitemap = indexableAreaSlugs.map((slug) => ({
    url: `${SITE_URL}/area/${slug}`,
    changeFrequency: 'daily',
    priority: 0.9,
  }));

  const salonEntries: MetadataRoute.Sitemap = salonRows.map((s) => ({
    url: `${SITE_URL}/salon/${s.id}`,
    ...(s.updated_at ? { lastModified: new Date(s.updated_at) } : {}),
    changeFrequency: 'weekly',
    priority: 0.7,
  }));

  const therapistEntries: MetadataRoute.Sitemap = therapistRows.map((t) => ({
    url: `${SITE_URL}/therapist/${t.id}`,
    ...(t.updated_at ? { lastModified: new Date(t.updated_at) } : {}),
    changeFrequency: 'weekly',
    priority: 0.5,
  }));

  // サロン配下サブページ（2026-08-06 追加）。固有 title/description・自己参照 canonical・
  // BreadcrumbList まで整備済みなのに sitemap には本体 /salon/[id] しか無かった。
  //
  // ただし既存の「中身ありのみ」方針（0件バッジ・0件タグを載せない）に合わせ、
  // **中身が必ず埋まる3種だけ**に絞る:
  //   - /info      … salons の店舗基本情報から常に生成される
  //   - /price     … courses が1件以上あるサロンのみ
  //   - /therapists… 公開セラピストが1名以上いるサロンのみ
  //   - /reviews   … 承認済み口コミが1件以上ある店のみ（2026-12-14 追加）
  // /diary・/news・/coupon は中身が0件のことがあり、薄いページを大量に送信すると
  // 「検出 - インデックス未登録」を増やすだけなので入れない（内部リンクからは到達できる）。
  // /imasugu は時刻ベースでクライアント描画＝初期HTMLが実質空なので同様に除外。
  // /book・/review/new は noindex なので当然対象外。
  const therapistCountBySalon = new Map<number, number>();
  for (const t of therapistRows) {
    therapistCountBySalon.set(t.salon_id, (therapistCountBySalon.get(t.salon_id) ?? 0) + 1);
  }
  // ★ 2026-12-14（GSC週次点検）: /reviews も【口コミ1件以上の店だけ】載せる。
  //   /salon/6/reviews が 9/21 は登録済み → 12/14「クロール済み - インデックス未登録」（前回クロール 7/12）に落ちていた。
  //   ページ側は 0件なら noindex（第1077便）なので、ここも同じ物差し＝noindex のURLは送らない。
  const therapistSalon = new Map<number, number>(therapistRows.map((t) => [t.id, t.salon_id]));
  const reviewCountBySalon = new Map<number, number>();
  for (const r of reviewRows) {
    const sid = r.therapist_id == null ? r.salon_id : therapistSalon.get(r.therapist_id);
    if (sid == null) continue;
    reviewCountBySalon.set(sid, (reviewCountBySalon.get(sid) ?? 0) + 1);
  }
  const salonSubpageEntries: MetadataRoute.Sitemap = salonRows.flatMap((s) => {
    // 無料掲載枠（第368便）はサブページを持たない（404）ので sitemap にも載せない。本体 /salon/[id] は salonEntries で載る。
    if (s.listing_plan === 'free') return [];
    const subs: string[] = ['info'];
    if (Array.isArray(s.courses) && s.courses.length > 0) subs.push('price');
    if ((therapistCountBySalon.get(s.id) ?? 0) > 0) subs.push('therapists');
    if ((reviewCountBySalon.get(s.id) ?? 0) > 0) subs.push('reviews');
    return subs.map((sub) => ({
      url: `${SITE_URL}/salon/${s.id}/${sub}`,
      ...(s.updated_at ? { lastModified: new Date(s.updated_at) } : {}),
      changeFrequency: 'weekly' as const,
      priority: 0.4,
    }));
  });

  // 写メ日記の詳細（/diary/[diary_id]）は 2026-09-28 から noindex のため sitemap に載せない
  // （GSC 3か月で約180件中177件が表示0。noindex を sitemap に入れると GSC でエラーになる）。

  // 特徴バッジ別ランディングページ（/therapists/badge/[slug]）。
  // 「中身ありのみ」方針：公開（is_active）セラピストが実際に持つバッジのスラッグだけを列挙し、
  // 0件バッジ（＝空ページ）は sitemap に入れない（求人タグページと同じ考え方）。
  const usedBadgeSlugs = (() => {
    const set = new Set<string>();
    for (const t of therapistRows) {
      for (const label of sanitizeBadges(t.feature_badges)) {
        const slug = badgeToSlug(label);
        if (slug) set.add(slug);
      }
    }
    return [...set];
  })();
  const therapistBadgeEntries: MetadataRoute.Sitemap = usedBadgeSlugs.map((slug) => ({
    url: `${SITE_URL}/therapists/badge/${slug}`,
    changeFrequency: 'daily',
    priority: 0.6,
  }));

  const jobEntries: MetadataRoute.Sitemap = jobs.map((j) => ({
    url: `${SITE_URL}/jobs/${j.id}`,
    ...(j.updatedAt ? { lastModified: new Date(j.updatedAt) } : {}),
    changeFrequency: 'weekly',
    priority: 0.6,
  }));

  // 特徴タグページ（/jobs/tag/[slug]）・エリア×タグ（/jobs/area/[slug]/tag/[tag]）は
  // 2026-09-28 から常に noindex のため sitemap に載せない（GSC 3か月で全件表示0）。

  // エリア別求人ページ（求人ありの通常エリアのみ）。jobsAreaHref で /jobs/area/<slug> を生成。
  const areaEntries: MetadataRoute.Sitemap = areaTag.areas.map((area) => ({
    url: `${SITE_URL}${jobsAreaHref(area)}`,
    changeFrequency: 'daily',
    priority: 0.7,
  }));

  // 出張専門ページ（/jobs/dispatch）。出張専門サロンの求人が1件以上あるときのみ列挙。
  const dispatchEntries: MetadataRoute.Sitemap =
    dispatchJobs.length > 0
      ? [{ url: `${SITE_URL}/jobs/dispatch`, changeFrequency: 'daily', priority: 0.7 }]
      : [];

  // コラム詳細（/jobs/column/[slug]）。published のみ・lastModified は updated_at（無ければ省略）。
  const columnArticleEntries: MetadataRoute.Sitemap = columnArticles.map((a) => ({
    url: `${SITE_URL}/jobs/column/${a.slug}`,
    ...(a.updatedAt ? { lastModified: new Date(a.updatedAt) } : {}),
    changeFrequency: 'monthly',
    priority: 0.6,
  }));

  // コラムのカテゴリ別ページ（/jobs/column/category/[key]）。
  // 既存のタグ/エリアと同じ「中身ありのみ」方針＝公開記事が1件以上あるカテゴリだけ列挙する
  // （0件カテゴリのページはsitemapに入れない）。順序は ARTICLE_CATEGORY_ORDER に従う。
  const publishedCategories = new Set(columnArticles.map((a) => a.category));
  const columnCategoryEntries: MetadataRoute.Sitemap = ARTICLE_CATEGORY_ORDER
    .filter((key) => publishedCategories.has(key))
    .map((key) => ({
      url: `${SITE_URL}/jobs/column/category/${key}`,
      changeFrequency: 'weekly',
      priority: 0.6,
    }));

  // 本体コラム詳細（/column/[slug]）・カテゴリ別（/column/category/[key]）。ワーク側と同方針
  // （published のみ・カテゴリは公開記事が1件以上あるものだけ）。
  const mainColumnArticleEntries: MetadataRoute.Sitemap = mainColumnArticles.map((a) => ({
    url: `${SITE_URL}/column/${a.slug}`,
    ...(a.updatedAt ? { lastModified: new Date(a.updatedAt) } : {}),
    changeFrequency: 'monthly',
    priority: 0.6,
  }));
  const publishedMainCategories = new Set(mainColumnArticles.map((a) => a.category));
  const mainColumnCategoryEntries: MetadataRoute.Sitemap = MAIN_ARTICLE_CATEGORY_ORDER
    .filter((key) => publishedMainCategories.has(key))
    .map((key) => ({
      url: `${SITE_URL}/column/category/${key}`,
      changeFrequency: 'weekly',
      priority: 0.6,
    }));

  // fukuX（/x配下）：トップ＋承認済みプロフィール＋トップレベル投稿。失敗時は空配列（サイトマップは壊さない）。
  const xStaticEntries: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}/x`, changeFrequency: 'daily', priority: 0.8 },
    // /x/terms・/x/privacy・/x/banner は 2026-09-28 から noindex のため載せない。
    { url: `${SITE_URL}/x/guide/user`, changeFrequency: 'monthly', priority: 0.4 },
    { url: `${SITE_URL}/x/guide/therapist`, changeFrequency: 'monthly', priority: 0.4 },
    { url: `${SITE_URL}/x/guide/shop`, changeFrequency: 'monthly', priority: 0.4 },
  ];

  const xProfileEntries: MetadataRoute.Sitemap = xProfileRows.map((p) => ({
    url: `${SITE_URL}/x/u/${encodeURIComponent(p.handle)}`,
    changeFrequency: 'weekly',
    priority: 0.5,
  }));

  // fukuX の個別投稿（/x/post/[id]）は 2026-09-28 から noindex のため sitemap に載せない。

  // メンズエステ用語集の各語（/glossary/<slug>・第349便）。DB ではなく src/content/glossary/*.md を
  // ビルド時に読む（同期・fs）。lastModified は frontmatter の publishedAt（実日付を持つので付けてよい）。
  const glossaryEntries: MetadataRoute.Sitemap = getAllGlossaryMeta().map((m) => ({
    url: `${SITE_URL}/glossary/${m.slug}`,
    lastModified: new Date(`${m.publishedAt}T00:00:00+09:00`),
    changeFrequency: 'monthly',
    priority: 0.6,
  }));

  // ★ 第970便: セラピスト用語集の各語（/jobs/glossary/<slug>）。src/content/work-glossary/*.md。
  const workGlossaryEntries: MetadataRoute.Sitemap = getAllWorkGlossaryMeta().map((m) => ({
    url: `${SITE_URL}/jobs/glossary/${m.slug}`,
    lastModified: new Date(`${m.publishedAt}T00:00:00+09:00`),
    changeFrequency: 'monthly',
    priority: 0.5,
  }));

  return [
    ...staticEntries,
    ...glossaryEntries,
    ...workGlossaryEntries,
    ...areaPageEntries,
    ...salonEntries,
    ...salonSubpageEntries,
    ...therapistEntries,
    ...therapistBadgeEntries,
    ...jobEntries,
    ...areaEntries,
    ...dispatchEntries,
    ...columnCategoryEntries,
    ...columnArticleEntries,
    ...mainColumnCategoryEntries,
    ...mainColumnArticleEntries,
    ...xStaticEntries,
    ...xProfileEntries,
  ];
}
