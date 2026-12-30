import Link from 'next/link';
import { CardLink } from '@/components/CardLink';
import { Logo } from '@/app/components/Logo';
import { notFound } from 'next/navigation';
import { createPublicClient } from '@/app/lib/supabase/public';
import { resolveTherapistImage } from '@/app/lib/therapistPlaceholder';
import { getTheme, breadcrumbCurrentColor } from '@/app/lib/themes';
import { DiaryDate } from '@/components/DiaryDate';
import { DiaryTherapistAvatar } from '@/components/DiaryTherapistAvatar';
import { DiaryNewBadge } from '@/components/DiaryNewBadge';
import { DiaryPagination } from '@/components/DiaryPagination';
import { SiteNoticeBanner } from '@/app/components/SiteNoticeBanner';
import { buildBreadcrumbJsonLd, toJsonLdString } from '@/app/lib/jsonLd';
import { DiaryThumb } from '@/components/DiaryThumb';
import { SalonCtaBarAlways } from '@/app/salon/[id]/SalonCtaBar';
import { isSalonBookable } from '@/app/salon/[id]/salonBookable';

const PAGE_SIZE = 32;



type DiaryRow = {
  id: number | string;
  images: string[] | null;
  title: string | null;
  created_at: string;
};

// ★ 第1082便（2026-10-01）: 本体。/therapist/[id]/diary（1ページ目）と /therapist/[id]/diary/page/[n] から使う（店舗の写メ日記と同じ）。
export async function TherapistDiaryBody({ id, page }: { id: string; page: number }) {
  const offset = (page - 1) * PAGE_SIZE;
  const supabase = createPublicClient();

  // therapist 本体と写メ日記は id だけに依存するので並列取得。
  // 日記は range で1ページ32件＋count: 'exact' で総件数を同時取得。
  const [
    { data: tRow, error },
    { data: diaryRows, count },
  ] = await Promise.all([
    supabase.from('therapists').select('id, name, salon_id, profile_image_url, is_active').eq('id', id).single(),
    supabase
      .from('diary_posts')
      .select('id, images, title, created_at', { count: 'exact' })
      .eq('therapist_id', Number(id))
      .order('created_at', { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1),
  ]);
  if (error || !tRow) notFound();
  // ★ 非公開（is_active=false）は本人ページと同じく404（2026-09-08・第216便の方針）。
  if (tRow.is_active === false) notFound();

  const totalPages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE));
  if (page > totalPages) notFound(); // ★ 第1082便: 無い番号のページは 404

  const { data: salonRow } = await supabase
    .from('salons')
    .select('id, name, theme, is_hidden, phone, line_url, booking_enabled, booking_courses, listing_plan')
    .eq('id', tRow.salon_id as number)
    .single();

  // 所属サロンが非表示（or 取得不可）なら404（公開側から隠す）。
  if (!salonRow || salonRow.is_hidden) notFound();

  const theme = getTheme((salonRow?.theme as string | null) ?? null);
  const { data: wallpaperRow } = await supabase
    .from('theme_wallpapers')
    .select('image_url')
    .eq('theme_key', theme.key)
    .maybeSingle();
  const wallpaperUrl = (wallpaperRow?.image_url as string | undefined) ?? null;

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

  // 写メ日記（新しい順）は上の Promise.all で取得済み。
  const diaries = ((diaryRows ?? []) as unknown as DiaryRow[]).map((r) => ({
    id: r.id,
    image: (r.images ?? [])[0] ?? null,
    title: r.title ?? '',
    createdAt: r.created_at,
  }));

  const therapistName = (tRow.name as string) ?? '';
  // ★ 既定画像（第217便）。★ 本人 → 店舗 → 運営。
  const therapistImage = await resolveTherapistImage(supabase, tRow.profile_image_url as string | null, tRow.salon_id as number | null);
  const salonName = (salonRow?.name as string) ?? '';

  return (
    <div className="relative min-h-screen overflow-x-clip" style={{ color: theme.text }}>
      <div aria-hidden className="fixed inset-0 -z-10" style={bgLayerStyle} />

      <header className="sticky top-0 z-50 backdrop-blur-md border-b shadow-sm" style={{ backgroundColor: `${theme.card}E6`, borderColor: theme.cardBorder }}>
        <div className="max-w-4xl mx-auto px-2 h-14 flex items-center">
          <Logo />
        </div>
      </header>
      <SiteNoticeBanner />

      <main className="max-w-4xl mx-auto px-4 py-8">

        {/* パンくず：トップ › サロン名 › セラピスト名 › 写メ日記 */}
        {/* BreadcrumbList 構造化データ（可視パンくずと同一内容。2026-08-05） */}
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: toJsonLdString(buildBreadcrumbJsonLd([
          { name: 'トップ', path: '/' },
          { name: salonName || '店舗', path: `/salon/${tRow.salon_id}` },
          { name: therapistName || 'セラピスト', path: `/therapist/${id}` },
          { name: '写メ日記', path: `/therapist/${id}/diary` },
        ])) }} />
        <nav aria-label="パンくずリスト" className="flex items-center gap-1.5 mb-3" style={{ fontSize: '13px' }}>
          <Link href="/" className="hover:opacity-80 transition-opacity flex-shrink-0 whitespace-nowrap" style={{ color: '#ec4899' }}>トップ</Link>
          <span aria-hidden className="flex-shrink-0" style={{ color: '#999' }}>›</span>
          <CardLink href={`/salon/${tRow.salon_id}`} className="hover:opacity-80 transition-opacity inline-block max-w-[30%] truncate align-middle" style={{ color: '#ec4899' }}>{salonName || '店舗'}</CardLink>
          <span aria-hidden className="flex-shrink-0" style={{ color: '#999' }}>›</span>
          <CardLink href={`/therapist/${id}`} className="hover:opacity-80 transition-opacity inline-block max-w-[30%] truncate align-middle" style={{ color: '#ec4899' }}>{therapistName || 'セラピスト'}</CardLink>
          <span aria-hidden className="flex-shrink-0" style={{ color: '#999' }}>›</span>
          <span aria-current="page" className="flex-shrink-0 whitespace-nowrap" style={{ color: breadcrumbCurrentColor(theme.key), fontWeight: 600 }}>写メ日記</span>
        </nav>

        <div className="mb-6 text-center">
          {/* h1 は「セラピスト名＋このページの内容」で1ページ1本にする（従来は詳細ページと同じ名前だけだった）。
              見た目は変えないため、名前と副題を h1 内の block span 2つに分けている。 */}
          <h1>
            <span className="block font-bold" style={{ fontSize: 'clamp(16px, 4vw, 24px)', color: theme.heading }}>
              {therapistName}
            </span>
            <span className="block text-sm mt-1 font-normal" style={{ color: theme.body }}>写メ日記一覧</span>
          </h1>
        </div>

        {diaries.length === 0 ? (
          <p className="text-center text-sm py-10 rounded-2xl border border-dashed" style={{ color: theme.body, borderColor: theme.cardBorder }}>
            写メ日記はまだありません
          </p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-[3px] sm:gap-3">
            {diaries.map((d) => (
              <CardLink key={d.id} href={`/diary/${d.id}`} className="group bg-white border border-slate-100 shadow-sm overflow-hidden hover:shadow-md transition-shadow">
                <div className="aspect-square bg-slate-100 relative">
                  {/* ★ 第1401便: 写真の無い日記は、プロフィール写真を出す（駅ちかと同じ見せ方。くわしくは diary/DiaryListBody.tsx） */}
                  {(d.image || therapistImage) ? (
                    <DiaryThumb src={(d.image || therapistImage) as string} alt={d.title || therapistName} className={`w-full h-full object-cover group-hover:scale-105 transition-transform duration-300${d.image ? '' : ' object-top'}`} />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-pink-300 to-rose-400 text-white font-bold text-2xl">
                      {therapistName.charAt(0)}
                    </div>
                  )}
                  {/* スマホのみ：画像内オーバーレイ（下部スクリム＋白文字）。sm以上は非表示。 */}
                  <div className="sm:hidden absolute inset-x-0 bottom-0 px-2 pt-6 pb-2 bg-gradient-to-t from-black/70 via-black/25 to-transparent">
                    <div className="flex items-start gap-1.5">
                      <DiaryTherapistAvatar src={therapistImage} name={therapistName} size={28} />
                      <div className="min-w-0 flex-1">
                        <p className="text-[10px] text-white/85" style={{ textShadow: '0 1px 2px rgba(0,0,0,0.6)' }}><DiaryDate iso={d.createdAt} /><DiaryNewBadge iso={d.createdAt} /></p>
                        {d.title && (
                          <h2 className="text-[11px] font-bold text-white line-clamp-2 mt-0.5 break-all" style={{ textShadow: '0 1px 2px rgba(0,0,0,0.6)' }}>
                            {d.title}
                          </h2>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
                {/* sm以上：従来どおり画像下にテキスト（スクリムなし）。スマホでは非表示。 */}
                <div className="p-2.5 hidden sm:block">
                  <div className="flex items-start gap-2">
                    <DiaryTherapistAvatar src={therapistImage} name={therapistName} size={32} />
                    <div className="min-w-0 flex-1">
                      <p style={{ fontSize: '11px', color: '#999' }}><DiaryDate iso={d.createdAt} /><DiaryNewBadge iso={d.createdAt} /></p>
                      {d.title && (
                        <h2
                          className="text-sm font-bold line-clamp-2 mt-0.5 break-all"
                          style={{
                            background: 'linear-gradient(to right, #ec4899, #f97316)',
                            WebkitBackgroundClip: 'text',
                            backgroundClip: 'text',
                            WebkitTextFillColor: 'transparent',
                            color: 'transparent',
                          }}
                        >
                          {d.title}
                        </h2>
                      )}
                    </div>
                  </div>
                </div>
              </CardLink>
            ))}
          </div>
        )}

        <DiaryPagination basePath={`/therapist/${id}/diary`} page={page} totalPages={totalPages} pathMode />
      </main>

      {/* ★ 第1627便: 店舗詳細と同じ画面下の追従バナー（ネット予約・電話をする・LINE予約）。無料掲載の店舗は出さない */}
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
