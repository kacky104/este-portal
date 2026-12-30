import Link from 'next/link';
import { CardLink } from '@/components/CardLink';
import Image from 'next/image';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { areaLabel } from '@/app/lib/areaLabel';
import { fetchJobById, fetchPublishedWorkNews, featureLabel, featureTagColor, WORK_NEWS_PAGE_SIZE, type JobDetail } from '@/app/lib/jobs';
import { ApplyForm } from './ApplyForm';
import { JobHeroSlider } from './JobHeroSlider';
import { JobGallery } from './JobGallery';
import { JobVoices } from './JobVoices';
import { JobApplyBar } from './JobApplyBar';
import { JobDescriptionCollapse } from './JobDescriptionCollapse';
import { JobDetailTabs } from './JobDetailTabs';
import { JobNewsList } from './JobNewsList';
import { JobRelatedLinks } from './JobRelatedLinks';
import { SaveButton } from '@/app/components/SaveButton';
import { TelNoticeLink } from '@/app/components/TelNoticeLink';
import QRCode from 'qrcode';

const SITE_URL = 'https://fukues.com';

// ISR：10分ごとに再生成。Next 16 では revalidate を効かせるため generateStaticParams（空配列）が必須。
export const revalidate = 600;

// 事前生成はせず、初回アクセス時にその場生成→以降キャッシュ（ランタイムISR）。dynamicParams は既定 true。
export async function generateStaticParams() {
  return [];
}

// id が数値でなければ null（呼び出し側で notFound）。
function parseId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}


// 相対表現やHTMLを除いたプレーンテキストを N 字前後に切り詰める（metadata description 用）。
function truncatePlain(text: string | null, max: number): string {
  if (!text) return '';
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const jobId = parseId(id);
  if (jobId === null) return {};
  const job = await fetchJobById(jobId);
  if (!job) return {};

  // title は layout の template「%s｜フクエスワーク」に合成される。
  const title = `${job.title}｜${job.salon.name}のセラピスト求人`;
  const description =
    truncatePlain(job.description, 90) ||
    `${job.salon.name}（${areaLabel(job.salon.area)}）のセラピスト求人。${job.salaryText}`;
  // SNSシェア画像：バナー1枚目（hero_image_urls[0]・16:9）があればそれを使い、無ければ
  // フクエスワーク共通OGP（/ogp-fukuwork.png）にフォールバック。
  // ※Next の metadata は浅いマージのため、ここで openGraph/twitter を指定すると layout の
  //   同キーを丸ごと上書きする。画像・card 等の必要項目はこのページ側で明示する。
  const shareImage = job.heroImageUrls[0] || `${SITE_URL}/ogp-fukuwork.png`;
  return {
    title,
    description,
    alternates: { canonical: `/jobs/${job.id}` },
    openGraph: {
      title,
      description,
      url: `${SITE_URL}/jobs/${job.id}`,
      siteName: 'フクエスワーク',
      type: 'article',
      images: [{ url: shareImage }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [shareImage],
    },
  };
}

// ★ 第1055便: エリア値（salons.area）→ JobPosting の addressLocality（市区町村）。
//   「中洲・天神・薬院」は博多区と中央区にまたがるので市までにする。対応表に無い値（福岡県その他・出張など）は省略。
const AREA_TO_LOCALITY: Record<string, string> = {
  // ★ 第1373便: エリアを「博多・天神・中洲」1つにまとめた。博多区と中央区にまたがるので、住所に区が書いてあればそれを、無ければ市までにする（下の localityFromArea）。
  '博多・天神・中洲': '福岡市',
  // まとめる前の値（DB に残っているあいだは今までと同じ）
  '博多・住吉': '福岡市博多区',
  '中洲・天神・薬院': '福岡市',
  '北九州・小倉': '北九州市',
  '久留米': '久留米市',
};
function localityFromArea(area: string | null | undefined, address?: string | null): string | undefined {
  if (area === '博多・天神・中洲') {
    const m = (address ?? '').match(/福岡市(博多区|中央区|南区|東区|西区|早良区|城南区)/);
    if (m) return m[0];
  }
  return area ? AREA_TO_LOCALITY[area] : undefined;
}

// 日本の郵便番号「NNN-NNNN」形式かどうか。JSON-LD へ出す前の最終ゲート。
function isValidPostalCode(v: string | null): boolean {
  return !!v && /^\d{3}-\d{4}$/.test(v);
}

// JobPosting 構造化データ（このページの本丸）。データ取得・出力内容はブランド分離では変更しない。
// postalCode は salons.postal_code（構造化データ専用カラム）を出力。未設定の店では省略される。
//
// ★ 第1531便（サーチコンソール「求人情報」の警告3件・2026-10-17）:
//   ・employmentType … 全件 CONTRACTOR（業務委託）固定。salon_jobs.employment_type は表示から撤去済みで値も使わない。
//   ・validThrough  … 以前は「常時掲載方針のため出さない」だったが、Google が強く推奨するので
//                     【描画した日（JST）＋VALID_THROUGH_DAYS 日】を出す。このページは ISR 10 分で再生成されるので、
//                     期限は常に先に転がり続け、切れたまま残ることはない（公開を止めれば 404 になる）。
const VALID_THROUGH_DAYS = 60;
function validThroughFromToday(): string {
  // JST の今日 0:00 ＋ 60 日 → 'YYYY-MM-DD'（Date 型。時刻は付けない）
  const nowJst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const d = new Date(Date.UTC(nowJst.getUTCFullYear(), nowJst.getUTCMonth(), nowJst.getUTCDate() + VALID_THROUGH_DAYS));
  return d.toISOString().slice(0, 10);
}

function buildJobPostingJsonLd(job: JobDetail): Record<string, unknown> {
  const ld: Record<string, unknown> = {
    '@context': 'https://schema.org/',
    '@type': 'JobPosting',
    title: job.title,
    // description は改行を <br> に変換（schema.org は description に HTML を許容）。
    description: (job.description ?? '').replace(/\n/g, '<br>'),
    // ★ 第1055便: identifier（Google 推奨）。店ID＋求人ID で一意。
    identifier: {
      '@type': 'PropertyValue',
      name: job.salon.name,
      value: `fukues-work-${job.salon.id}-${job.id}`,
    },
    hiringOrganization: {
      '@type': 'Organization',
      name: job.salon.name,
      sameAs: `${SITE_URL}/salon/${job.salon.id}`,
    },
    jobLocation: {
      '@type': 'Place',
      address: {
        '@type': 'PostalAddress',
        addressRegion: '福岡県',
        // ★ 第1055便: addressLocality は市区町村。以前はエリア名（博多・住吉 など）を入れていたが、
        //   schema.org の locality は市区町村なので、エリア値→市区の対応表で変換する（対応表に無ければ省略）。
        addressLocality: localityFromArea(job.salon.area, job.salon.address),
        streetAddress: job.salon.address || undefined,
        // postalCode は salons.postal_code が「NNN-NNNN」形式のときだけ出力する。
        // 未入力・書式不正の店は項目ごと省略（誤った郵便番号を出す方が有害なため）。
        postalCode: isValidPostalCode(job.salon.postalCode) ? job.salon.postalCode! : undefined,
        addressCountry: 'JP',
      },
    },
    // サイト内でWEB応募が完結するため true（フェーズ3で応募フォーム実装済み）。
    directApply: true,
    // ★ 第1531便: 雇用形態（Google 推奨）。メンズエステのセラピストは業務委託＝CONTRACTOR。
    employmentType: 'CONTRACTOR',
    // ★ 第1531便: 掲載期限（Google 推奨）。描画日＋60日の転がし。
    validThrough: validThroughFromToday(),
  };

  // datePosted：published_at の日付部分（ISO 8601）。
  if (job.publishedAt) {
    ld.datePosted = job.publishedAt.slice(0, 10);
  }

  // baseSalary：salary_min / salary_max のどちらかが入っていれば出力（★ 第1055便: 以前は両方必須だった）。
  // 単位は日給想定で DAY 固定（フェーズ2で単位カラム追加を検討）。
  if (job.salaryMin !== null || job.salaryMax !== null) {
    ld.baseSalary = {
      '@type': 'MonetaryAmount',
      currency: 'JPY',
      value: {
        '@type': 'QuantitativeValue',
        ...(job.salaryMin !== null ? { minValue: job.salaryMin } : {}),
        ...(job.salaryMax !== null ? { maxValue: job.salaryMax } : {}),
        unitText: 'DAY',
      },
    };
  }

  // ★ 第1055便: image（バナー1枚目があるときだけ）。OGP と同じ画像。
  if (job.heroImageUrls[0]) {
    ld.image = job.heroImageUrls[0];
  }

  return ld;
}

// BreadcrumbList 構造化データ（JobPosting とは別に出力）。
// 階層: フクエスワーク(/jobs) › {サロン名}の求人(現在ページ)。
function buildBreadcrumbJsonLd(job: JobDetail): Record<string, unknown> {
  return {
    '@context': 'https://schema.org/',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'フクエスワーク', item: `${SITE_URL}/jobs` },
      { '@type': 'ListItem', position: 2, name: `${job.salon.name}の求人`, item: `${SITE_URL}/jobs/${job.id}` },
    ],
  };
}

export default async function JobDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const jobId = parseId(id);
  if (jobId === null) notFound();

  const job = await fetchJobById(jobId);
  if (!job) notFound();

  // 新着情報（work_news）タブ：このサロンの公開分の「最新20件のみ」を固定取得（page=1 固定）。
  // ページネーションはこのページに持ち込まず（searchParams を使わず ISR/● を維持）、21件以上は
  // 専用ルート /jobs/[id]/news/[page] へ誘導する。total から2ページ目以降の有無を判定。
  const { rows: workNews, total: workNewsTotal } = await fetchPublishedWorkNews(job.salon.id, 1);
  const hasMoreNews = workNewsTotal > WORK_NEWS_PAGE_SIZE;

  // 募集要項「エリア」行の表示値：求人の area（新カラム）を最優先、未入力なら求人の access
  //（例「博多駅より徒歩3分」＝area フィールドと同じエリア/アクセス性質のため流用）、
  // それも空ならサロンの地域情報 areaLabel(salon.area) でフォールバック。全て空なら行ごと非表示。
  const areaValue = job.area || job.access || areaLabel(job.salon.area);

  // ★ 第2012便（2026-11-13・オイルクエスト様のご要望・全店）: LINE で応募の QR（PC だけ出す）。
  //   ★ QR もボタンも /jobs/<id>/line を通す（押された・読み取られた数を数えてから、お店の LINE へ飛ぶ）。
  //   ★ ISR の生成時に SVG を作る（お客様の端末で JS を動かさない）。作れなければ QR を出さないだけ。
  let lineQrSvg: string | null = null;
  if (job.applyLineUrl) {
    try {
      lineQrSvg = await QRCode.toString(`${SITE_URL}/jobs/${job.id}/line?v=qr`, { type: 'svg', margin: 1, width: 132, errorCorrectionLevel: 'M' });
    } catch {
      lineQrSvg = null;
    }
  }

  const jsonLd = buildJobPostingJsonLd(job);
  const breadcrumbJsonLd = buildBreadcrumbJsonLd(job);
  // </script> によるスクリプト早期終了を防ぐため < をエスケープしてから埋め込む。
  const jsonLdString = JSON.stringify(jsonLd).replace(/</g, '\\u003c');
  const breadcrumbJsonLdString = JSON.stringify(breadcrumbJsonLd).replace(/</g, '\\u003c');

  return (
    <>
      {/* JobPosting 構造化データ */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdString }} />
      {/* BreadcrumbList 構造化データ（フクエスワーク › サロン名 › 求人タイトル） */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: breadcrumbJsonLdString }} />

      {/* pb-24 md:pb-8: モバイルは下部固定バー（JobApplyBar）にコンテンツ／戻る導線が隠れないよう
          余白を確保。md 以上はバー非表示のため通常の pb-8 に戻す。 */}
      <main className="max-w-3xl mx-auto px-4 pt-8 pb-24 md:pb-8">
        {/* パンくず：フクエスワーク › {サロン名}の求人（末尾は現ページ＝リンクなし）
            1行維持（nowrap）。末尾の「{サロン名}の求人」は flex-1 min-w-0 truncate で
            残り幅を使いつつ省略＝長いサロン名でもモバイルで折り返さない。 */}
        <nav aria-label="パンくずリスト" className="flex items-center gap-1.5 mb-3" style={{ fontSize: '13px' }}>
          <CardLink href="/jobs" className="hover:opacity-80 transition-opacity flex-shrink-0 whitespace-nowrap" style={{ color: '#059669' }}>
            フクエスワーク
          </CardLink>
          <span aria-hidden className="flex-shrink-0" style={{ color: '#999' }}>›</span>
          <span aria-current="page" className="flex-1 min-w-0 truncate font-semibold" style={{ color: '#4D7C0F' }}>
            {job.salon.name}の求人
          </span>
        </nav>

        {/* ヒーローバナー（hero_image_urls・パンくず直下）。16:9・角丸・文字は重ねない。
            0枚: このブロックごと非表示（空枠を作らない）／1枚: 静止表示／2枚以上: スライダー。 */}
        {job.heroImageUrls.length === 1 && (
          <div className="hero-shine-loop rounded-2xl overflow-hidden shadow-md border border-emerald-100 mb-4">
            <Image
              src={job.heroImageUrls[0]}
              alt={job.title}
              width={1280}
              height={720}
              sizes="(max-width: 768px) 100vw, 768px"
              className="w-full h-auto aspect-video object-cover"
            />
          </div>
        )}
        {job.heroImageUrls.length >= 2 && (
          <JobHeroSlider images={job.heroImageUrls} title={job.title} />
        )}

        {/* ヘッダーカード：タイトル・店名 */}
        <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm">
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 leading-snug break-words">{job.title}</h1>

          {/* 店名（プレーンテキスト＝非リンク化）＋エリア。以前はサロン詳細への <Link> だったが、
              ヘッダーカードでは店名を導線にしない方針に変更（他ページの店名リンクは非対象）。
              色・太さ・break-words は維持し、hover 装飾（opacity/transition）のみ除去。 */}
          <div className="mt-3 flex items-center gap-2 flex-wrap text-sm">
            <span className="font-bold break-words" style={{ color: '#059669' }}>
              {job.salon.name}
            </span>
            {job.salon.area && (
              <span className="inline-flex items-center gap-0.5 text-slate-400 text-xs">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0118 0z" /><circle cx="12" cy="10" r="3" />
                </svg>
                {areaLabel(job.salon.area)}{job.salon.area2 && job.salon.area2 !== job.salon.area ? `／${areaLabel(job.salon.area2)}` : ''}
              </span>
            )}
          </div>
        </div>

        {/* 「求人詳細（募集要項）」「新着情報」の2タブ。募集要項ブロックの位置に設置。
            details＝従来の募集要項カードそのまま／news＝この店の公開 work_news（新しい順・20件ページング）。
            両スロットとも server で描画済み（データは初期レンダで両方取得）、切替は JobDetailTabs（client）のみ。 */}
        <JobDetailTabs
          newsCount={workNewsTotal}
          details={
            <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm">
              <div className="flex items-center gap-2.5 mb-3">
                <h2 className="font-bold text-slate-900">募集要項</h2>
              </div>
              <dl className="divide-y divide-slate-100">
                <JobField label="給与" value={job.salaryText} highlight />
                <JobField label="エリア" value={areaValue} />
                <JobField label="勤務時間" value={job.workHours} />
                <JobField label="待遇" value={job.benefits} />
                <JobField label="応募資格" value={job.qualifications} />
              </dl>
            </div>
          }
          news={
            <>
              <JobNewsList rows={workNews} />
              {/* 21件以上（最新20件で収まらない）なら過去ページの専用ルートへ誘導。 */}
              {hasMoreNews && (
                <div className="mt-5 text-center">
                  <CardLink
                    href={`/jobs/${job.id}/news/2`}
                    className="inline-flex items-center gap-1.5 text-sm font-bold px-5 py-2.5 rounded-xl border transition-colors hover:bg-emerald-50"
                    style={{ borderColor: '#6EE7B7', color: '#059669' }}
                  >
                    過去の新着情報を見る
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M9 18l6-6-6-6" />
                    </svg>
                  </CardLink>
                </div>
              )}
            </>
          }
        />

        {/* お祝い金（サロンオーナー任意設定）。募集要項テーブルブロックの直下に配置。
            正の整数のときのみ描画（null・0・不正値は枠ごと非表示）。表示は詳細ページのみ（一覧・バナーには出さない）。 */}
        {typeof job.celebrationMoney === 'number' &&
          Number.isInteger(job.celebrationMoney) &&
          job.celebrationMoney > 0 && <JobCelebrationBlock amount={job.celebrationMoney} />}

        {/* このサロン求人の保存（募集要項の直下）。最下部の既存保存ブロックと同一構成に統一。
            共通の JobSalonSaveBlock を使用。両ブロックは同じ kind="job_salon"＋salon.id のため
            SAVED_JOB_SALONS_EVENT 経由で保存/解除が相互に即時同期する。 */}
        <JobSalonSaveBlock salonId={job.salon.id} salonName={job.salon.name} />

        {/* 特徴タグ（全タグ・各チップは絞り込みページへの内部リンク） */}
        {job.features.length > 0 && (
          <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm mt-4">
            <div className="flex items-center gap-2.5 mb-3">
              <h2 className="font-bold text-slate-900">この求人の特徴</h2>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {job.features.map((slug) => {
                // ★ 第933便: カテゴリー別の色・角だけ丸い長方形
                const c = featureTagColor(slug);
                return (
                  <CardLink
                    key={slug}
                    href={`/jobs/tag/${slug}`}
                    className="text-xs font-bold px-3 py-1 rounded-md border transition-[filter] hover:brightness-95"
                    style={{ borderColor: c.border, color: c.text, backgroundColor: c.bg }}
                  >
                    {featureLabel(slug)}
                  </CardLink>
                );
              })}
            </div>
          </div>
        )}

        {/* 仕事内容（改行保持） */}
        {job.description && (
          <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm mt-4">
            <div className="flex items-center gap-2.5 mb-3">
              <h2 className="font-bold text-slate-900">仕事内容</h2>
            </div>
            <JobDescriptionCollapse text={job.description} />
          </div>
        )}

        {/* お店の雰囲気ギャラリー（正方形スライダー・キャプション付き）。0枚ならセクションごと非表示。
            応募導線より上に配置し、雰囲気を見てから応募に進める導線にする。 */}
        <JobGallery images={job.galleryImages} />

        {/* 在籍セラピストの声（インタビュー形式・任意・最大3件）。雰囲気ギャラリーの下・応募導線の上。
            0件ならセクションごと非表示。店側入力の自薦レビューのため JSON-LD には載せない。 */}
        <JobVoices voices={job.therapistVoices} />

        {/* 応募導線：WEB応募（サイト内完結）を主導線に、電話応募も残す。
            モバイル固定バー（JobApplyBar）はこの #apply-section を IntersectionObserver で監視し、
            可視の間はバーを隠す／フォームボタンはここへアンカースクロールする。 */}
        <div id="apply-section" className="mt-6 space-y-3">
          {/* WEBで応募する（グリーン基調・主導線） */}
          <ApplyForm jobId={job.id} />

          {job.salon.phone && (
            // ★ 第932便: 直 tel: → 「フクエスワークを見たとお伝えください」のポップアップを挟む（フクエスと同じ部品）
            <TelNoticeLink
              brand="work"
              phone={job.salon.phone}
              className="flex items-center justify-center gap-2 w-full py-3.5 rounded-xl font-bold border transition-colors hover:bg-emerald-50"
              style={{ borderColor: '#6EE7B7', color: '#059669' }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07A19.5 19.5 0 013.07 8.81a19.79 19.79 0 01-3.07-8.63A2 2 0 012 0h3a2 2 0 012 1.72c.127.96.361 1.903.7 2.81a2 2 0 01-.45 2.11L6.09 7.91a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0122 16.92z" />
              </svg>
              お店に電話で応募する
            </TelNoticeLink>
          )}
          {/* メールで応募：apply_email（公開アドレス）へ mailto: 直リンク。未設定なら非描画。
              配色は電話ボタンと同じワークブランドのアウトライン調で揃える。 */}
          {job.applyEmail && (
            <a
              href={`mailto:${job.applyEmail}`}
              className="flex items-center justify-center gap-2 w-full py-3.5 rounded-xl font-bold border transition-colors hover:bg-emerald-50"
              style={{ borderColor: '#6EE7B7', color: '#059669' }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="4" width="20" height="16" rx="2" />
                <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
              </svg>
              メールで応募する
            </a>
          )}
          {/* LINEで応募：apply_line_url（外部URL）へ。友だち追加/公式アカウント想定。未設定なら非描画。
              外部リンクのため target="_blank" rel="noopener noreferrer"。LINEブランドの緑（#06C755）＋白文字。 */}
          {job.applyLineUrl && (
            <a
              href={`/jobs/${job.id}/line`}
              target="_blank"
              rel="nofollow noopener noreferrer"
              className="flex items-center justify-center gap-2 w-full py-3.5 rounded-xl font-bold text-white shadow-sm hover:opacity-90 transition-opacity"
              style={{ backgroundColor: '#06C755' }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
              </svg>
              LINEで応募する
            </a>
          )}
          {/* ★ 第2012便: PC で見ている方向けの LINE の QR（スマホでは自分の画面を読み取れないので出さない）。 */}
          {job.applyLineUrl && lineQrSvg && (
            <div className="hidden md:flex items-center gap-4 p-4 rounded-xl border bg-white" style={{ borderColor: '#A7E9C3' }}>
              <div
                className="flex-none w-[132px] h-[132px]"
                aria-label="LINEで応募するためのQRコード"
                role="img"
                dangerouslySetInnerHTML={{ __html: lineQrSvg }}
              />
              <div className="min-w-0">
                <p className="font-bold text-slate-800">スマホで読み取って、LINEで応募</p>
                <p className="mt-1 text-[13px] text-slate-500 leading-relaxed">
                  スマホのカメラでQRコードを読み取ると、お店のLINEが開きます。
                  <br />
                  ご連絡の際は「フクエスワークを見た」とお伝えいただくとスムーズです。
                </p>
              </div>
            </div>
          )}
          {/* 本体フクエスへ渡る導線（サイトを跨ぐことが分かる文言に） */}
          <CardLink
            href={`/salon/${job.salon.id}`}
            className="flex items-center justify-center gap-2 w-full py-3 rounded-xl border text-sm font-bold hover:bg-emerald-50 transition-colors"
            style={{ borderColor: '#6EE7B7', color: '#059669' }}
          >
            フクエスで店舗情報を見る
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M5 12h14M12 5l7 7-7 7" />
            </svg>
          </CardLink>
        </div>

        {/* サロン求人の保存（お気に入り）。応募導線の直下に独立ブロックとして配置。
            saved_items は item_type='salon' の汎用設計なので、求人経由でも「その店舗」を保存する。
            ワーク版の緑肉球画像＋緑の粒色を prop で差し替え（本体 SaveButton は default で不変）。
            募集要項直下と同一表示にするため共通の JobSalonSaveBlock を使用。 */}
        <JobSalonSaveBlock salonId={job.salon.id} salonName={job.salon.name} />

        {/* ★ 第1055便: 関連コラム・用語集（内部リンク／回遊）。★ 第1063便: 同じエリアの他店の求人は撤去 */}
        <JobRelatedLinks job={job} />

        <div className="mt-8 text-center">
          <CardLink href="/jobs" className="text-sm text-slate-500 hover:text-emerald-600 transition-colors">
            ← 求人一覧へ戻る
          </CardLink>
        </div>
      </main>

      {/* モバイル専用・応募固定バー（md:hidden）。詳細ページ既存の応募ブロックと同じ
          電話番号(job.salon.phone)・フォーム入口(#apply-section)を流用（新規fetchなし）。 */}
      <JobApplyBar phone={job.salon.phone} />
    </>
  );
}

/* ── Helper ─────────────────────────────────────────── */
// お祝い金ブロック（募集要項テーブル直下）。ページ全体が緑系のため、あえてアンバー（金/ご祝儀）系で差別化する。
// クリーム背景＋amber-400実線枠＋濃茶文字、金額は amber-600 で強調（単色系・グラデ不使用＝本体のオレンジ→
// マゼンタ グラデとは別物でブランド衝突なし）。中央寄せ・コンパクト。点滅/アニメ/シャインは付けない。
// amount は呼び出し側で正の整数を保証済み。金額は3桁カンマ区切り。
function JobCelebrationBlock({ amount }: { amount: number }) {
  return (
    <div className="mt-4 rounded-2xl border-2 border-amber-400 bg-amber-50 px-5 py-4 text-center shadow-sm">
      {/* ラベルバッジ（amber-400地・白文字） */}
      <span className="inline-block text-[10px] font-black px-2.5 py-0.5 rounded-full bg-amber-400 text-white mb-2">
        採用お祝い金
      </span>

      {/* 1行目：前置き（小さめ・濃茶） */}
      <p className="text-xs sm:text-sm text-amber-900/80 leading-snug">
        フクエスワークからの応募で採用が決まったら
      </p>

      {/* 2行目：ギフトアイコン＋大きな金額＋「進呈！」。中央寄せ。金額が大きいので SP では折り返し可（flex-wrap）。 */}
      <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 font-bold text-amber-900">
        {/* ギフト系インラインSVG（lucide未導入のため手書き・amber系の濃色） */}
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#b45309" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-shrink-0" aria-hidden>
          <rect x="3" y="8" width="18" height="4" rx="1" />
          <path d="M12 8v13" />
          <path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7" />
          <path d="M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8" />
          <path d="M16.5 8a2.5 2.5 0 0 0 0-5C13 3 12 8 12 8" />
        </svg>
        <span className="text-sm sm:text-base">お祝い金</span>
        <span className="text-3xl font-black leading-none text-amber-600">{amount.toLocaleString()}円</span>
        <span className="text-sm sm:text-base">進呈！</span>
      </div>
    </div>
  );
}

// サロン求人の保存ブロック（白カード＋中央寄せテキスト＋SaveButton）。
// 募集要項直下と応募導線直下の2箇所で同一表示にするため共通化（元の最下部ブロックのマークアップと同一）。
function JobSalonSaveBlock({ salonId, salonName }: { salonId: number; salonName: string }) {
  return (
    <div className="mt-4 rounded-2xl border border-emerald-100 bg-white p-5 shadow-sm flex items-center justify-center gap-3">
      <span className="text-sm text-slate-500">この店舗求人を保存する</span>
      <SaveButton
        kind="job_salon"
        item={{ id: salonId, name: salonName }}
        variant="paw"
        // ★ 第486便（カッキーさん）: ロゴではなくフクエスと同じ星（未保存＝うすい星・保存済み＝濃い星）。★ 粒は緑のまま
        burstColor="#10B981"
      />
    </div>
  );
}

function JobField({ label, value, highlight }: { label: string; value: string | null; highlight?: boolean }) {
  if (!value) return null;
  return (
    <div className="flex gap-3 py-3">
      <dt className="flex-shrink-0 w-20 text-xs font-bold text-slate-400 pt-0.5">{label}</dt>
      <dd className="text-sm min-w-0 break-words whitespace-pre-wrap" style={highlight ? { color: '#059669', fontWeight: 700 } : { color: '#334155' }}>{value}</dd>
    </div>
  );
}
