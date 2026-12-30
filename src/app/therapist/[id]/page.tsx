import { Suspense } from 'react';
import { ReviewBonusNote } from '@/app/components/ReviewBonusNote';
import { CardLink } from '@/components/CardLink';
import type { Metadata } from 'next';
import { Logo } from '@/app/components/Logo';
import { areaLabel } from '@/app/lib/areaLabel';
import { truncatePlain } from '@/app/lib/truncatePlain';
import { toJsonLdString, buildBreadcrumbJsonLd } from '@/app/lib/jsonLd';
import { notFound, permanentRedirect } from 'next/navigation';
import { createPublicClient } from '@/app/lib/supabase/public';
import { loadTherapistPlaceholders } from '@/app/lib/therapistPlaceholder';
import { pickWithTable } from '@/lib/therapistPlaceholder';
import PageViewLogger from '@/app/components/PageViewLogger';
import { FromCrumb } from './FromCrumb';
import { getBusinessDateRangeJST } from '@/lib/dutyStatus';
import { formatDate, formatTime, buildDisplayHours } from '@/lib/scheduleFormat';
import { getTheme, breadcrumbCurrentColor } from '@/app/lib/themes';
import { getScheduleWindowStatus } from '@/lib/dutyStatus';
import { isNewFaceActive } from '@/lib/newFace';
import { deriveTherapistStatusBadge } from '@/lib/therapistStatusBadge';
import { TherapistStatusBadge } from '@/components/TherapistStatusBadge';
import { NewBadge } from '@/components/NewBadge';
import { TherapistImageSlider } from './TherapistImageSlider';
import { TherapistDiaryList, type DiaryPostView } from './TherapistDiaryList';
import { CollapsibleProfile } from './CollapsibleProfile';
import { AutoFitName } from './AutoFitName';
import { SavedSalonsMenu } from '@/app/components/SavedSalonsMenu';
import { AccountMenu } from '@/app/components/AccountMenu';
import { HamburgerMenu } from '@/app/components/HamburgerMenu';
import { VipLetterIcon } from '@/app/components/VipLetterIcon';
import { SaveButton } from '@/app/components/SaveButton';
import { ViewHistoryLogger } from '@/app/components/ViewHistoryLogger';
import { sanitizeBadges, getBadgeColors } from '@/lib/therapistBadges';
import { badgeToSlug } from '@/lib/therapistBadgeSlugs';
import { getReviewStats, getApprovedReviews } from '@/app/lib/reviews';
import { ReviewSummary } from '@/app/components/ReviewSummary';
import { ReviewList } from '@/app/components/ReviewList';
import { getLinkedXProfileForTherapist } from '@/app/lib/xLink';
import { VerifiedBadge } from '@/app/x/VerifiedBadge';
import { SiteNoticeBanner } from '@/app/components/SiteNoticeBanner';
import { SiteFooter } from '@/app/components/SiteFooter';
import { IMASUGU_COLUMNS } from '@/lib/therapistColumns';
import { SalonMobileNav } from '@/app/salon/[id]/SalonMobileNav';
import { fetchSalonNavItems } from '@/app/salon/[id]/salonNavItems';
import SameSalonTherapists from './SameSalonTherapists';
import { SalonCtaBarAlways } from '@/app/salon/[id]/SalonCtaBar';
import { isSalonBookable } from '@/app/salon/[id]/salonBookable';

// ── helpers ───────────────────────────────────────────────────

function parseBodyType(raw: string | null) {
  if (!raw) return null;
  const hMatch   = raw.match(/T(\d+)/);
  const bMatch   = raw.match(/B(\d+)\(([A-Za-z]+)\)/);
  const wMatch   = raw.match(/W(\d+)/);
  const hipMatch = raw.match(/H(\d+)/);
  return {
    height: hMatch?.[1]   ?? null,
    bust:   bMatch?.[1]   ?? null,
    cup:    bMatch?.[2]   ?? null,
    waist:  wMatch?.[1]   ?? null,
    hip:    hipMatch?.[1] ?? null,
  };
}

// 出勤スケジュール整形（formatDate / formatTime / buildDisplayHours）は
// fukuX 側 /x/u/[handle] と共有するため src/lib/scheduleFormat.ts へ切り出し済み。

// ── page ──────────────────────────────────────────────────────

// ISR：10分ごとに再生成（保存時は /api/revalidate で /salon/[id] 配下を 'layout' 無効化）。
export const revalidate = 600;

// 事前生成はせず、初回アクセス時にその場生成→以降キャッシュ（ランタイムISR）。
// Next 16 では revalidate を効かせるため generateStaticParams（空配列）が必須。dynamicParams は既定 true。
export async function generateStaticParams() {
  return [];
}

// セラピスト詳細のメタデータ。所属サロンが非表示なら本体側で notFound 済みのため空を返す。
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const supabase = createPublicClient();

  const { data: tRow } = await supabase
    .from('therapists')
    .select('name, area, salon_id, profile_text, comment, profile_image_url')
    .eq('id', id)
    .single();
  if (!tRow) return {};

  const { data: salonRow } = await supabase
    .from('salons')
    .select('name, area, is_hidden')
    .eq('id', tRow.salon_id as number)
    .single();
  if (!salonRow || salonRow.is_hidden) return {};

  const name = (tRow.name as string) ?? '';
  const salonName = (salonRow.name as string) ?? '';
  // エリアは therapist.area を優先し、空なら所属サロンの area にフォールバック。両方空なら「福岡」。
  const areaValue = (tRow.area as string | null) || (salonRow.area as string | null) || null;
  const label = areaValue ? areaLabel(areaValue) : '福岡';
  // ★ 第1374便（2026-10-10・カッキーさん）: 名前で探す人が知りたいこと（出勤・口コミ・写メ日記）を、検索結果で切れない前半に入れる。
  //   Search Console で「店名 名前」の検索は7〜10位まで来ているのに、クリックがほぼ0だった（例: 表示62・7.6位・クリック0）。
  //   ★ 名前と店名は先頭のまま（名前で探す人がいちばん多い）。
  const title = `${name}（${salonName}）の出勤・口コミ・写メ日記｜${label}のメンズエステ【フクエス】`;
  const description =
    truncatePlain(tRow.profile_text as string | null, 90) ||
    truncatePlain(tRow.comment as string | null, 90) ||
    `${label}のメンズエステ「${salonName}」在籍のセラピスト${name}のプロフィール・出勤情報・写メ日記はフクエスで。`;
  const image = (tRow.profile_image_url as string | null) || '/ogp.png';

  return {
    title,
    description,
    alternates: { canonical: `/therapist/${id}` },
    openGraph: {
      title,
      description,
      url: `/therapist/${id}`,
      siteName: 'フクエス',
      type: 'website',
      images: [{ url: image }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [image],
    },
  };
}

export default async function TherapistPublicPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const supabase = createPublicClient();

  const { data: tRow, error: tError } = await supabase
    .from('therapists')
    .select(`id, name, profile_image_url, profile_images, age, body_type, profile_text, work_hours, comment, area, salon_id, user_id, is_new_face, new_face_since, ${IMASUGU_COLUMNS}, feature_badges, catchphrase, is_active`)
    .eq('id', id)
    .single();

  // ★ 行が無い（削除済み）は /therapists へ 301（2026-09-28・GSC点検）。
  //   検索流入のあったURLが 404 のままだと評価と流入を捨てるため。
  //   .single() の「0件」は PGRST116。通信エラー等では恒久リダイレクトを返さず従来どおり 404。
  if (!tRow) {
    if (tError?.code === 'PGRST116') permanentRedirect('/therapists');
    notFound();
  }

  // ★ 退店（is_active=false）は非公開（第34便）。
  //   ランキング・検索・sitemap は元から is_active で絞っているが、このページと店舗詳細の
  //   在籍一覧だけは絞っていなかったため、直リンクで退店者のプロフィールが見えていた。
  //   運用: 戻ってきた子はこのレコードを復活させず新しく作る（オーナー判断・第34便）。
  //   2026-09-28: 404 ではなく所属店舗の在籍一覧へ 301（店舗が非表示なら /therapists）。
  //   /therapist/44 などが退店後も検索から流入していたため（GSC 3か月で15クリック）。
  if (tRow.is_active === false) {
    const { data: s } = await supabase
      .from('salons')
      .select('is_hidden, listing_plan')
      .eq('id', tRow.salon_id as number)
      .maybeSingle();
    if (s && !s.is_hidden && s.listing_plan !== 'free') {
      permanentRedirect(`/salon/${tRow.salon_id}/therapists`);
    }
    permanentRedirect('/therapists');
  }

  const { data: salonRow } = await supabase
    .from('salons')
    .select('id, name, area, hours, address, theme, is_hidden, phone, line_url, booking_enabled, booking_courses, listing_plan')
    .eq('id', tRow.salon_id as number)
    .single();

  // 所属サロンが非表示（or 取得不可）ならセラピスト詳細も404にする（公開側から隠す）。
  if (!salonRow || salonRow.is_hidden) notFound();

  // 所属サロンと同じテーマ壁紙を背景に適用
  const theme = getTheme((salonRow?.theme as string | null) ?? null);
  const { data: wallpaperRow } = await supabase
    .from('theme_wallpapers')
    .select('image_url')
    .eq('theme_key', theme.key)
    .maybeSingle();
  const wallpaperUrl = (wallpaperRow?.image_url as string | undefined) ?? null;

  // 壁紙をテーマ背景色で薄く覆い読みやすさを確保。モバイル対応のため固定配置レイヤーで実装。
  const bgLayerStyle: React.CSSProperties = {
    backgroundColor: theme.bg,
    ...(wallpaperUrl
      ? {
          backgroundImage: `linear-gradient(${theme.bg}D9, ${theme.bg}D9), url(${wallpaperUrl})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        }
      : {}),
  };

  // 写メ日記（新しい順）
  const { data: diaryRows } = await supabase
    .from('diary_posts')
    .select('id, images, title, created_at')
    .eq('therapist_id', Number(id))
    .order('created_at', { ascending: false })
    .limit(6); // ★ 第2207便: このページで使うのは新しい6件だけ（これまでは全件読んでいた）
  const diaryPosts: DiaryPostView[] = (diaryRows ?? []).map((p) => ({
    id: p.id as number,
    images: (p.images as string[] | null) ?? [],
    title: (p.title as string | null) ?? null,
    created_at: String(p.created_at),
  }));

  // ★ 第1413便（2026-10-12・カッキーさん・GSC「クロール済み - インデックス未登録」の点検）: 新しい写メ日記3件の本文の書き出し。
  //   これまで写メ日記は日付・題名（「出勤したよ♡」など）・写真だけで、ページの本文が薄かった（セラピストのページが約110件 未登録）。
  //   ★ 本文を読むのは新しい3件だけ（全件の本文は読まない）。★ タグは外して、改行・空白は1つにまとめて約70字。
  //   ★ 画面にも見える形で出す（Google のためだけに隠した文は置かない）。
  const DIARY_EXCERPT_COUNT = 3;
  const excerptIds = diaryPosts.slice(0, DIARY_EXCERPT_COUNT).map((p) => p.id);
  const diaryExcerpts: Array<{ id: DiaryPostView['id']; date: string; title: string; text: string }> = [];
  if (excerptIds.length > 0) {
    const { data: bodyRows } = await supabase.from('diary_posts').select('id, content').in('id', excerptIds);
    // ★ 第1414便: 写メ日記の id は文字列（uuid）。数字に直すと突き合わせられず、本文が全部空になっていた（第1413便のミス）
    const bodyById = new Map((bodyRows ?? []).map((b) => [String(b.id), String(b.content ?? '')]));
    const md = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric' });
    for (const p of diaryPosts.slice(0, DIARY_EXCERPT_COUNT)) {
      const text = truncatePlain((bodyById.get(String(p.id)) ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' '), 70);
      if (!text && !p.title) continue;
      diaryExcerpts.push({ id: p.id, date: md.format(new Date(p.created_at)), title: p.title ?? '', text });
    }
  }

  const dates = getBusinessDateRangeJST(7);

  const { data: schedRows } = await supabase
    .from('therapist_schedules')
    .select('schedule_date, is_active, start_time, end_time')
    .eq('therapist_id', id)
    .in('schedule_date', dates)
    .order('schedule_date', { ascending: true });

  const schedMap: Record<string, { is_active: boolean; start_time: string | null; end_time: string | null }> = {};
  (schedRows ?? []).forEach(row => {
    schedMap[String(row.schedule_date)] = {
      is_active:  Boolean(row.is_active),
      start_time: row.start_time ? String(row.start_time).slice(0, 5) : null,
      end_time:   row.end_time   ? String(row.end_time).slice(0, 5)   : null,
    };
  });

  const therapist = {
    id:              String(tRow.id),
    name:            (tRow.name as string) ?? '',
    profileImageUrl: (tRow.profile_image_url as string | null) ?? null,
    profileImages:   (tRow.profile_images as string[] | null) ?? null,
    age:             (tRow.age as string | null) ?? null,
    bodyType:        parseBodyType(tRow.body_type as string | null),
    profileText:     (tRow.profile_text as string | null) ?? null,
    workHours:       (tRow.work_hours as string | null) ?? null,
    comment:         (tRow.comment as string | null) ?? null,
    area:            (tRow.area as string | null) ?? null,
    salonId:         tRow.salon_id as number,
    isNewFace:       Boolean(tRow.is_new_face),
    newFaceSince:    (tRow.new_face_since as string | null) ?? null,
    // 特徴バッジ（既知のみ・重複除去・最大3つに正規化。色/ラベルは therapistBadges が唯一のソース）
    featureBadges:   sanitizeBadges(tRow.feature_badges),
    catchphrase:     (tRow.catchphrase as string | null) ?? null,
  };

  const salon = salonRow
    ? {
        id:      salonRow.id as number,
        name:    (salonRow.name as string) ?? '',
        area:    (salonRow.area as string) ?? '',
        hours:   (salonRow.hours as string) ?? '',
        address: (salonRow.address as string) ?? '',
      }
    : null;

  // ★ 既定画像（第217便）: 本人ページの写真と、同じ店の子の顔。★ 本人 → 店舗 → 運営。
  const phTable = await loadTherapistPlaceholders(supabase, [tRow.salon_id as number]);
  const placeholderImage = pickWithTable(null, tRow.salon_id as number, phTable);

  // 表示用画像：profile_images を優先、無ければ既存の単一画像を1枚目として扱う（互換性）
  //   ★ 1枚も無ければ既定画像を1枚（第217便）。★ OGP（generateMetadata）は既定画像を使わず /ogp.png のまま。
  const images =
    therapist.profileImages && therapist.profileImages.length > 0
      ? therapist.profileImages.filter(Boolean)
      : therapist.profileImageUrl
        ? [therapist.profileImageUrl]
        : placeholderImage
          ? [placeholderImage]
          : [];

  // 中央画像へ重ねるバッジ
  // 出勤ステータス：onDuty=出勤中(緑)、before=出勤予定(オレンジ)。after / お休み は非表示。
  // サイト標準（サロン一覧/詳細の本日出勤）に合わせ、まず「本日の出勤スケジュール（is_active）」で
  // ゲートし、出勤日のみ その日の実スケジュール時刻で時間帯を判定する。
  // 静的な work_hours は使わない（お休みでも出勤予定が出る不具合の原因だったため）。
  const todaySched = schedMap[dates[0]]; // dates[0] = 営業日基準の本日
  const todayWindow: 'off' | 'onDuty' | 'before' | 'after' = !todaySched?.is_active
    ? 'off'
    : todaySched.start_time && todaySched.end_time
      ? getScheduleWindowStatus(todaySched.start_time, todaySched.end_time)
      : 'onDuty'; // 出勤日だが時刻未設定 → 出勤中扱い（サイト標準と同じ）
  const dutyBadge =
    todayWindow === 'onDuty'
      ? { label: '出勤中', bg: '#22c55e' }
      : todayWindow === 'before'
        ? { label: '出勤予定', bg: '#f97316' }
        : null;
  const dutyBadgeNode = dutyBadge ? (
    <span
      style={{
        background: dutyBadge.bg,
        color: '#ffffff',
        fontSize: '12px',
        fontWeight: 700,
        padding: '4px 12px',
        borderRadius: '9999px',
        whiteSpace: 'nowrap',
        boxShadow: '0 1px 4px rgba(0,0,0,0.3)',
      }}
    >
      {dutyBadge.label}
    </span>
  ) : null;

  // 名前隣のステータスバッジ（今すぐ/出勤中/出勤予定/受付終了/お休み）。「今すぐ」最優先。
  // 今すぐの有効期限（available_until）は時刻依存のため、PC/スマホ共通のクライアントコンポーネント
  // TherapistStatusBadge がマウント時の現在時刻で再判定する（ISRキャッシュ焼き付き＆PC/スマホの食い違いを防止）。
  // サーバー初期描画用に同じ純関数でフォールバック値（initial）を作る。今すぐ判定はオーナー枠＋キャスト枠の和集合。
  const badgeProps = {
    ownerOn: Boolean(tRow.is_available_now),
    ownerUntil: (tRow.available_until as string | null) ?? null,
    castOn: Boolean(tRow.is_available_now_cast),
    castUntil: (tRow.available_until_cast as string | null) ?? null,
    // ★ 駅ちかの即ヒメから取り込んだ枠（第39便）。3枠は和集合。
    importOn: Boolean(tRow.is_available_now_import),
    importUntil: (tRow.available_until_import as string | null) ?? null,
    todayIsActive: Boolean(todaySched?.is_active),
    todayStart: (todaySched?.start_time as string | null) ?? null,
    todayEnd: (todaySched?.end_time as string | null) ?? null,
  };
  const statusBadgeNode = (
    <TherapistStatusBadge {...badgeProps} initial={deriveTherapistStatusBadge({ ...badgeProps, now: new Date() })} />
  );

  // モバイルレイアウト用：本日が出勤日か（7日間スケジュールと同じ todayWindow 基準）と、本日のシフト時間。
  const isWorkingToday = todayWindow !== 'off';
  const todayShiftHours =
    todaySched?.is_active && todaySched.start_time && todaySched.end_time
      ? buildDisplayHours(todaySched.start_time, todaySched.end_time)
      : null;

  // NEW バッジ：is_new_face かつ new_face_since から60日以内
  const showNew = isNewFaceActive(therapist.isNewFace, therapist.newFaceSince);
  const newBadgeNode = showNew ? (
    <NewBadge className="shadow-[0_1px_4px_rgba(0,0,0,0.3)]" />
  ) : null;

  // 口コミ（承認済みのみ・公開）。getReviewStats/getApprovedReviews は内部で createPublicClient を
  // 使う（cookies() を呼ばない）ため、既存の ISR を壊さない。
  const therapistId = Number(id);
  const [reviewStats, reviews, linkedX, sameSalonRes] = await Promise.all([
    getReviewStats(therapistId),
    getApprovedReviews(therapistId),
    // fukuX 連携プロフィール（therapists.user_id === x_profiles.auth_user_id・kind='therapist'・approved）。
    // 未連携・非公開・handle欠落なら null → ブロック自体を非表示。
    getLinkedXProfileForTherapist(tRow.user_id as string | null),
    // 同じ店の他のセラピスト（サイドバーの相互リンク用・2026-08-06）。
    // 従来はセラピスト詳細から他のセラピスト詳細へ行く導線が1本も無く、
    // セラピストページ同士がサイト内で孤立していた。
    // ★ 上限は 8 → 9（2026-08-17・第20便）。スマホ表示を3列にしたため、
    //   8名だと最後の行が2人だけになって欠ける。9名なら3列×3行がちょうど埋まる。
    //   PCサイドバーは縦1列のままなので、1行（約44px）だけ縦に伸びる。
    supabase
      .from('therapists')
      .select('id, name, profile_image_url')
      .eq('salon_id', tRow.salon_id as number)
      .eq('is_active', true)
      .neq('id', therapistId)
      .order('id')
      // ★ 第908便: 9名の上限をやめて公開中を全員渡す（ブラウザで毎回シャッフルして9名＝SameSalonTherapists）。
      .limit(200),
  ]);

  // ★ スマホ右ドロワーの中身（第219便）。★ 店舗ページと同じ11個・同じ数字。
  const salonNavItems = await fetchSalonNavItems(tRow.salon_id as number);

  const sameSalonTherapists = ((sameSalonRes.data ?? []) as Array<{
    id: number | string;
    name: string | null;
    profile_image_url: string | null;
  }>).map((t) => ({
    id: String(t.id),
    name: t.name ?? '',
    image: pickWithTable(t.profile_image_url ?? null, tRow.salon_id as number, phTable),
  }));

  // 構造化データ（BreadcrumbList「トップ › サロン名 › セラピスト名」＝可視パンくずと一致）。
  const breadcrumbJsonLd = buildBreadcrumbJsonLd([
    { name: 'トップ', path: '/' },
    { name: salon?.name ?? '店舗', path: `/salon/${therapist.salonId}` },
    { name: therapist.name, path: `/therapist/${id}` },
  ]);

  // ProfilePage + Person 構造化データ（人物ページであることと所属店舗の関係を明示）。
  // ※aggregateRating は付けない：Google のレビュースニペットは Person を itemReviewed に
  //   サポートしておらず（人物への評価は対象外）、付けると GSC のレビュー拡張レポートで
  //   「サポート対象外のタイプ」エラーになるため。★評価の構造化データは店舗側
  //   （/salon/[id] の HealthAndBeautyBusiness）にのみ出す方針。
  const profileJsonLd: Record<string, unknown> = {
    '@context': 'https://schema.org/',
    '@type': 'ProfilePage',
    mainEntity: {
      '@type': 'Person',
      name: therapist.name,
      url: `https://fukues.com/therapist/${id}`,
      image: images.length > 0 ? images[0] : undefined,
      jobTitle: 'セラピスト',
      worksFor: salon
        ? {
            '@type': 'HealthAndBeautyBusiness',
            name: salon.name,
            url: `https://fukues.com/salon/${therapist.salonId}`,
          }
        : undefined,
    },
  };

  return (
    <div className="relative min-h-screen overflow-x-clip" style={{ color: theme.text }}>

      {/* BreadcrumbList 構造化データ（トップ › サロン名 › セラピスト名） */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJsonLdString(breadcrumbJsonLd) }} />
      {/* ProfilePage + Person 構造化データ（人物・所属店舗） */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJsonLdString(profileJsonLd) }} />

      {/* 会員の閲覧履歴を記録（クライアント側・ログイン中のみ） */}
      <ViewHistoryLogger itemType="therapist" itemId={Number(id)} />

      {/* 背景レイヤー（所属サロンと同じテーマ壁紙＋色オーバーレイ）— モバイル対応のため固定配置 */}
      <div aria-hidden className="fixed inset-0 -z-10" style={bgLayerStyle} />

      {/* ─── Header（所属サロンのテーマ色と連動。他のテーマ対応ページと同じ仕組み） ─── */}
      <header className="sticky top-0 z-50 backdrop-blur-md border-b shadow-sm" style={{ backgroundColor: `${theme.card}E6`, borderColor: theme.cardBorder }}>
        <div className="max-w-4xl mx-auto px-2 h-14 flex items-center justify-between">
          <Logo />
          <div className="flex items-center gap-2 sm:gap-2.5">
            <SavedSalonsMenu />
            <VipLetterIcon /><AccountMenu /><HamburgerMenu />
          </div>
        </div>
      </header>
      <SiteNoticeBanner />

      <main className="max-w-4xl mx-auto px-4 py-8">

        {/* ★ スマホ: 少しスクロールしたら「店名＋三本線」のバー → 右ドロワー（第219便）。★ 画面の流れの中には何も描かない。 */}
        <SalonMobileNav
          mode="therapist"
          salonName={(salonRow.name as string) ?? ''}
          items={salonNavItems}
          colors={{ heading: theme.heading, body: theme.body, card: theme.card, cardBorder: theme.cardBorder, accent: '#ec4899' }}
        />

        {/* 週間アクセスランキング用の閲覧計測（表示のみ担う不可視部品） */}
        <PageViewLogger itemType="therapist" itemId={Number(tRow.id)} />

        {/* ─── パンくずリスト（シンプル矢印形式）：トップ › サロン名 › セラピスト名 ─── */}
        <nav aria-label="パンくずリスト" className="flex items-center gap-1.5 mb-3" style={{ fontSize: '13px' }}>
          <CardLink
            href="/"
            className="hover:opacity-80 transition-opacity flex-shrink-0 whitespace-nowrap"
            style={{ color: '#ec4899' }}
          >
            トップ
          </CardLink>
          <span aria-hidden className="flex-shrink-0" style={{ color: '#999' }}>›</span>
          <CardLink
            href={`/salon/${therapist.salonId}`}
            className="hover:opacity-80 transition-opacity inline-block max-w-[35%] truncate align-middle"
            style={{ color: '#ec4899' }}
          >
            {salon?.name ?? '店舗'}
          </CardLink>
          <Suspense fallback={null}>
            <FromCrumb salonId={therapist.salonId} />
          </Suspense>
          <span aria-hidden className="flex-shrink-0" style={{ color: '#999' }}>›</span>
          <span
            aria-current="page"
            className="inline-block max-w-[40%] truncate align-middle"
            style={{ color: breadcrumbCurrentColor(theme.key), fontWeight: 600 }}
          >
            {therapist.name}
          </span>
        </nav>

        {/* ─── 画像スライダー（カードから独立した透明ブロック） ─── */}
        {/* スマホ：-mx-4でmainのpx-4を打ち消し画面いっぱい(w-full)に。高さ500px / md以上700px */}
        <div className="relative -mx-4 md:mx-0 h-[500px] md:h-[700px] mb-6">
          {images.length > 0 ? (
            <TherapistImageSlider
              images={images}
              name={therapist.name}
              overlayTopLeft={dutyBadgeNode}
              overlayTopRight={newBadgeNode}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <div className="w-24 h-24 rounded-full bg-gradient-to-br from-pink-300 to-rose-400 flex items-center justify-center text-white font-bold text-4xl shadow-lg">
                {therapist.name.charAt(0)}
              </div>
            </div>
          )}
        </div>

        {/* ─── Two-column layout ───────────────────────── */}
        <div className="grid lg:grid-cols-3 gap-6">

          {/* Left: main content */}
          <div className="lg:col-span-2 space-y-6 min-w-0">

            {/* ─── プロフィール情報カード（デスクトップでプロフィール等と同じ左カラム幅に揃える） ─── */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-6 relative">
                {/* 保存ボタン（プロフィール情報ブロックの右上）。名前等の領域とは pr で干渉回避。 */}
                <div className="absolute top-2.5 right-2.5 z-10">
                  <SaveButton
                    kind="therapist"
                    item={{ id: Number(therapist.id), name: therapist.name, salonId: therapist.salonId }}
                    size={36}
                    variant="sakura"
                  />
                </div>

                {/* ── 名前＋出勤情報（デスクトップ：名前・年齢の右横に出勤時間=work_hours、その横にバッジ） ──
                    PC用とモバイル用はCSS出し分け（hidden）で両方HTMLに含まれるため、
                    h1はモバイル側（Googleはモバイルファーストインデックス）の1つだけにし、
                    こちらは同スタイルの <p> にする（h1二重出力の解消：2026-08-05）。 */}
                <div className="hidden md:block mb-1 pr-12">
                  <div className="flex items-center flex-wrap gap-x-2 gap-y-1">
                    <p className="text-2xl font-bold text-slate-900">
                      {therapist.name}
                      {therapist.age && <span className="ml-0.5">（{therapist.age}）</span>}
                    </p>
                    {therapist.workHours && (
                      <span className="inline-flex items-center gap-1 text-sm font-medium text-slate-500">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-slate-400 flex-shrink-0">
                          <circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" />
                        </svg>
                        {therapist.workHours}
                      </span>
                    )}
                    {statusBadgeNode}
                  </div>
                </div>

                {/* ── 名前＋出勤情報（モバイルのみ） ── */}
                {/* 名前の横の領域を、出勤日は「バッジ／今日のシフト時間」の2段、お休みは「お休みバッジ中央寄せ」に。
                    判定・出勤時間は 7日間スケジュールと同じデータ源（todayWindow / todaySched）を使用。 */}
                <div className="md:hidden flex items-stretch gap-2.5 mb-1 pr-12">
                  <h1 className="text-2xl font-bold text-slate-900 min-w-0 self-center break-words">
                    {therapist.name}
                    {therapist.age && <span className="ml-0.5">（{therapist.age}）</span>}
                  </h1>
                  {isWorkingToday ? (
                    // 出勤バッジは出勤時間の中央（左右対称な「12:00〜21:00」の "〜" の位置）の真上に来るよう中央寄せ。
                    <div className="flex flex-col items-center justify-center gap-1 flex-shrink-0">
                      {statusBadgeNode}
                      {todayShiftHours && (
                        <span className="text-sm font-medium text-slate-500 whitespace-nowrap">
                          {todayShiftHours}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center justify-center flex-shrink-0">
                      {statusBadgeNode}
                    </div>
                  )}
                </div>

                {/* Body type */}
                {therapist.bodyType && (
                  <div className="flex flex-wrap gap-2">
                    {therapist.bodyType.height && (
                      <BodyBadge label="T" value={`${therapist.bodyType.height}cm`} />
                    )}
                    {therapist.bodyType.bust && therapist.bodyType.cup && (
                      <BodyBadge label="B" value={`${therapist.bodyType.bust}(${therapist.bodyType.cup})`} />
                    )}
                    {therapist.bodyType.waist && (
                      <BodyBadge label="W" value={`${therapist.bodyType.waist}cm`} />
                    )}
                    {therapist.bodyType.hip && (
                      <BodyBadge label="H" value={`${therapist.bodyType.hip}cm`} />
                    )}
                  </div>
                )}

                {/* 特徴バッジ（スリーサイズの下。色/ラベルは therapistBadges を参照。空なら非表示）
                    バッジは同じ特徴のセラピストを集めたLP（/therapists/badge/[slug]）へのリンク（2026-08-06）。
                    従来は <span> でリンクが無く、40件あるバッジLPへの導線がサイト内にほぼ存在しなかった
                    （とくに rank 系6件は /therapists の POPULAR_BADGES にも無く完全に孤立していた）。
                    スラッグ未定義のラベルは従来どおり <span> のまま。 */}
                {therapist.featureBadges.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2.5 justify-center sm:justify-start">
                    {therapist.featureBadges.map((label) => {
                      const c = getBadgeColors(label);
                      if (!c) return null;
                      const badgeClass = 'inline-flex items-center px-3 py-1 rounded-full text-xs font-bold border';
                      const badgeStyle = { backgroundColor: c.fill, color: c.text, borderColor: c.border };
                      const slug = badgeToSlug(label);
                      return slug ? (
                        <CardLink
                          key={label}
                          href={`/therapists/badge/${slug}`}
                          className={`${badgeClass} hover:opacity-80 transition-opacity`}
                          style={badgeStyle}
                          title={`「${label}」のセラピストを探す`}
                        >
                          {label}
                        </CardLink>
                      ) : (
                        <span key={label} className={badgeClass} style={badgeStyle}>
                          {label}
                        </span>
                      );
                    })}
                  </div>
                )}
                {therapist.catchphrase && (
                  <p className="mt-2.5 text-center sm:text-left text-[13px] font-bold text-slate-600 leading-snug">
                    {therapist.catchphrase}
                  </p>
                )}
              </div>
            </div>

            {/* ─── fukuX 連携ブロック（プロフィール情報カードの直下・細長1行・fukuXブランドグラデ） ─── */}
            {/* 連携している fukuX（approved・handleあり）セラピストのみ表示。カード全体が /x/u/{handle} へのリンク。 */}
            {/* 1行構成：アバター／fukuX／表示名（＋認証）／＠ハンドル。グラデは fukuX 本体背景（x-theme.css .x-bg）と同色。 */}
            {linkedX && (
              <CardLink
                href={`/x/u/${encodeURIComponent(linkedX.handle)}`}
                className="flex items-center justify-center gap-2.5 rounded-2xl px-4 py-2 border border-white/15 shadow-sm hover:shadow-md transition-shadow text-white"
                style={{ background: 'linear-gradient(100deg,#2a1760 0%,#4c1d95 55%,#7c3aed 100%)' }}
              >
                {/* アバター（無ければ fukuX 二重吹き出しアイコン） */}
                <span className="flex-shrink-0 w-8 h-8 rounded-full bg-white/15 ring-1 ring-white/40 overflow-hidden flex items-center justify-center">
                  {linkedX.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={linkedX.avatarUrl} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4c0-1.1.9-2 2-2h8a2 2 0 0 1 2 2z" />
                      <path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1" />
                    </svg>
                  )}
                </span>

                {/* fukuX ラベル＋読み仮名 */}
                <span className="inline-flex items-center rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-bold leading-none whitespace-nowrap flex-shrink-0">
                  fukuX
                </span>
                <span className="text-[11px] text-white/80 whitespace-nowrap flex-shrink-0">〜フクエックス〜</span>
                {/* ★ 第1601便（2026-10-21・カッキーさん）: fukuX の赤い認証バッジが付いている子は、帯にも同じ赤バッジ＋「認証済み」 */}
                {linkedX.isVerified && (
                  <span className="inline-flex items-center gap-1 flex-shrink-0">
                    <VerifiedBadge kind="therapist" size={16} />
                    <span className="text-[11px] font-bold text-white whitespace-nowrap">認証済み</span>
                  </span>
                )}
              </CardLink>
            )}

            {/* 写メ日記（新着6件 + 全部見る）— プロフィールの上に表示 */}
            {diaryPosts.length > 0 && (
              // ★ 第1203便（カッキーさん）: スマホは、ブロックの内側の上下の余白を半分に（24px → 12px）。左右（px-6）と PC（sm:py-6）はそのまま。
              <section className="bg-white rounded-2xl border border-slate-200 shadow-sm px-6 py-3 sm:py-6 overflow-x-hidden min-w-0">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <h3 className="font-bold text-slate-900 truncate">写メ日記</h3>
                  </div>
                  <CardLink
                    href={`/therapist/${id}/diary`}
                    className="inline-block text-sm font-bold flex-shrink-0"
                    style={{
                      background: 'linear-gradient(to right, #ec4899, #f97316)',
                      WebkitBackgroundClip: 'text',
                      backgroundClip: 'text',
                      WebkitTextFillColor: 'transparent',
                      color: 'transparent',
                    }}
                  >
                    全部見る →
                  </CardLink>
                </div>
                {/* ★ 第1202便（カッキーさん）: スマホは、写メ日記の並びだけブロックの内側の左右の余白（p-6＝24px）を打ち消して端まで。
                    ★ 見出しの行（写メ日記／全部見る）は余白を残す。★ PC（sm 以上）は今までどおり。
                    ★ 上の p-6 を変えたら、この -mx-6 も同じ数に直すこと。 */}
                <div className="-mx-6 sm:mx-0">
                  <TherapistDiaryList posts={diaryPosts.slice(0, 6)} name={therapist.name} fallbackImage={images[0] ?? null} />
                </div>
                {/* ★ 第1413便: 新しい3件の書き出し（日付・題名・本文の初め約70字）。押すとその日記へ */}
                {diaryExcerpts.length > 0 && (
                  <ul className="mt-2 divide-y divide-slate-100 border-t border-slate-100">
                    {diaryExcerpts.map((x) => (
                      <li key={x.id}>
                        <CardLink href={`/diary/${x.id}`} className="block py-2 hover:bg-slate-50">
                          <p className="flex items-baseline gap-2 text-[12px]">
                            <span className="flex-none text-slate-400 tabular-nums">{x.date}</span>
                            {x.title && <span className="truncate font-bold text-slate-700">{x.title}</span>}
                          </p>
                          {x.text && <p className="mt-0.5 text-[12px] leading-relaxed text-slate-500 line-clamp-2 break-all">{x.text}</p>}
                        </CardLink>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {/* Schedule（プロフィールの上に表示） */}
            <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
              <SectionHeading>出勤スケジュール（7日間）</SectionHeading>
              <div className="space-y-2">
                {dates.map(date => {
                  const sched = schedMap[date];
                  const isActive = sched?.is_active ?? false;
                  const hours    = isActive
                    ? buildDisplayHours(sched.start_time, sched.end_time)
                    : null;
                  return (
                    <div
                      key={date}
                      className={`flex items-center justify-between px-4 py-2.5 rounded-xl text-sm ${
                        isActive
                          ? 'bg-pink-50 border border-pink-100'
                          : 'bg-slate-50 border border-slate-100'
                      }`}
                    >
                      <span className={`font-medium ${isActive ? 'text-slate-800' : 'text-slate-400'}`}>
                        {formatDate(date)}
                      </span>
                      {isActive ? (
                        <span className="text-pink-600 font-bold text-xs">
                          🕒 {hours || `${formatTime(sched.start_time)}〜${formatTime(sched.end_time)}`}
                        </span>
                      ) : (
                        <span className="text-slate-400 text-xs">お休み</span>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Profile text（折り畳み：クリックで開閉。サロン個別ページの折り畳みと同デザイン） */}
            {therapist.profileText && (
              <CollapsibleProfile title="プロフィール">
                <p className="text-slate-600 text-sm leading-relaxed whitespace-pre-wrap">
                  {therapist.profileText}
                </p>
              </CollapsibleProfile>
            )}

            {therapist.comment && (
              <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
                <SectionHeading>ひとことコメント</SectionHeading>
                <p className="text-slate-600 text-sm leading-relaxed">{therapist.comment}</p>
              </section>
            )}

            {/* ─── 口コミ（承認済みのみ公開・3軸評価） ─── */}
            <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-1 h-5 rounded-full bg-gradient-to-b from-orange-400 to-pink-600" />
                  <h3 className="font-bold text-slate-900">口コミ</h3>
                </div>
                {/* 投稿は所属店舗の投稿ページへ（セラピストを選んで投稿） */}
                <CardLink
                  href={`/salon/${therapist.salonId}/review/new`}
                  className="inline-block text-sm font-bold text-white px-4 py-2 rounded-xl shadow-sm flex-shrink-0"
                  style={{ background: 'linear-gradient(95deg,#FB923C,#DB2777)' }}
                >
                  口コミを書く
                </CardLink>
              </div>
              <ReviewBonusNote className="-mt-2 mb-3 text-right" />

              <ReviewSummary stats={reviewStats} />
              {/* 詳細ページでは最新3件を表示（getApprovedReviews は新しい順）。4件以上あれば専用ページへ。
                  ★ 1件→3件（2026-08-28）: 口コミ本文はこのページ固有の一次情報なので、
                    正規ページ側に厚く置く。専用ページ（/therapist/[id]/reviews）は続きの受け皿。 */}
              <ReviewList reviews={reviews.slice(0, 3)} />
              {reviews.length > 3 && (
                <div className="text-right">
                  <CardLink
                    href={`/therapist/${id}/reviews`}
                    className="inline-block text-sm font-bold"
                    style={{
                      background: 'linear-gradient(to right, #ec4899, #f97316)',
                      WebkitBackgroundClip: 'text',
                      backgroundClip: 'text',
                      WebkitTextFillColor: 'transparent',
                      color: 'transparent',
                    }}
                  >
                    すべての口コミを見る →
                  </CardLink>
                </div>
              )}
            </section>

          </div>

          {/* Right: sidebar */}
          <div className="space-y-6">

            {/* Salon link */}
            {salon && (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
                {/* モバイル：「所属サロン」ラベルの右隣に営業時間・地域。デスクトップ：ラベルの下に表示 */}
                <div className="flex flex-row items-center gap-2 lg:flex-col lg:items-start lg:gap-1 mb-2">
                  <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wide flex-shrink-0">所属店舗</p>
                  <div className="flex items-center gap-2 min-w-0">
                    {salon.hours && (
                      <span className="text-xs text-slate-500 whitespace-nowrap truncate">🕒 {salon.hours}</span>
                    )}
                    {salon.area && (
                      <span className="text-xs text-slate-500 whitespace-nowrap flex-shrink-0">📍 {areaLabel(salon.area)}</span>
                    )}
                  </div>
                </div>
                {/* 店名（2行になる場合フォントを縮めて1行に収める） */}
                <AutoFitName name={salon.name} className="mb-4" />
                <CardLink
                  href={`/salon/${salon.id}`}
                  className="flex items-center justify-center gap-2 w-full py-2.5 rounded-xl bg-pink-600 text-white text-xs font-bold hover:bg-pink-700 transition-colors"
                >
                  店舗詳細を見る
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <path d="M5 12h14M12 5l7 7-7 7" />
                  </svg>
                </CardLink>
              </div>
            )}

            {/* 同じ店の他のセラピスト（2026-08-06 追加）。
                在籍が本人だけなら非表示。9名までで、続きは店舗の在籍一覧へ。

                ★ 2026-08-17（第20便）にスマホの並びを縦1列 → 3列へ変更した。
                  8名が縦に並ぶと 430px 幅で高さ450px を使い、間延びして見えていた。
                  3列（アイコン上・名前下）にすると385pxに収まり、
                  同時にアイコンが 32px → 52px（面積で2.6倍）になって顔が見分けやすくなる。

                ★ 多列化は lg 未満だけ。lg 以上はこのブロックがサイドバー（幅272px）に入るため、
                  3列にすると1列あたり約80pxしか取れず名前がほぼ全部 … になる。
                  lg 以上は従来どおり「アイコン左・名前右」の縦1列に戻している。
                  ul は grid → lg:block に戻し、そのうえで lg:space-y-1 を効かせている
                  （space-y は display:grid のままだと gap と二重になるため）。 */}
            {sameSalonTherapists.length > 0 && salon && (
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
                <p className="text-[11px] font-bold text-slate-400 uppercase tracking-wide mb-3">同じ店の他のセラピスト</p>
                <SameSalonTherapists list={sameSalonTherapists} />
                <CardLink
                  href={`/salon/${salon.id}/therapists`}
                  className="block mt-3 text-xs font-semibold text-pink-600 text-right hover:opacity-80 transition-opacity"
                >
                  在籍セラピストをすべて見る →
                </CardLink>
              </div>
            )}

            {/* Back CTA */}
            <CardLink
              href="/"
              className="flex items-center justify-center gap-2 w-full py-3 rounded-xl border border-pink-300 text-pink-600 text-sm font-medium hover:bg-pink-50 transition-colors"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M19 12H5M12 5l-7 7 7-7" />
              </svg>
              一覧へ戻る
            </CardLink>
          </div>
        </div>
      </main>

      {/* ─── Footer ──────────────────────────────────────── */}
      <SiteFooter inner="max-w-4xl" />

      {/* ★ 第1626便: 店舗詳細と同じ画面下の追従バナー（ネット予約・電話をする・LINE予約）。無料掲載の店舗は出さない */}
      {salonRow.listing_plan !== 'free' && (
        <SalonCtaBarAlways
          salonId={tRow.salon_id as number}
          phone={(salonRow.phone as string | null) || null}
          lineUrl={(salonRow.line_url as string | null) || null}
          bookable={isSalonBookable(salonRow.booking_enabled, salonRow.booking_courses)}
        />
      )}
    </div>
  );
}

/* ── helper components ─────────────────────────────────── */

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 mb-4">
      <h3 className="font-bold text-slate-900">{children}</h3>
    </div>
  );
}

function BodyBadge({ label, value }: { label: string; value: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs px-3 py-1 rounded-full bg-pink-50 border border-pink-200 text-pink-700">
      <span className="font-bold text-pink-500">{label}</span>
      {value}
    </span>
  );
}
