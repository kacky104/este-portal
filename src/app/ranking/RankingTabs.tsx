'use client';

import { useEffect, useLayoutEffect, useState, type CSSProperties } from 'react';
import { CardLink } from '@/components/CardLink';
import Image from 'next/image';
import { Logo } from '@/app/components/Logo';
import { SavedSalonsMenu } from '@/app/components/SavedSalonsMenu';
import { AccountMenu } from '@/app/components/AccountMenu';
import { HamburgerMenu } from '@/app/components/HamburgerMenu';
import { VipLetterIcon } from '@/app/components/VipLetterIcon';
import { Breadcrumb } from '@/app/components/Breadcrumb';
import RankingTopShowcase from './RankingTopShowcase';
import { getTheme, breadcrumbCurrentColor, type SalonTheme } from '@/app/lib/themes';
import type { SalonRankItem, TherapistRankItem, PrevRankMaps, ShowcaseSalonData } from '@/app/lib/ranking';
import { RankDelta } from './RankDelta';
import { RankingHeading } from './RankingHeading';
import { RankingTherapistShowcase } from './RankingTherapistShowcase';
import { SiteNoticeBanner } from '@/app/components/SiteNoticeBanner';
import { AdBanner } from '@/app/components/AdBanner';
import type { AdBanner as AdBannerData } from '@/app/lib/adBanners';
import { SiteFooter } from '@/app/components/SiteFooter';

// タブごとのテーマ（サロン詳細と同じテーマ定義を流用）：総合=ホワイト / 店舗=ブラック / セラピスト=ピンク。
const TAB_THEME = { overall: 'white', salon: 'black', therapist: 'pink' } as const;
type TabKey = keyof typeof TAB_THEME;
const TAB_KEYS = ['overall', 'salon', 'therapist'] as const;
/** 最初に開くタブ（第2023便・2026-11-14 から セラピスト） */
const DEFAULT_TAB = 'therapist' as const;
// SSR/クライアントで挙動を合わせるレイアウト計測フック（AutoFitText と同流儀）。
const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function RankBadge({ rank, theme }: { rank: number; theme: SalonTheme }) {
  const medal =
    rank === 1
      ? { bg: 'linear-gradient(135deg,#F7C948,#E8A317)', ring: '#E8A317', text: '#5A3E00' }
      : rank === 2
      ? { bg: 'linear-gradient(135deg,#D7DEE5,#AEB8C2)', ring: '#AEB8C2', text: '#3A4450' }
      : rank === 3
      ? { bg: 'linear-gradient(135deg,#E7B98F,#CD8B54)', ring: '#CD8B54', text: '#5A3418' }
      : null;

  if (medal) {
    return (
      <span
        className="flex-shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-sm font-black shadow-sm"
        style={{ background: medal.bg, color: medal.text, border: `1px solid ${medal.ring}` }}
      >
        {rank}
      </span>
    );
  }
  return (
    <span
      className="flex-shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-sm font-black"
      style={{ background: theme.bg, color: theme.body, border: `1px solid ${theme.cardBorder}` }}
    >
      {rank}
    </span>
  );
}

function Chevron({ color }: { color: string }) {
  return (
    <svg
      width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={color}
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      className="flex-shrink-0 opacity-60"
      aria-hidden
    >
      <path d="M9 18l6-6-6-6" />
    </svg>
  );
}

function EmptyState({ theme }: { theme: SalonTheme }) {
  return (
    <div className="py-14 text-center text-sm" style={{ color: theme.body }}>
      今週のランキングはまだ集計中です。
      <br />
      アクセスが貯まると順位が表示されます。
    </div>
  );
}

export default function RankingTabs({
  overallRanking,
  salonRanking,
  therapistRanking,
  heroes,
  wallpapers,
  prevRanks,
  showcaseData,
  adBanners,
}: {
  overallRanking: SalonRankItem[];
  salonRanking: SalonRankItem[];
  therapistRanking: TherapistRankItem[];
  heroes: { overall: string | null; salon: string | null; therapist: string | null };
  wallpapers: Record<string, string>;
  prevRanks: PrevRankMaps;
  showcaseData: Record<number, ShowcaseSalonData>;
  adBanners: AdBannerData[];
}) {
  // ★ 第2023便（2026-11-14・カッキーさん）: 最初に開くタブを「セラピスト」に（以前は おすすめ）
  const [tab, setTab] = useState<TabKey>(DEFAULT_TAB);
  // ★ 第1576便（2026-10-20・カッキーさん・軽量化）: 一度でも開いたタブ。
  //   セラピストタブの豪華なカード（80人ぶん・約330KB）は、開くまで描かない。
  //   ★ ただし初期 HTML から 80 人のリンクが消えないように、開く前は【名前と店名だけの軽い一覧】（約10KB）を同じ場所に出す
  //     （2026-08-05 の「3タブとも常に DOM に描いてクローラに見せる」方針はそのまま）。
  const [visited, setVisited] = useState<ReadonlySet<TabKey>>(() => new Set<TabKey>(['overall']));
  const markVisited = (key: TabKey) => setVisited((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
  // リロード時に直前のタブを復元（URL ハッシュに保存。ISR を壊さないようクライアント側のみ）。
  useIsoLayoutEffect(() => {
    const h = window.location.hash.replace('#', '');
    if ((TAB_KEYS as readonly string[]).includes(h)) { setTab(h as TabKey); markVisited(h as TabKey); }
    // ★ 第2023便: ハッシュが無い＝最初のタブ（セラピスト）。豪華なカードは開いたあとに描く（初期 HTML は第1576便の軽い一覧のまま＝重くしない）
    else markVisited(DEFAULT_TAB);
  }, []);
  const changeTab = (key: TabKey) => {
    setTab(key);
    markVisited(key);
    try {
      const url = key === DEFAULT_TAB ? window.location.pathname + window.location.search : `#${key}`;
      window.history.replaceState(null, '', url);
    } catch {}
  };
  const theme = getTheme(TAB_THEME[tab]);
  const heroUrl = heroes[tab] ?? null; // タブ別ヒーロー画像

  const cardStyle = {
    background: theme.card,
    borderColor: theme.cardBorder,
  } as const;

  // テーマ壁紙（設定があれば）をテーマ色の半透明オーバーレイ越しに敷く。サロン詳細と同じ方式。
  const wallpaperUrl = wallpapers[theme.key] ?? null;
  const bgLayerStyle: CSSProperties = {
    backgroundColor: theme.bg,
    ...(wallpaperUrl
      ? {
          backgroundImage: `linear-gradient(${theme.bg}D9, ${theme.bg}D9), url(${wallpaperUrl})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
        }
      : {}),
  };

  return (
    <div className="min-h-screen transition-colors duration-300" style={{ color: theme.text }}>
      {/* テーマ背景（壁紙＋オーバーレイ）を全面に固定配置。コンテンツはこの上に重なる。 */}
      <div className="fixed inset-0 -z-10 transition-colors duration-300" style={bgLayerStyle} aria-hidden />

      {/* ─── Header（テーマに関わらず白のバー） ─── */}
      <header className="sticky top-0 z-50 bg-white/90 backdrop-blur-md border-b border-slate-200 shadow-sm">
        <div className="max-w-5xl mx-auto px-2 h-14 flex items-center justify-between">
          <Logo />
          <div className="flex items-center gap-2 sm:gap-2.5">
            <SavedSalonsMenu />
            <VipLetterIcon />
            
            <AccountMenu /><HamburgerMenu />
          </div>
        </div>
      </header>
      <SiteNoticeBanner />

      <main className="pb-10">
        {/* ページ見出し（h1）。従来 h1 が無かった（最上位が各タブの h2）ためSEO用に追加（2026-08-05）。
            視覚デザインは変えない方針で sr-only（スクリーンリーダー・クローラのみが読む）。 */}
        <h1 className="sr-only">福岡のメンズエステ人気ランキング【フクエス】</h1>
        {/* パンくず（テーマ連動の文字色） */}
        <div className="max-w-3xl mx-auto px-4 pt-10">
          <Breadcrumb current="福岡のメンズエステ人気ランキング" currentColor={breadcrumbCurrentColor(theme.key)} />
        </div>

        {/* ヒーロー画像（タブ別）：幅いっぱい（ビューポート端まで） */}
        {heroUrl && (
          // スマホは全幅（端まで）、PCはコンテンツ幅に収めて角丸に（大きくなりすぎ防止）。
          <div className="mb-6 sm:max-w-3xl sm:mx-auto sm:px-4">
            {/* LCP画像なので next/image ＋ priority（2026-08-05）。比率は実画像に従う（h-auto） */}
            <Image
              src={heroUrl}
              alt="福岡メンズエステ人気ランキング"
              width={1200}
              height={400}
              priority
              sizes="(min-width: 768px) 768px, 100vw"
              className="block w-full h-auto sm:rounded-2xl sm:shadow-sm"
            />
          </div>
        )}

        <div className="max-w-3xl mx-auto px-4">
          {/* タブ（総合 / 店舗 / セラピスト）。角なし・隙間なしのセグメント。スマホは幅いっぱい。 */}
          <div className="flex sm:justify-center mb-5">
            <div className="flex w-full sm:w-auto">
              {([
                // ★ 第2022便（2026-11-14・カッキーさん）: 並びを左から セラピスト・おすすめ・店舗 に（最初に開くタブはおすすめのまま）
                ['therapist', 'セラピスト'],
                ['overall', 'おすすめ'], // ★ 第500便: 総合→おすすめ（中身の key は overall のまま）
                ['salon', '店舗'],
              ] as const).map(([key, label], i) => {
                const selected = tab === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => changeTab(key)}
                    aria-pressed={selected}
                    className={`flex-1 sm:flex-none flex items-center justify-center px-2 sm:px-10 py-2.5 border text-sm font-bold transition-colors ${
                      i > 0 ? '-ml-px' : ''
                    } ${selected ? 'relative z-10' : ''}`}
                    style={
                      selected
                        ? { background: `${theme.heading}1A`, color: theme.heading, borderColor: theme.heading }
                        : { background: theme.card, color: theme.body, borderColor: theme.cardBorder }
                    }
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* ── 総合：1位は所属セラピストを並べた豪華ショーケース、2位以降は通常リスト ──
              3タブとも常にDOMへ描画し、非アクティブ側は hidden で隠す（JobDetailTabs と同方式。2026-08-05）。
              従来の {tab === 'x' && ...} 方式は初期HTMLに「総合」しか含まれず、店舗・セラピスト
              ランキングのリンク群がクローラから見えなかった。 */}
          <div className={tab === 'overall' ? '' : 'hidden'}>
            <>
              <RankingHeading
                title="おすすめランキング TOP10"
                description={<>お客様への情報発信や顧客満足度で決まる<br />福岡のメンズエステ店舗の人気おすすめランキングです</>}
                bodyColor={theme.body}
              />
              {/* 細い広告バナー（公開中からランダム1枚・ページを開くたびに入れ替わり） */}
              <AdBanner banners={adBanners} />
              {overallRanking.length === 0 ? (
                <div className="rounded-3xl border shadow-sm overflow-hidden transition-colors duration-300" style={cardStyle}>
                  <EmptyState theme={theme} />
                </div>
              ) : (
                overallRanking.map((s) => (
                  <RankingTopShowcase
                    key={s.id}
                    rank={s.rank}
                    salonId={s.id}
                    salonName={s.name}
                    area={s.area}
                    area2={s.area2}
                    dispatchType={s.dispatchType}
                    prevRank={prevRanks.overall[String(s.id)]}
                    data={showcaseData[s.id] ?? { therapists: [], catchphrase: '', price: '', hours: '', closedDays: '', image: '' }}
                    theme={theme}
                    variant="overall"
                    medalWallpaperUrl={wallpapers[s.rank === 1 ? 'gold' : s.rank === 2 ? 'silver' : s.rank === 3 ? 'yellow' : s.rank <= 6 ? 'purple' : 'green'] ?? null}
                  />
                ))
              )}
            </>
          </div>

          {/* ── 店舗 ── */}
          <div className={tab === 'salon' ? '' : 'hidden'}>
            <>
              <RankingHeading
                title="店舗ランキング TOP10"
                description={<>店舗ページへの週間アクセスによる<br className="sm:hidden" />福岡のメンズエステ店舗の人気ランキングです</>}
                bodyColor={theme.body}
              />
              {/* 細い広告バナー（公開中からランダム1枚・ページを開くたびに入れ替わり） */}
              <AdBanner banners={adBanners} />
              {salonRanking.length === 0 ? (
                <div className="rounded-3xl border shadow-sm overflow-hidden transition-colors duration-300" style={cardStyle}>
                  <EmptyState theme={theme} />
                </div>
              ) : (
                salonRanking.map((s) => (
                  <RankingTopShowcase
                    key={s.id}
                    rank={s.rank}
                    salonId={s.id}
                    salonName={s.name}
                    area={s.area}
                    area2={s.area2}
                    dispatchType={s.dispatchType}
                    prevRank={prevRanks.salon[String(s.id)]}
                    data={showcaseData[s.id] ?? { therapists: [], catchphrase: '', price: '', hours: '', closedDays: '', image: '' }}
                    theme={theme}
                    variant="salon"
                  />
                ))
              )}
            </>
          </div>

          {/* ── セラピスト ── */}
          <div className={tab === 'therapist' ? '' : 'hidden'}>
            <>
              <RankingHeading
                title="セラピストランキング TOP200"
                description={<>セラピスト個別・fukuXページへの週間アクセスによる<br className="sm:hidden" />福岡のメンズエステ人気セラピストランキングです</>}
                bodyColor={theme.body}
              />
              {/* 細い広告バナー（公開中からランダム1枚・ページを開くたびに入れ替わり） */}
              <AdBanner banners={adBanners} />
              {therapistRanking.length === 0 ? (
                <div className="rounded-3xl border shadow-sm overflow-hidden transition-colors duration-300" style={cardStyle}>
                  <EmptyState theme={theme} />
                </div>
              ) : !visited.has('therapist') ? (
                // ★ 第1576便: まだ開いていないあいだの軽い一覧（タブを押すと下の豪華なカードに置き換わる）
                <div className="rounded-3xl border shadow-sm overflow-hidden" style={cardStyle}>
                  <ol className="divide-y" style={{ borderColor: theme.cardBorder }}>
                    {therapistRanking.map((t) => (
                      <li key={t.id}>
                        <CardLink href={`/therapist/${t.id}`} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                          <span className="w-8 flex-shrink-0 font-black" style={{ color: theme.heading }}>{t.rank}</span>
                          <span className="min-w-0 flex-1 truncate font-bold" style={{ color: theme.heading }}>{t.name || '—'}</span>
                          {t.salonName && <span className="min-w-0 truncate text-[11px]" style={{ color: theme.body }}>{t.salonName}</span>}
                        </CardLink>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : (
                <>
                  {/* ── PC（lg以上）だけの多列レイアウト（2026-08-20 第25便・オーナー選択の案A-2）──
                       それまでPCもスマホの1列レイアウトのままで、本文768px＝画面の約38%しか
                       使えず、ページ全長も1万px超だった（実測）。lg以上では
                       ・リスト全体を本文の枠から食み出させて min(1150px, 100vw-32px) に広げ、
                       ・4位以降を段階的な多列グリッドにする（4〜10位=2列 / 11〜30位=3列 / 31〜40位=2列）。
                       実測でページ全長 10,462px → 4,279px（59%短縮・ダミー40件）。

                       ★ スマホ〜タブレット（lg未満）は【1pxも変えない】。全て lg: 接頭辞。
                         グリッドのラッパーは lg 未満ではただの <div>（display:block）で、
                         カード自身の mb-* がそのまま縦の間隔になる＝従来と同一の描画。
                       ★ グリッドは gap-x のみ（縦の間隔はカードの mb-* に任せる）。
                         gap-y を足すと mb と二重になって段間が開きすぎる。
                       ★ items-start は必須。外すと grid の stretch で背の低いカードの
                         グラデーション枠だけが伸び、白い中身との間に隙間が出る。
                       ★ はみ出しラッパーの作り: lg:relative + left-1/2 + -translate-x-1/2 で
                         【画面中央】に据える（親 max-w-3xl の中央ではない）。
                         幅の -32px はスクロールバーと左右余白ぶん。100vw をそのまま使うと
                         Windows のスクロールバー幅で横スクロールが出る（禁則・第19便と同じ話）。
                       ★ 見出し・広告バナー・41位以降のリストは従来の768pxのまま
                         （リスト化された41位以降まで広げると1行が間延びする）。 */}
                  <div className="lg:relative lg:left-1/2 lg:-translate-x-1/2 lg:w-[min(1150px,calc(100vw-32px))]">
                    {/* ★★ 第912便（2026-09-27・カッキーさん）: TOP50 → TOP150。カードの段を1段ずつ下へ広げた。
                         1〜10位＝大（旧1〜3位）／11〜30位＝compact（旧4〜10位）／31〜50位＝mini（旧11〜20位）／
                         51〜70位＝micro（旧21〜30位）／71〜100位＝nano（旧31〜40位）／101〜150位＝リスト（旧41〜50位）。
                         ★ 第1070便（2026-10-01・カッキーさん）: TOP200 へ。151〜200位も101〜150位と同じリスト（slice(100) がそのまま受ける）。 */}
                    {([
                      [0, 10, ''],
                      [10, 30, 'lg:grid lg:grid-cols-2 lg:gap-x-3.5 lg:items-start'],
                      [30, 50, 'lg:grid lg:grid-cols-3 lg:gap-x-3.5 lg:items-start'],
                      [50, 70, 'lg:grid lg:grid-cols-3 lg:gap-x-3.5 lg:items-start'],
                      // ★★ 31〜40位は3列（2026-09-09・カッキーさんの指示）。
                      //   ★ 2列だと1枚あたりの幅が広く、21〜30位（3列）より【下の順位の方が大きい】
                      //     という逆転が起きていた。★ 右側に空白も残っていた。
                      //   ★ 3列にすると 1枚 ≒ 373px・高さ ≒ 70px で、21〜30位（≒93px）より確実に小さくなる。
                      [70, 100, 'lg:grid lg:grid-cols-3 lg:gap-x-3.5 lg:items-start'],
                    ] as const).map(([from, to, gridCls]) => {
                      const group = therapistRanking.slice(0, 100).slice(from, to);
                      if (group.length === 0) return null;
                      // ★ 1〜10位の地に敷く壁紙（2026-09-09・カッキーさん）。
                      //   1位=ゴールド / 2位=シルバー / 3位=イエロー / 4〜6位=パープル / 7〜10位=グリーン。
                      //   ★ 11位以降はこの色を渡しても中で使われない（白のまま）。★ 未登録の色は null＝白のまま。
                      const cards = group.map((t) => (
                        <RankingTherapistShowcase
                          key={t.id}
                          rank={t.rank}
                          compact={t.rank >= 11 && t.rank <= 30}
                          mini={t.rank >= 31}
                          micro={t.rank >= 51}
                          nano={t.rank >= 71}
                          id={t.id}
                          name={t.name}
                          salonName={t.salonName}
                          area={t.area}
                          profileImageUrl={t.profileImageUrl}
                          bodyType={t.bodyType}
                          featureBadges={t.featureBadges}
                          catchphrase={t.catchphrase}
                          isAvailableNow={t.isAvailableNow}
                          availableUntil={t.availableUntil}
                          isAvailableNowCast={t.isAvailableNowCast}
                          availableUntilCast={t.availableUntilCast}
                          isAvailableNowImport={t.isAvailableNowImport}
                          availableUntilImport={t.availableUntilImport}
                          todayIsActive={t.todayIsActive}
                          todayStart={t.todayStart}
                          todayEnd={t.todayEnd}
                          hasFukuX={t.hasFukuX}
                          prevRank={prevRanks.therapist[String(t.id)]}
                          theme={theme}
                          medalWallpaperUrl={wallpapers[t.rank === 1 ? 'gold' : t.rank === 2 ? 'silver' : t.rank === 3 ? 'yellow' : t.rank <= 6 ? 'purple' : 'green'] ?? null}
                        />
                      ));
                      // 1〜3位はラッパーなし（従来どおり縦積み・lgでは写真だけ細くなる）
                      return gridCls === '' ? (
                        <div key={from}>{cards}</div>
                      ) : (
                        <div key={from} className={gridCls}>{cards}</div>
                      );
                    })}
                  </div>
                  {therapistRanking.length > 100 && (
                    // ★ 第913便: PC（lg以上）は上のカードと同じ幅に広げて3列（スマホは今までどおり1列）。
                    //   ★ 区切り線は li の下と右。3列目の右は消す。★ 最後の行の下線は ul の -mb-px で枠の下に隠す。
                    <div className="lg:relative lg:left-1/2 lg:-translate-x-1/2 lg:w-[min(1150px,calc(100vw-32px))]">
                    <div className="rounded-3xl border shadow-sm overflow-hidden transition-colors duration-300" style={cardStyle}>
                      <ul className="lg:grid lg:grid-cols-3 lg:-mb-px">
                        {therapistRanking.slice(100).map((t) => (
                          <li
                            key={t.id}
                            className="border-b last:border-b-0 lg:border-r lg:last:border-b lg:[&:nth-child(3n)]:border-r-0"
                            style={{ borderColor: theme.cardBorder }}
                          >
                            <CardLink
                              href={`/therapist/${t.id}`}
                              className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-pink-500/10"
                            >
                              <span className="flex-shrink-0 w-11 h-11 rounded-full overflow-hidden bg-slate-100 relative">
                                {t.profileImageUrl ? (
                                  <Image src={t.profileImageUrl} alt={t.name} width={44} height={44} className="absolute inset-0 w-full h-full object-cover" />
                                ) : (
                                  <span className="absolute inset-0 flex items-center justify-center text-slate-300 font-bold">
                                    {t.name.charAt(0) || '—'}
                                  </span>
                                )}
                              </span>
                              <RankBadge rank={t.rank} theme={theme} />
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1 min-w-0">
                                  <span className="block text-sm font-bold truncate" style={{ color: theme.heading }}>{t.name || '—'}</span>
                                  {t.hasFukuX && (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src="/fukux-mark.png" alt="fukuXアカウントあり" title="fukuXアカウントあり" className="w-3.5 h-3.5 flex-shrink-0" />
                                  )}
                                </span>
                                {t.salonName && (
                                  <span className="block text-[11px] truncate" style={{ color: theme.body }}>{t.salonName}</span>
                                )}
                              </span>
                              <RankDelta current={t.rank} prev={prevRanks.therapist[String(t.id)]} />
                              <Chevron color={theme.body} />
                            </CardLink>
                          </li>
                        ))}
                      </ul>
                    </div>
                    </div>
                  )}
                </>
              )}
            </>
          </div>


          {/* ルックバナー（ページ下部・3タブ共通）。各タブ上部の枠とは独立にランダム抽選。 */}
          <AdBanner banners={adBanners} />
        </div>
      </main>

      {/* ─── Footer ─── */}
      <SiteFooter inner="max-w-5xl" />
    </div>
  );
}
