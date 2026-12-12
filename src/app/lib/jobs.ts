import { createPublicClient } from '@/app/lib/supabase/public';
import { AREA_ORDER, ALL_AREA, DISPATCH_AREA, areaDbKeys, normalizeAreaKey } from '@/app/lib/areas';

// ★ 第1373便: 店のエリア（salons.area / area2）で求人を絞る or 条件。まとめる前のエリアの値が DB に残っていても拾う（areaDbKeys）。
//   値をダブルクォートで囲み、PostgREST の or 構文の予約文字と衝突しないようにする。
const salonAreaOr = (area: string) => areaDbKeys(area).flatMap((k) => [`area.eq."${k}"`, `area2.eq."${k}"`]).join(',');

// リンクバナー設置特典で「求人カード優先表示」に使う重み（求人版・本体 CARD_BOOST_WEIGHT と同値）。
// 求人一覧の30分ごとシャッフルで job_boost=true の求人に与える重み。
// 1.0=従来（差なし）。1.5 で「一覧の上側（半数より上）に来やすくなる」効果になる。
export const JOB_BOOST_WEIGHT = 1.5;

// セラピスト求人の取得ロジックを1か所に集約（二重実装しない）。
// 公開ページ専用のため anon クライアント（createPublicClient）で読む。
// RLS（is_active かつ salons.is_hidden=false）で絞られるが、多重防御として
// クエリ側でも .eq('is_active', true) と salons!inner の is_hidden=false を明示する。

// 雇用形態（salon_jobs.employment_type）はDBカラムを温存しつつ、フォーム・一覧カード・
// 詳細ページ表示・JobPosting 構造化データの全表示から撤去済み（表示ラベルの参照も無し）。

// 応募ステータスの定義（new/contacted/closed）。
// サーバーアクション（'use server'）は async 関数以外を export できないため、
// 定数はこの非serverモジュールに集約し、actions 側は import して使う。
export const APPLICATION_STATUSES = ['new', 'contacted', 'closed'] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

// ★ 第1064便（カッキーさん）: 応募者の希望の連絡方法。tel/sms は tel 列を使う。line/email は contact_value に ID・アドレス。
export const CONTACT_METHODS = ['tel', 'sms', 'line', 'email'] as const;
export type ContactMethod = (typeof CONTACT_METHODS)[number];
export const CONTACT_METHOD_LABEL: Record<ContactMethod, string> = {
  tel: '電話',
  sms: 'SMS（ショートメール）',
  line: 'LINE',
  email: 'メール',
};

// ── 特徴タグ マスタ ───────────────────────────────────
// DB（salon_jobs.features text[]）には slug のみ保存。表示は常にこのマスタ経由（表記ゆれ防止）。
export const JOB_FEATURES = [
  // 経験・年齢
  { slug: 'mikeiken',           label: '未経験歓迎' },
  { slug: 'keikensha',          label: '経験者優遇' },
  { slug: '20dai',              label: '20代活躍中' },
  { slug: '30dai',              label: '30代活躍中' },
  { slug: '40dai',              label: '40代歓迎' },
  { slug: '50dai',              label: '50代以上歓迎' },
  // 働き方
  { slug: 'jiyu-shukkin',       label: '自由出勤' },
  { slug: 'shu1',               label: '週1日〜OK' },
  { slug: 'w-work',             label: 'Wワーク歓迎' },
  { slug: 'tanjikan',           label: '短時間OK' },
  { slug: 'taiken',             label: '体験入店OK' },
  { slug: 'shuccho-senmon',     label: '出張専門' },
  // 待遇・お金
  { slug: 'hibarai',            label: '日払いOK' },
  { slug: 'high-back',          label: '高バック率' },
  { slug: 'hosho',              label: '保証制度あり' },
  // 環境・安心
  { slug: 'koshitsu-taiki',     label: '個室待機' },
  { slug: 'sogei',              label: '送迎あり' },
  { slug: 'jitaku-haken-nashi', label: '自宅派遣なし' },
] as const;

// 2026-08-06: 6 → 8 に拡大（運営判断）。
// ★ 第1370便（2026-10-10・カッキーさん）: 求人の特徴タグは上限なしに（JobFields・actions/jobs.ts から外した）。
//   いまこの値を使うのは、求人マッチングの「その他の希望条件」（WorkMatchForm・workMatch.ts）だけ。
export const MAX_JOB_FEATURES = 8;

// 求人バナー画像（salon_jobs.hero_image_urls text[] NOT NULL DEFAULT '{}'）の最大枚数。
// 1枚目が一覧・SNSシェア（OGP）・「注目の求人」バナーで使われるメイン画像。
export const MAX_JOB_HERO_IMAGES = 3;

// ── 募集要項（自由記述 text・任意入力・NULL/空可） ──
// 求人詳細の「募集要項」表と mypage/admin フォームで使う4項目の上限字数。
// サーバー validate ではエラーにせずクランプ（超過分を切り詰め）・空文字は null 正規化する。
// area（エリア）は salon_jobs.area、qualifications（応募資格）は salon_jobs.qualifications の新カラム。
// work_hours / benefits は既存カラムを流用（同じ「募集要項」ブロックに集約）。
export const MAX_JOB_AREA_LEN = 100;
export const MAX_JOB_WORK_HOURS_LEN = 100;
export const MAX_JOB_BENEFITS_LEN = 200;
export const MAX_JOB_QUALIFICATIONS_LEN = 200;

// ── お祝い金（celebration_money・任意入力・null許容） ──
// フクエスワーク経由の応募で採用が決まった方へサロンから進呈する金額（円）。上限100万円。
export const MAX_CELEBRATION_MONEY = 1_000_000;

// お祝い金の入力検証（クライアント・サーバー共用の純粋関数）。
//  - null/undefined/空文字 → null（＝非表示。0 には変換しない）
//  - 正の整数のみ許可。負数・小数・非数値・0・上限超過はエラー
// undefined を渡された場合も value:null を返すが、更新経路では「ペイロードから除外」して
// 既存値を温存するため（呼び出し側の undefined ガードが担う）、ここでの null 化が上書きに使われることはない。
export function validateCelebrationMoney(
  raw: string | number | null | undefined,
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  const s = String(raw).trim();
  if (s === '') return { ok: true, value: null };
  // 負号・小数点・全角/その他非数字はここで弾く（半角数字のみ）。
  if (!/^\d+$/.test(s)) return { ok: false, error: 'お祝い金は半角の正の整数で入力してください' };
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n <= 0) {
    return { ok: false, error: 'お祝い金は1円以上で入力してください（空欄にすると非表示になります）' };
  }
  if (n > MAX_CELEBRATION_MONEY) {
    return { ok: false, error: `お祝い金は${MAX_CELEBRATION_MONEY.toLocaleString()}円以下で入力してください` };
  }
  return { ok: true, value: n };
}

// DBから読んだ hero_image_urls を表示用に正規化（配列化・文字列化・空要素除去・重複除去・最大枚数で切り詰め）。
// features の sanitizeFeatures と同じ「防御的に配列を整える」方針。
export function sanitizeHeroUrls(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const v of raw) {
    const s = String(v ?? '').trim();
    if (s !== '' && !out.includes(s)) out.push(s);
    if (out.length >= MAX_JOB_HERO_IMAGES) break;
  }
  return out;
}

// 「お店の雰囲気」ギャラリー画像（salon_jobs.gallery_images jsonb DEFAULT '[]'）。
// 各要素は { url, caption }。正方形（800×800px推奨）・最大6枚・キャプションは任意（1行・30字まで）。
export const MAX_JOB_GALLERY_IMAGES = 6;
export const MAX_GALLERY_CAPTION_LEN = 30;

export type JobGalleryItem = { url: string; caption: string };

// DBから読んだ gallery_images を表示用に正規化（配列化・{url,caption}整形・url空/重複除去・
// caption を1行30字に丸め・最大6枚で切り詰め）。hero の sanitizeHeroUrls と同じ防御的方針。
export function sanitizeGallery(raw: unknown): JobGalleryItem[] {
  if (!Array.isArray(raw)) return [];
  const out: JobGalleryItem[] = [];
  const seen = new Set<string>();
  for (const it of raw) {
    if (!it || typeof it !== 'object') continue;
    const rec = it as Record<string, unknown>;
    const url = String(rec.url ?? '').trim();
    if (url === '' || seen.has(url)) continue;
    let caption = String(rec.caption ?? '').replace(/\s+/g, ' ').trim();
    if (caption.length > MAX_GALLERY_CAPTION_LEN) caption = caption.slice(0, MAX_GALLERY_CAPTION_LEN);
    seen.add(url);
    out.push({ url, caption });
    if (out.length >= MAX_JOB_GALLERY_IMAGES) break;
  }
  return out;
}

// ── 在籍セラピストの声（salon_jobs.therapist_voices jsonb DEFAULT '[]'） ──
// 各要素 { rating(1-5整数), ageGroup(固定選択肢), comment(MAX_VOICE_COMMENT_LEN 字まで) }。最大3件。
// 店側がインタビュー形式で入力する自薦コメント。求職者の参考情報として求人詳細に表示する。
// ※Googleの self-serving review 規約に抵触するため JSON-LD には一切載せない（表示のみ）。
export const MAX_THERAPIST_VOICES = 3;
/** 在籍セラピストの声のコメント上限（2026-09-09・カッキーさんの指示で 200 → 300）。
 *  ★ 画面の説明・カウンター・切り詰めは全部この定数を見ている。★ ここ1か所で変わる。 */
export const MAX_VOICE_COMMENT_LEN = 300;
// 年代の固定選択肢（select の唯一のソース。表記ゆれ・不正値の混入を防ぐホワイトリスト）。
export const AGE_GROUPS = ['10代', '20代前半', '20代後半', '30代前半', '30代後半', '40代以上'] as const;
export type AgeGroup = (typeof AGE_GROUPS)[number];

export type TherapistVoice = { rating: number; ageGroup: string; comment: string };

// ageGroup がホワイトリストに含まれるか（未選択の '' を弾く）。
export function isValidAgeGroup(v: unknown): v is AgeGroup {
  return typeof v === 'string' && (AGE_GROUPS as readonly string[]).includes(v);
}

// DBから読んだ therapist_voices を表示用に正規化（配列化・rating 1-5整数クランプ・ageGroup ホワイトリスト・
// comment は MAX_VOICE_COMMENT_LEN 字クランプ・最大3件）。sanitizeGallery と同じ防御的方針。
// ageGroup 不正 or comment 空 のエントリは除外（表示価値がないため）。サーバー validate と同一規則。
export function sanitizeVoices(raw: unknown): TherapistVoice[] {
  if (!Array.isArray(raw)) return [];
  const out: TherapistVoice[] = [];
  for (const it of raw) {
    if (!it || typeof it !== 'object') continue;
    const rec = it as Record<string, unknown>;
    if (!isValidAgeGroup(rec.ageGroup)) continue; // 年代未選択/不正は除外
    let rating = Math.round(Number(rec.rating));
    if (!Number.isFinite(rating)) rating = 5;
    rating = Math.min(5, Math.max(1, rating));
    let comment = String(rec.comment ?? '').trim();
    if (comment === '') continue; // 空コメントは除外
    if (comment.length > MAX_VOICE_COMMENT_LEN) comment = comment.slice(0, MAX_VOICE_COMMENT_LEN);
    out.push({ rating, ageGroup: rec.ageGroup, comment });
    if (out.length >= MAX_THERAPIST_VOICES) break;
  }
  return out;
}

// 保存前のクライアント検証：年代未選択の声があれば保存不可（メッセージを返す・null なら OK）。
// サーバー validate は不正 ageGroup を defensive に除外するが、UI では明示ブロックして気付けるようにする。
export function firstVoiceError(voices: TherapistVoice[]): string | null {
  for (let i = 0; i < voices.length; i++) {
    if (!isValidAgeGroup(voices[i].ageGroup)) {
      return `在籍セラピストの声 ${i + 1}件目：年代を選択してください`;
    }
  }
  return null;
}

// 「特徴から探す」／フォームのカテゴリ表示用グルーピング（slug は JOB_FEATURES と一致）。
export const JOB_FEATURE_GROUPS: { title: string; slugs: string[] }[] = [
  { title: '経験・年齢', slugs: ['mikeiken', 'keikensha', '20dai', '30dai', '40dai', '50dai'] },
  { title: '働き方',     slugs: ['jiyu-shukkin', 'shu1', 'w-work', 'tanjikan', 'taiken', 'shuccho-senmon'] },
  { title: '待遇・お金', slugs: ['hibarai', 'high-back', 'hosho'] },
  { title: '環境・安心', slugs: ['koshitsu-taiki', 'sogei', 'jitaku-haken-nashi'] },
];

// 特徴カテゴリーのキー（＝各グループの title）。feature_category_icons.category に入れる値であり、
// 表示側（FeatureBrowse／lib/featureIcons）と admin 側が参照する唯一の共有識別子。
// AreaBrowse が area の日本語DB値をそのままキーにするのと同方式（title と厳密一致・順序も保持）。
export const JOB_FEATURE_CATEGORY_KEYS = JOB_FEATURE_GROUPS.map((g) => g.title);

// ★ 第933便（2026-09-28・カッキーさんの指示）: 特徴タグの色をカテゴリー別に。
//   経験・年齢＝ピンク／働き方＝青／待遇・お金＝オレンジ／環境・安心＝紫。未知の slug は従来の緑。
export type FeatureTagColor = { text: string; border: string; bg: string };
const FEATURE_TAG_COLOR_BY_CATEGORY: Record<string, FeatureTagColor> = {
  '経験・年齢': { text: '#DB2777', border: '#FBCFE8', bg: '#FDF2F8' },
  '働き方':     { text: '#2563EB', border: '#BFDBFE', bg: '#EFF6FF' },
  '待遇・お金': { text: '#EA580C', border: '#FED7AA', bg: '#FFF7ED' },
  '環境・安心': { text: '#7C3AED', border: '#DDD6FE', bg: '#F5F3FF' },
};
const FEATURE_TAG_COLOR_DEFAULT: FeatureTagColor = { text: '#059669', border: '#A7F3D0', bg: '#ECFDF5' };
export function featureTagColor(slug: string): FeatureTagColor {
  const g = JOB_FEATURE_GROUPS.find((gr) => gr.slugs.includes(slug));
  return (g && FEATURE_TAG_COLOR_BY_CATEGORY[g.title]) || FEATURE_TAG_COLOR_DEFAULT;
}

// ★ 第940便（カッキーさん）: 各カテゴリーから1つずつ（経験・年齢→働き方→待遇・お金→環境・安心の順）。
//   ★ カテゴリーの中は、お店が選んだ順の先頭。★ 選んでいないカテゴリーは飛ばす（最大4個）。
export function pickOnePerFeatureCategory(features: string[]): string[] {
  const out: string[] = [];
  for (const g of JOB_FEATURE_GROUPS) {
    const hit = features.find((s) => g.slugs.includes(s));
    if (hit) out.push(hit);
  }
  return out;
}

const FEATURE_LABEL_BY_SLUG: Record<string, string> = Object.fromEntries(
  JOB_FEATURES.map((f) => [f.slug, f.label]),
);

// slug → 表示ラベル（未知slugはそのまま返す＝防御的）。
export function featureLabel(slug: string): string {
  return FEATURE_LABEL_BY_SLUG[slug] ?? slug;
}

// slug がマスタに存在するか（ホワイトリスト検証）。
export function isValidFeatureSlug(slug: string): boolean {
  return Object.prototype.hasOwnProperty.call(FEATURE_LABEL_BY_SLUG, slug);
}

// メール形式の簡易チェック（応募通知メール等で共用。クライアント／サーバー両方で使う）。
// サロン編集モーダルの booking_email と同一方式。空欄可の欄では呼び出し側で「空ならスキップ」を判定する。
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function isValidEmailFormat(value: string): boolean {
  return EMAIL_RE.test(value.trim());
}

// DBから読んだ features を表示用に正規化（配列化・ホワイトリスト・重複除去・マスタ順に整列）。
export function sanitizeFeatures(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const set = new Set(raw.map((s) => String(s)).filter((s) => isValidFeatureSlug(s)));
  // マスタ順に並べ替えて表記の一貫性を保つ。
  return JOB_FEATURES.map((f) => f.slug).filter((slug) => set.has(slug));
}

// ── 型 ───────────────────────────────────────────────
export type JobSalon = {
  id: number;
  name: string;
  area: string;
  area2: string;
};

export type JobListItem = {
  id: number;
  title: string;
  salaryText: string;
  publishedAt: string | null;
  features: string[];
  salon: JobSalon;
  // 求人バナー画像URL（16:9・最大3枚・任意）。一覧のバナーカードブロック（JobHeroBanners）は先頭[0]のみ使用。
  // 一覧カード（JobCard）は参照しない。バナーブロックを持つ全一覧 fetch（fetchActiveJobs・エリア/タグ/
  // エリア×タグ/出張）で SELECT する。バナーブロックを持たない取得系（保存一覧・詳細向けの軽量取得等）では空配列。
  heroImageUrls: string[];
  // 求人カード優先表示（バナー設置特典・求人版）。true で一覧の上側（半数より上）に来やすい。
  // 一覧の重み付き30分シャッフル（shuffleJobs の weightOf）でのみ使用。false は従来どおり一様。
  jobBoost: boolean;
};

// 新着バッジ（NEW）を表示する日数。掲載開始（published_at）からこの日数以内なら新着扱い。
// published_at は求人の新規作成時のみ now で設定され、編集・公開トグルでは更新されない
// （＝掲載開始日時。actions/jobs.ts 参照）ため、これを新着判定の基準日とする。
export const NEW_JOB_DAYS = 14;

// 求人が新着か（掲載開始 published_at から NEW_JOB_DAYS 日以内）を判定する共通関数。
// 判定はサーバー側（ISR生成時）で行い、キャッシュ（revalidate 間隔）による多少のズレは仕様として許容。
// published_at が無い／不正な値、または未来日時のときは false（バッジ非表示）。
export function isNewJob(job: { publishedAt: string | null }): boolean {
  if (!job.publishedAt) return false;
  const publishedMs = new Date(job.publishedAt).getTime();
  if (Number.isNaN(publishedMs)) return false;
  const ageMs = Date.now() - publishedMs;
  if (ageMs < 0) return false; // 未来日時は新着扱いしない
  return ageMs <= NEW_JOB_DAYS * 24 * 60 * 60 * 1000;
}

// ピックアップ（おすすめ求人スライダー）用の軽量カード型。
export type PickupJob = {
  id: number;
  title: string;
  salaryText: string;
  salon: { id: number; name: string };
  imageUrl: string | null;
};

export type JobDetail = {
  id: number;
  title: string;
  salaryText: string;
  publishedAt: string | null;
  // ── 募集要項の4項目 ──
  // area / qualifications は salon_jobs の新カラム。work_hours / benefits は既存カラム流用。
  area: string | null;
  workHours: string | null;
  benefits: string | null;
  qualifications: string | null;
  // access は「募集要項」表の項目からは撤去したが、エリア行のフォールバック出典として温存
  // （area 未入力時に access → salon.area の順で埋める）。
  access: string | null;
  description: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  features: string[];
  // 求人バナー画像URL（16:9・最大3枚・任意）。詳細ページのパンくず直下バナーで使用。
  // 0枚ならバナー非表示、1枚は静止表示、2枚以上はスライダー表示。
  heroImageUrls: string[];
  // 「お店の雰囲気」ギャラリー（正方形・最大6枚・任意）。各要素 { url, caption }。0枚ならセクション非表示。
  galleryImages: JobGalleryItem[];
  // 在籍セラピストの声（最大3件・任意）。各要素 { rating, ageGroup, comment }。0件ならセクション非表示。
  therapistVoices: TherapistVoice[];
  // 応募用の公開連絡先（任意）。salon_jobs の新カラム。設定済みの手段だけ応募セクションに動的表示する。
  // applyEmail は mailto:、applyLineUrl は外部リンク。notify_email（非公開の通知先）とは別物。
  applyEmail: string | null;
  applyLineUrl: string | null;
  // お祝い金（円・任意）。正の整数のときのみ求人詳細に表示（null・0・不正値は非表示）。salon_jobs の新カラム。
  celebrationMoney: number | null;
  salon: {
    id: number;
    name: string;
    area: string;
    area2: string;
    // 郵便番号（例「812-0011」）。JobPosting の jobLocation.address.postalCode 用。
    // 表示には使わない。未入力なら null。
    postalCode: string | null;
    address: string | null;
    // salons テーブルの電話番号カラムは `phone`（`tel` ではない）。応募導線の tel: リンクに使う。
    phone: string | null;
  };
};

// 埋め込みリレーション（salons!inner）は多対一だが、supabase-js の返り値が
// オブジェクト／配列いずれの場合もあるため正規化する。
function pickSalon<T>(raw: unknown): T | null {
  if (!raw) return null;
  return (Array.isArray(raw) ? raw[0] : raw) as T;
}

// 一覧 fetch 共通の SELECT 列。hero_image_urls を1列だけ相乗り（/jobs トップのバナー枠を別クエリ無しで賄う）。
// job_boost（バナー設置特典・求人版）も相乗りで取得する。
const JOB_LIST_SELECT_BASE =
  'id, title, salary_text, published_at, features, hero_image_urls, salons!inner(id, name, area, area2, is_hidden)';
const JOB_LIST_SELECT =
  'id, title, salary_text, published_at, features, hero_image_urls, job_boost, salons!inner(id, name, area, area2, is_hidden)';

// job_boost 列を含めて取得。マイグレーション未適用の環境では列が無くクエリが失敗するため、
// その場合は BASE 列（job_boost なし）で再取得してフォールバックする（求人一覧を落とさない）。
// build は「列文字列を受け取り、フィルタを適用したクエリ（thenable）」を返すクロージャ。
async function runJobListQuery(
  build: (cols: string) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<Record<string, unknown>[]> {
  let res = await build(JOB_LIST_SELECT);
  if (res.error) res = await build(JOB_LIST_SELECT_BASE);
  return (res.data as Record<string, unknown>[] | null) ?? [];
}

// ── 一覧用 ───────────────────────────────────────────
export async function fetchActiveJobs(): Promise<JobListItem[]> {
  const supabase = createPublicClient();
  const rows = await runJobListQuery((cols) =>
    supabase
      .from('salon_jobs')
      .select(cols)
      .eq('is_active', true)
      .eq('salons.is_hidden', false)
      .order('published_at', { ascending: false }),
  );

  return rows.map((row) => mapJobListItem(row)).filter((j): j is JobListItem => j !== null);
}

// ── 保存サロンの公開求人一覧（/jobs/saved 用） ──
// 指定サロンID群のうち、公開中(is_active)かつ表示中(is_hidden=false)の求人だけを返す。
// createPublicClient（anon・Cookieなし）なのでクライアントからも呼べる（本体 /saved の fetchSalons と同方式）。
// salon_id は salon_jobs の実カラム（getFeaturedJobs / upsert 参照）。0件時は空配列。
export async function fetchActiveJobsBySalonIds(salonIds: number[]): Promise<JobListItem[]> {
  const ids = [...new Set(salonIds.map((n) => Number(n)).filter((n) => Number.isFinite(n)))];
  if (ids.length === 0) return [];
  const supabase = createPublicClient();
  const rows = await runJobListQuery((cols) =>
    supabase
      .from('salon_jobs')
      .select(cols)
      .eq('is_active', true)
      .eq('salons.is_hidden', false)
      .in('salon_id', ids)
      .order('published_at', { ascending: false }),
  );

  return rows.map((row) => mapJobListItem(row)).filter((j): j is JobListItem => j !== null);
}

// 一覧行 → JobListItem（fetchActiveJobs / fetchActiveJobsByFeature で共用）。
function mapJobListItem(row: Record<string, unknown>): JobListItem | null {
  const salon = pickSalon<{ id: number; name: string; area: string | null; area2?: string | null }>(row.salons);
  if (!salon) return null;
  return {
    id: row.id as number,
    title: (row.title as string) ?? '',
    salaryText: (row.salary_text as string | null) ?? '',
    publishedAt: (row.published_at as string | null) ?? null,
    features: sanitizeFeatures(row.features),
    salon: {
      id: salon.id,
      name: salon.name ?? '',
      area: salon.area ?? '',
      area2: salon.area2 ?? '',
    },
    // SELECT に hero_image_urls を含む取得系（fetchActiveJobs）のみ値が入る。他は undefined→空配列。
    heroImageUrls: sanitizeHeroUrls(row.hero_image_urls),
    // job_boost 列。マイグレーション未適用でフォールバック取得した場合は undefined→false。
    jobBoost: (row.job_boost as boolean) ?? false,
  };
}

// ── おすすめ求人（/jobs トップのスライダー）: featured_jobs 専用テーブル方式 ──
// 本体のピックアップサロン（featured_salons）と同方式。運営が /admin で登録した featured_jobs を
// area IS NULL（トップ共通）・display_order 昇順・最大5件で取得し、salon_jobs（is_active かつ
// サロン is_hidden=false の多重チェックを維持）と結合する。カード画像は featured_jobs.image_url が
// あればそれを、無ければ従来どおりサロンのメイン画像（salon_images 最小 display_order）を使う。
// 並び順は display_order のまま表示（本体スライダーのマウント後ランダムシャッフルは踏襲しない）。
// 0件時は空配列（呼び出し側でセクションごと非表示）。
// area 引数: null（既定）＝トップ共通（area IS NULL）／AREA_ORDER キー（例 '博多・天神・中洲'）＝そのエリア専用
//（area = <値> の行）。エリア別求人ページ（/jobs/area/[slug]）から DB値を渡して呼ぶ。
export async function getFeaturedJobs(area: string | null = null): Promise<PickupJob[]> {
  const supabase = createPublicClient();

  // 1) featured_jobs を並び順で取得。area=null はトップ共通（area IS NULL）、値ありはそのエリア専用（.eq）。
  const featuredQuery = supabase
    .from('featured_jobs')
    .select('job_id, display_order, image_url')
    .order('display_order', { ascending: true })
    .limit(5);
  const { data: featuredData } = await (area === null
    ? featuredQuery.is('area', null)
    : featuredQuery.eq('area', area));

  const featuredRows = featuredData ?? [];
  if (featuredRows.length === 0) return [];

  const jobIds = [...new Set(featuredRows.map((r) => Number(r.job_id)))];

  // 2) 対象求人を公開中(is_active)＋サロン表示中(is_hidden=false)に限って取得（多重防御）。
  const { data: jobData } = await supabase
    .from('salon_jobs')
    .select('id, title, salary_text, salon_id, salons!inner(id, name, is_hidden)')
    .in('id', jobIds)
    .eq('is_active', true)
    .eq('salons.is_hidden', false);

  const jobById = new Map<number, { title: string; salaryText: string; salonId: number; salonName: string }>();
  (jobData ?? []).forEach((row) => {
    const salon = pickSalon<{ id: number; name: string | null }>(row.salons);
    if (!salon) return;
    jobById.set(Number(row.id), {
      title: (row.title as string | null) ?? '',
      salaryText: (row.salary_text as string | null) ?? '',
      salonId: salon.id,
      salonName: salon.name ?? '',
    });
  });

  // 3) 差し替え画像が無い求人向けに、サロンのメイン画像を一括取得。
  const salonIds = [...new Set([...jobById.values()].map((j) => j.salonId))];
  const imageBySalon = new Map<number, string>();
  if (salonIds.length > 0) {
    const { data: imgRows } = await supabase
      .from('salon_images')
      .select('salon_id, image_url, display_order')
      .in('salon_id', salonIds)
      .order('display_order', { ascending: true });
    (imgRows ?? []).forEach((img) => {
      const sid = Number(img.salon_id);
      if (!imageBySalon.has(sid) && img.image_url) imageBySalon.set(sid, img.image_url as string);
    });
  }

  // 4) featured_jobs の display_order 順を維持しつつ、ineligible（非公開/非表示化）な求人は除外。
  return featuredRows
    .map((fr): PickupJob | null => {
      const job = jobById.get(Number(fr.job_id));
      if (!job) return null;
      return {
        id: Number(fr.job_id),
        title: job.title,
        salaryText: job.salaryText,
        salon: { id: job.salonId, name: job.salonName },
        // featured_jobs.image_url を最優先、無ければサロンのメイン画像。
        imageUrl: (fr.image_url as string | null) ?? imageBySalon.get(job.salonId) ?? null,
      };
    })
    .filter((j): j is PickupJob => j !== null);
}

// ── 特徴タグ絞り込み一覧用（/jobs/tag/[slug]） ──
export async function fetchActiveJobsByFeature(slug: string): Promise<JobListItem[]> {
  if (!isValidFeatureSlug(slug)) return [];
  const supabase = createPublicClient();
  const rows = await runJobListQuery((cols) =>
    supabase
      .from('salon_jobs')
      .select(cols)
      .eq('is_active', true)
      .eq('salons.is_hidden', false)
      .contains('features', [slug])
      .order('published_at', { ascending: false }),
  );

  return rows.map((row) => mapJobListItem(row)).filter((j): j is JobListItem => j !== null);
}

// ── エリア絞り込み一覧用（/jobs/area/[slug]） ──
// fetchActiveJobsByFeature のエリア版。features の GIN 検索を salons.area の完全一致に差し替えただけで、
// salons!inner の select 内容・is_active/is_hidden の多重防御・mapJobListItem 整形は既存と完全同一。
// area は areas.ts の DB値（AREA_ORDER のキー。例 '博多・天神・中洲'）。出張は area 一致では拾えないため対象外。
export async function fetchActiveJobsByArea(area: string): Promise<JobListItem[]> {
  const supabase = createPublicClient();
  const rows = await runJobListQuery((cols) =>
    supabase
      .from('salon_jobs')
      .select(cols)
      .eq('is_active', true)
      .eq('salons.is_hidden', false)
      // 第1エリア（area）または第2エリア（area2）の一致で拾う。値をダブルクォートで囲み
      // PostgREST の or 構文の予約文字と衝突しないようにする。!inner なので不一致の求人は親ごと落ちる。
      .or(salonAreaOr(area), { referencedTable: 'salons' })
      .order('published_at', { ascending: false }),
  );

  return rows.map((row) => mapJobListItem(row)).filter((j): j is JobListItem => j !== null);
}

// ── 出張専門一覧用（/jobs/dispatch） ──
// fetchActiveJobsByArea の「出張専門サロン」版。select 内容・is_active/is_hidden の多重防御・並び順・
// mapJobListItem 整形は既存と完全同一で、絞り込みだけ salons.area の完全一致から
// salons.dispatch_type='only'（出張専門）へ差し替える。'available'（店舗＋出張）は含めない。
// ※ area 引数を取らない専用関数。既存のエリア用 fetch（fetchActiveJobsByArea 等）は一切変更しない。
export async function fetchActiveDispatchJobs(): Promise<JobListItem[]> {
  const supabase = createPublicClient();
  const rows = await runJobListQuery((cols) =>
    supabase
      .from('salon_jobs')
      .select(cols)
      .eq('is_active', true)
      .eq('salons.is_hidden', false)
      .eq('salons.dispatch_type', 'only')
      .order('published_at', { ascending: false }),
  );

  return rows.map((row) => mapJobListItem(row)).filter((j): j is JobListItem => j !== null);
}

// ── エリア×特徴タグ掛け合わせ一覧用（/jobs/area/[slug]/tag/[tag]） ──
// fetchActiveJobsByArea に features の GIN 検索を併用しただけ。select/多重防御/mapJobListItem/
// createPublicClient は既存と完全同一。slug がマスタ外なら空配列（呼び出し側で notFound）。
export async function fetchActiveJobsByAreaAndFeature(area: string, slug: string): Promise<JobListItem[]> {
  if (!isValidFeatureSlug(slug)) return [];
  const supabase = createPublicClient();
  const rows = await runJobListQuery((cols) =>
    supabase
      .from('salon_jobs')
      .select(cols)
      .eq('is_active', true)
      .eq('salons.is_hidden', false)
      // 第1エリア（area）または第2エリア（area2）の一致で拾う。値をダブルクォートで囲み
      // PostgREST の or 構文の予約文字と衝突しないようにする。!inner なので不一致の求人は親ごと落ちる。
      .or(salonAreaOr(area), { referencedTable: 'salons' })
      .contains('features', [slug])
      .order('published_at', { ascending: false }),
  );

  return rows.map((row) => mapJobListItem(row)).filter((j): j is JobListItem => j !== null);
}

// ── 新着情報（work_news）公開取得（求人詳細ページの「新着情報」タブ用） ──
// 1ページ20件・published_at desc・is_published=true のみ。page（1始まり）で .range()、count:'exact' で総件数。
// 求人詳細の既存fetch（fetchJobById）には手を入れず、この関数を独立して呼ぶ（後方互換）。
export const WORK_NEWS_PAGE_SIZE = 20;
// 新着（NEW）バッジ判定：published_at がこの時間以内なら新着（本体お知らせの48時間基準を踏襲）。
export const WORK_NEWS_NEW_HOURS = 48;
// 新着情報のローリング保存上限（サロンごと）。新規投稿成功後、created_at の古い順に超過分を自動削除する
// （enforceWorkNewsLimit）。公開・非公開を問わず作成日基準。
// ★ 2026-09-11（カッキーさんの指示）: 20 → 10 に変更。★ 11件目を投稿すると古いものから消える。
//   ★ 画面の文言（JobNewsManager）はこの数を読んでいるので、直すのはここ1か所だけでよい。
//   ★ 公開側の1ページ表示件数（WORK_NEWS_PAGE_SIZE=20）とは別物。★ 一緒に変えないこと。
export const WORK_NEWS_MAX = 10;

export type WorkNewsItem = {
  id: string;
  title: string;
  content: string | null;
  imageUrl: string | null;
  publishedAt: string;
};

// salonId のサロンの公開 work_news を page ページ分取得。rows と total（総公開件数）を返す。
export async function fetchPublishedWorkNews(
  salonId: number,
  page: number,
): Promise<{ rows: WorkNewsItem[]; total: number }> {
  const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
  const from = (safePage - 1) * WORK_NEWS_PAGE_SIZE;
  const to = from + WORK_NEWS_PAGE_SIZE - 1;

  const supabase = createPublicClient();
  const { data, count } = await supabase
    .from('work_news')
    .select('id, title, content, image_url, published_at', { count: 'exact' })
    .eq('salon_id', salonId)
    .eq('is_published', true)
    .order('published_at', { ascending: false })
    .range(from, to);

  const rows: WorkNewsItem[] = (data ?? []).map((r) => ({
    id: String(r.id),
    title: (r.title as string | null) ?? '',
    content: (r.content as string | null) ?? null,
    imageUrl: (r.image_url as string | null) ?? null,
    publishedAt: (r.published_at as string | null) ?? '',
  }));
  return { rows, total: count ?? 0 };
}

// ── sitemap 用：求人が1件以上ある「エリア」「エリア×タグ」を1回のクエリで集計 ──
// 90ペアへ個別クエリを投げず、全アクティブ求人を area+features で1回取得しメモリ集計する。
// 対象は通常5エリアのみ（全域センチネル ALL_AREA・出張 DISPATCH_AREA は除外）。返り値は表示順を維持。
// areas: 求人ありの通常エリア（DB値）／pairs: 求人あり (area, tag slug) ペア。
export async function fetchAreaTagPairsWithActiveJobs(): Promise<{
  areas: string[];
  pairs: { area: string; slug: string }[];
}> {
  const supabase = createPublicClient();
  const { data } = await supabase
    .from('salon_jobs')
    .select('features, salons!inner(area, area2, is_hidden)')
    .eq('is_active', true)
    .eq('salons.is_hidden', false);

  const normalAreas = new Set<string>(AREA_ORDER.filter((a) => a !== ALL_AREA && a !== DISPATCH_AREA));
  const areaSet = new Set<string>();
  const pairSet = new Set<string>(); // `${area} ${slug}` で一意化

  (data ?? []).forEach((row) => {
    const rec = row as Record<string, unknown>;
    const salon = pickSalon<{ area: string | null; area2?: string | null }>(rec.salons);
    // ★ 第1373便: まとめる前のエリアの値は今の値として数える
    const salonAreas = [...new Set([normalizeAreaKey(salon?.area ?? ''), normalizeAreaKey(salon?.area2 ?? '')])].filter((a) => normalAreas.has(a));
    if (salonAreas.length === 0) return;
    const feats = sanitizeFeatures(rec.features);
    for (const area of salonAreas) {
      areaSet.add(area);
      feats.forEach((slug) => pairSet.add(`${area} ${slug}`));
    }
  });

  // 表示順（AREA_ORDER）を維持して返す。
  const areas = AREA_ORDER.filter((a) => areaSet.has(a));
  const pairs = [...pairSet].map((k) => {
    const [area, slug] = k.split(' ');
    return { area, slug };
  });
  return { areas, pairs };
}

// ── 詳細用 ───────────────────────────────────────────
export async function fetchJobById(id: number): Promise<JobDetail | null> {
  const supabase = createPublicClient();
  const { data, error } = await supabase
    .from('salon_jobs')
    .select(
      'id, title, salary_text, published_at, area, work_hours, benefits, qualifications, access, description, salary_min, salary_max, features, hero_image_urls, gallery_images, therapist_voices, apply_email, apply_line_url, celebration_money, salons!inner(id, name, area, area2, postal_code, address, phone, is_hidden)'
    )
    .eq('id', id)
    .eq('is_active', true)
    .eq('salons.is_hidden', false)
    .maybeSingle();

  if (error || !data) return null;

  const salon = pickSalon<{
    id: number;
    name: string;
    area: string | null;
    area2?: string | null;
    postal_code: string | null;
    address: string | null;
    phone: string | null;
  }>(data.salons);
  if (!salon) return null;

  return {
    id: data.id as number,
    title: (data.title as string) ?? '',
    salaryText: (data.salary_text as string | null) ?? '',
    publishedAt: (data.published_at as string | null) ?? null,
    area: (data.area as string | null) ?? null,
    workHours: (data.work_hours as string | null) ?? null,
    benefits: (data.benefits as string | null) ?? null,
    qualifications: (data.qualifications as string | null) ?? null,
    access: (data.access as string | null) ?? null,
    description: (data.description as string | null) ?? null,
    salaryMin: (data.salary_min as number | null) ?? null,
    salaryMax: (data.salary_max as number | null) ?? null,
    features: sanitizeFeatures(data.features),
    heroImageUrls: sanitizeHeroUrls(data.hero_image_urls),
    galleryImages: sanitizeGallery(data.gallery_images),
    therapistVoices: sanitizeVoices(data.therapist_voices),
    applyEmail: (data.apply_email as string | null) ?? null,
    applyLineUrl: (data.apply_line_url as string | null) ?? null,
    celebrationMoney: data.celebration_money == null ? null : Number(data.celebration_money),
    salon: {
      id: salon.id,
      name: salon.name ?? '',
      area: salon.area ?? '',
      area2: salon.area2 ?? '',
      // 郵便番号は JobPosting 構造化データ専用。未入力（''）は null に寄せて呼び出し側の判定を単純化する。
      postalCode: salon.postal_code?.trim() || null,
      address: salon.address ?? null,
      phone: salon.phone ?? null,
    },
  };
}

// ── サロン詳細ページの内部リンク用（軽量：id, title のみ） ──
export async function fetchActiveJobsBySalon(
  salonId: number
): Promise<{ id: number; title: string }[]> {
  const supabase = createPublicClient();
  const { data } = await supabase
    .from('salon_jobs')
    .select('id, title, salons!inner(is_hidden)')
    .eq('salon_id', salonId)
    .eq('is_active', true)
    .eq('salons.is_hidden', false)
    .order('published_at', { ascending: false });

  return (data ?? []).map((row) => ({
    id: row.id as number,
    title: (row.title as string) ?? '',
  }));
}

// ── sitemap 用（id, updated_at のみ） ──
export async function fetchActiveJobsForSitemap(): Promise<
  { id: number; updatedAt: string | null }[]
> {
  const supabase = createPublicClient();
  const { data } = await supabase
    .from('salon_jobs')
    .select('id, updated_at, salons!inner(is_hidden)')
    .eq('is_active', true)
    .eq('salons.is_hidden', false)
    .order('published_at', { ascending: false });

  return (data ?? []).map((row) => ({
    id: row.id as number,
    updatedAt: (row.updated_at as string | null) ?? null,
  }));
}

// ── sitemap 用：掲載中求人が1件以上ある特徴タグの slug 集合 ──
// 0件（＝noindex）のタグページは sitemap に入れないため、実在するタグだけ返す。
export async function fetchFeatureSlugsWithActiveJobs(): Promise<string[]> {
  const supabase = createPublicClient();
  const { data } = await supabase
    .from('salon_jobs')
    .select('features, salons!inner(is_hidden)')
    .eq('is_active', true)
    .eq('salons.is_hidden', false);

  const present = new Set<string>();
  (data ?? []).forEach((row) => {
    sanitizeFeatures((row as Record<string, unknown>).features).forEach((slug) => present.add(slug));
  });
  // マスタ順で返す。
  return JOB_FEATURES.map((f) => f.slug).filter((slug) => present.has(slug));
}


// ★ 第2115便（2026-12-12・カッキーさん）: 応募の任意項目 身長・スリーサイズ・体重（数字だけ・cm/kg）。
export type BodyStatKey = 'height' | 'bust' | 'waist' | 'hip' | 'weight';
export type BodyStats = Record<BodyStatKey, number | null>;
export const BODY_STAT_KEYS: readonly BodyStatKey[] = ['height', 'bust', 'waist', 'hip', 'weight'];
export const BODY_STAT_RANGE: Record<BodyStatKey, { min: number; max: number; label: string }> = {
  height: { min: 120, max: 200, label: '身長' },
  bust: { min: 40, max: 150, label: 'バスト' },
  waist: { min: 40, max: 150, label: 'ウエスト' },
  hip: { min: 40, max: 150, label: 'ヒップ' },
  weight: { min: 30, max: 150, label: '体重' },
};
// 「身長 158cm／B85 W58 H86／体重 45kg」（入っている項目だけ。何も無ければ ''）
export function formatBodyStats(b: Partial<BodyStats>): string {
  const parts: string[] = [];
  if (b.height != null) parts.push(`身長 ${b.height}cm`);
  const three = [b.bust != null ? `B${b.bust}` : '', b.waist != null ? `W${b.waist}` : '', b.hip != null ? `H${b.hip}` : ''].filter(Boolean).join(' ');
  if (three) parts.push(three);
  if (b.weight != null) parts.push(`体重 ${b.weight}kg`);
  return parts.join('／');
}
