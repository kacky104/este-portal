'use client';

import { useEffect, useState, useCallback, type ReactNode } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { createClient } from '@/app/lib/supabase/client';
import { TimeRangePicker } from '@/components/TimeRangePicker';
import HeaderSliderManager from '@/app/components/HeaderSliderManager';
import FeaturedSalonsManager from '@/app/components/FeaturedSalonsManager';
import CardBoostManager from '@/app/components/CardBoostManager';
import RecommendedSalonBannerManager from '@/app/components/RecommendedSalonBannerManager';
import OptionBannerManager from '@/app/components/OptionBannerManager';
import TherapistPickupBannerManager from '@/app/components/TherapistPickupBannerManager';
import AdBannerManager from '@/app/components/AdBannerManager';
import SalonEditModal, { type SalonForEdit } from '@/app/components/SalonEditModal';
import { listActiveOpsStops } from '@/app/actions/opsStopAdmin';
import ThemeWallpaperManager from '@/app/components/ThemeWallpaperManager';
import TherapistPlaceholderManager from '@/app/components/TherapistPlaceholderManager';
import SalonIntakeManager from '@/app/components/SalonIntakeManager';
import { HpDemoManager } from '@/app/components/HpDemoManager';
import { HpSitesManager } from '@/app/components/HpSitesManager';
import OwnerContactManager from '@/app/components/OwnerContactManager';
import ImportSourceManager from '@/app/components/ImportSourceManager';
import CrmGroupManager from '@/app/components/CrmGroupManager';
import CrmRoomShareManager from '@/app/components/CrmRoomShareManager';
import OpsStaffManager from '@/app/components/OpsStaffManager';
import CrmCtiManager from '@/app/components/CrmCtiManager';
import EsutamaOptionsAdmin from '@/app/components/EsutamaOptionsAdmin';
import AdminJobsManager from '@/app/components/AdminJobsManager';
import FeaturedJobsManager from '@/app/components/FeaturedJobsManager';
import JobBoostManager from '@/app/components/JobBoostManager';
import AreaBannerManager from '@/app/components/AreaBannerManager';
import AreaIconManager from '@/app/components/AreaIconManager';
import FeatureIconManager from '@/app/components/FeatureIconManager';
import AdminDocumentsManager from '@/app/components/AdminDocumentsManager';
import AdminImagesManager from '@/app/components/AdminImagesManager';
import RankingHandicapManager from '@/app/components/RankingHandicapManager';
import PageHeroManager from '@/app/components/PageHeroManager';
import ReviewCampaignManager from '@/app/components/ReviewCampaignManager';
import { JOBS_PAGE_HERO_KEYS } from '@/app/lib/pageHero';
import ListingInquiryManager from '@/app/components/ListingInquiryManager';
import HpInquiryManager from '@/app/components/HpInquiryManager';
import EmailEventManager from '@/app/components/EmailEventManager';
import WorkMatchManager from '@/app/components/WorkMatchManager';
import WorkAppStats from '@/app/components/WorkAppStats';
import FreeSalonListingsManager from '@/app/components/FreeSalonListingsManager';
import SalonsListEditor from '@/app/components/SalonsListEditor';
import SalonStatsManager from '@/app/components/SalonStatsManager';
import SalonMonthlyReport from '@/app/components/SalonMonthlyReport';
import { adminGenerateOwnerLoginLink } from '@/app/actions/adminOwner';
import { useToast } from '@/app/components/useToast';
import { ADMIN_UUID } from '@/app/lib/admin';
import { areaLabel } from '@/app/lib/areaLabel';
import { AREA_ORDER } from '@/app/lib/areas';
import { revalidateTopAndAreas, revalidateSalon } from '@/app/lib/revalidateTop';
import { SiteNoticeBanner } from '@/app/components/SiteNoticeBanner';
import { AdminNavList } from './AdminSidebar';
import { adminPendingReviewCount } from '@/app/actions/adminBadges';
import { ADMIN_DEFAULT_SECTION, adminTabOf, adminSectionFromSearch } from './adminNav';

const supabase = createClient();

type Salon = {
  id:          number;
  name:        string | null;
  area:        string | null;
  area2:       string | null;
  price:       string | null;
  rating:      number | null;
  owner_id:    string | null;
  hours:       string | null;
  phone:       string | null;
  // 郵便番号。求人ページの JobPosting 構造化データ（jobLocation.address.postalCode）専用。
  postal_code: string | null;
  address:     string | null;
  access:      string | null;
  closed_days: string | null;
  show_on_top: boolean | null;
  dispatch_type: 'none' | 'available' | 'only' | null;
  jobs_enabled: boolean | null;
  is_hidden: boolean | null;
  booking_email: string | null;
  listing_plan: 'standard' | 'free' | null; // 掲載プラン（第368便）
  plan_tier: 'A' | 'B' | null; // 有料掲載のAプラン／Bプラン（第2129便）
  catchphrase: string | null; // 無料掲載枠のカード用の一言（第368便）
  official_url: string | null; // 公式ホームページURL（第914便）
  crm_until: string | null; // フクエスCRM（有料）の利用期限（2026-09-19）
};

// ★ 第2129便: 掲載店舗一覧に出す、Aプラン／Bプランの札。
function PlanTierBadge({ tier }: { tier: 'A' | 'B' | null }) {
  const b = tier === 'B';
  return (
    <span className={`ml-1.5 align-middle text-[10px] px-2 py-0.5 rounded-full border font-bold ${b ? 'bg-slate-100 text-slate-600 border-slate-200' : 'bg-amber-100 text-amber-700 border-amber-200'}`}>
      {b ? 'B' : 'A'}
    </span>
  );
}

type AuthState = 'loading' | 'forbidden' | 'authorized';

// ★ 第1539便: 赤いバッジにする項目（メール配信トラブル＝予約の取りこぼし。ほかの要対応はピンク）。
const NAV_RED_BADGES: ReadonlySet<string> = new Set(['email-events']);

// ★ 第1539便（2026-10-17）: アコーディオンをやめて「サイドバーで選んだ1つだけを出す」パネルに。
//   ★ 呼び出し側（38か所）の形はそのまま: expanded に入っている id（＝選んでいる項目）だけを見せる。onToggle は使わない。
//   ★ 中身は今までどおり常にマウントしたまま（選んでいない項目は display:none）＝入力中の state が消えない・件数バッジの通知も届く。
/** ★ 第2125便: サイドバーの件数バッジを出す項目（中の Manager が件数を親へ知らせる）は、開く前から作っておく */
const ALWAYS_MOUNTED: ReadonlySet<string> = new Set([
  'listing-inquiries', 'email-events', 'hp-inquiries', 'work-match-entries', 'jobs-manage', 'owner-contact',
]);

function AccordionSection({
  id,
  title,
  meta,
  expanded,
  children,
}: {
  id: string;
  title: string;
  meta?: ReactNode;
  expanded: Set<string>;
  onToggle: (key: string) => void;
  children: ReactNode;
}) {
  const isOpen = expanded.has(id);
  // ★★ 第2125便（カッキーさん）: 開いた項目だけ中身を作る（前は40項目すべてを最初に作り、それぞれがデータを取りに行っていた）。
  //   一度開いた項目は、ほかへ移っても作ったまま（入力途中のものや読み込んだ一覧を捨てない）。
  //   サイドバーの件数バッジを出す項目（ALWAYS_MOUNTED）だけは、今までどおり最初から作る。
  const [mounted, setMounted] = useState(isOpen || ALWAYS_MOUNTED.has(id));
  if (isOpen && !mounted) setMounted(true);
  return (
    <section id={`admin-${id}`} className={isOpen ? '' : 'hidden'} aria-hidden={!isOpen}>
      <div className="flex items-center gap-2 flex-wrap mb-4">
        <h2 className="text-lg font-black text-slate-800">{title}</h2>
        {meta}
      </div>
      {mounted ? children : null}
    </section>
  );
}

const EMPTY_FORM = {
  name: '',
  area: '博多・天神・中洲',
  price: '',
  hours: '',
  phone: '',
  postal_code: '',
  address: '',
  access: '',
  closed_days: '',
  owner_id: '',
  catchphrase: '', // 無料掲載枠のカード用の一言（第368便・27文字まで）
};

export default function AdminDashboard() {
  const router = useRouter();
  const [authState, setAuthState] = useState<AuthState>('loading');
  const [salons, setSalons] = useState<Salon[]>([]);
  // ★ 第2217便: 運営が利用を止めている店（掲載店舗一覧に札を出す）。読めなくても一覧は出す
  const [stoppedIds, setStoppedIds] = useState<ReadonlyMap<number, 'ops' | 'ended'>>(new Map());
  const [fetchError, setFetchError] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');
  // area とは独立した別軸のフラグ（文字列フォームとは別 state で型安全に管理）。
  const [showOnTop, setShowOnTop] = useState(true);
  const [isFreeListing, setIsFreeListing] = useState(false); // 無料掲載枠として登録するか（第368便）
  const [dispatchType, setDispatchType] = useState<'none' | 'available' | 'only'>('none');
  const [editingSalon, setEditingSalon] = useState<SalonForEdit | null>(null);
  const [hidingId, setHidingId] = useState<number | null>(null);
  const [impersonatingId, setImpersonatingId] = useState<number | null>(null); // オーナーログインリンク発行中のサロンID
  // タブ（本体/求人）とアコーディオン開閉。タブはURLクエリ ?tab= と同期（リロード・ブックマークで維持）。
  // ★ 第1539便: タブ＋アコーディオン → サイドバーで1項目を選ぶ形に。URL は /admin?s=<id>（前の ?tab= も読む）。
  //   ★ 既定は使用頻度の高い「掲載店舗一覧」。activeTab（中身の入れ物の出し分け）は選んだ項目から決まる。
  // ★ 初期値は URL から（?s=・前の ?tab=）。★ サーバー側では既定値。最初の描画は「確認中」の画面で項目を使わないので、ずれは出ない。
  const [selectedSection, setSelectedSection] = useState<string>(() =>
    typeof window === 'undefined' ? ADMIN_DEFAULT_SECTION : adminSectionFromSearch(window.location.search));
  const activeTab = adminTabOf(selectedSection) ?? 'salon';
  const expandedSections = new Set([selectedSection]);
  // スマホのドロワー（三本線）。
  const [drawerOpen, setDrawerOpen] = useState(false);
  // 求人タブのバッジ用（AdminJobsManager が読み込み時に求人件数・新規応募合計を通知）。
  const [jobStats, setJobStats] = useState<{ total: number; newCount: number }>({ total: 0, newCount: 0 });
  // 求職マッチングの未対応エントリー件数（WorkMatchManager が読み込み/更新時に通知）。
  // 求人タブのバッジ（新規応募との合算）とアコーディオン見出しの「未対応n件」に使う。
  const [matchOpenCount, setMatchOpenCount] = useState(0);
  // 公式HP制作のお申し込み（hp_inquiries）の未対応件数。
  // 「公式HP」タブのチップと、アコーディオン見出しのバッジの両方に使う（HpInquiryManager が通知）。
  const [hpInquiryOpenCount, setHpInquiryOpenCount] = useState(0);
  // メール配信トラブル（email_events）の未対応件数。
  // 「店舗管理」タブのチップと、アコーディオン見出しのバッジの両方に使う（EmailEventManager が通知）。
  // ★ ここに数字が出る＝どこかの店に予約通知が届いていない、という意味。最優先で見る。
  const [emailTroubleOpenCount, setEmailTroubleOpenCount] = useState(0);
  // 掲載お問い合わせ（listing_inquiries）の未対応件数。
  // 「店舗管理」タブのチップと、アコーディオン見出しのバッジの両方に使う（ListingInquiryManager が通知・2026-08-19 第24便）。
  const [listingInquiryOpenCount, setListingInquiryOpenCount] = useState(0);
  // ★ 第1543便: オーナーからのお問い合わせ（owner_inquiries）の未対応件数（OwnerContactManager が通知）。
  const [ownerInquiryOpenCount, setOwnerInquiryOpenCount] = useState(0);
  // ★ 第1543便: 口コミの承認待ち（/moderation で審査）。サーバーで数える（RLS で見えないため）。開いた時と、画面に戻った時に数え直す。
  const [pendingReviewCount, setPendingReviewCount] = useState(0);
  // 掲載店舗一覧の表示/非表示サブタブ（is_hidden で分割）。永続化しないクライアントstateのみ。
  const [salonListTab, setSalonListTab] = useState<'visible' | 'hidden'>('visible');
  // ★ 第1710便: 「無料掲載」セクションのタブ（無料テキスト掲載／店舗＝salons テーブルを /salons の項目だけ編集）。
  const [salonsListingTab, setSalonsListingTab] = useState<'free' | 'salons'>('free');

  // トーストは共通フックで一元管理（タイマー直書きは連続表示・unmount後setStateのバグ源）。
  const { toast, showToast } = useToast();

  // サイドバーで項目を選ぶ。★ 履歴を汚さない replace（同じルートなので再マウントされない）。
  const selectSection = (id: string) => {
    setSelectedSection(id);
    setDrawerOpen(false);
    router.replace(`/admin?s=${id}`, { scroll: false });
    window.scrollTo({ top: 0 });
  };
  // 呼び出し側（AccordionSection の onToggle）の形を残すため。★ 使われない。
  const toggleSection = selectSection;

  // ★ 第1543便: 口コミの承認待ちの件数（開いた時・タブに戻った時）。★ 運営としてログインしているときだけ（サーバー側でも確かめる）。
  useEffect(() => {
    if (authState !== 'authorized') return;
    let alive = true;
    const load = () => {
      void adminPendingReviewCount().then((r) => { if (alive && r.ok) setPendingReviewCount(r.count); });
    };
    load();
    const onVis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { alive = false; document.removeEventListener('visibilitychange', onVis); };
  }, [authState]);

  // ★ 第2217便: 止めている店の札。読めないとき・表がまだ無いときは、札なしで一覧を出す
  const fetchStops = useCallback(async () => {
    try {
      const r = await listActiveOpsStops();
      if (r.ok) setStoppedIds(new Map(r.data.map((x) => [x.salonId, x.level])));
    } catch { /* 一覧は止めない */ }
  }, []);

  const fetchSalons = useCallback(async () => {
    void fetchStops();
    const { data, error } = await supabase
      .from('salons')
      .select('id, name, area, area2, price, rating, owner_id, hours, phone, postal_code, address, access, closed_days, show_on_top, dispatch_type, jobs_enabled, is_hidden, booking_email, listing_plan, plan_tier, catchphrase, official_url, crm_until')
      .order('id', { ascending: true });
    if (error) {
      setFetchError('店舗データの取得に失敗しました');
    } else {
      setFetchError('');
      setSalons(data ?? []);
    }
  }, [fetchStops]);

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push('/login?redirectTo=' + encodeURIComponent(window.location.pathname)); return; }
      if (user.id !== ADMIN_UUID) { setAuthState('forbidden'); return; }
      setAuthState('authorized');
      await fetchSalons();
    })();
  }, [router, fetchSalons]);

  // ★ 第1539便: サイドバーの件数バッジ（項目 id → 数）。★ 数は各 Manager が通知する（中身は非表示でもマウントしたまま）。
  const navBadges: Record<string, number> = {
    'listing-inquiries': listingInquiryOpenCount,
    'email-events': emailTroubleOpenCount,
    'hp-inquiries': hpInquiryOpenCount,
    'work-match-entries': matchOpenCount,
    'jobs-manage': jobStats.newCount,
    'owner-contact': ownerInquiryOpenCount,
    // ★ 別画面のリンクは href をキーにする（サイドバー下の「ほかの画面」）
    '/moderation': pendingReviewCount,
  };
  const navBadgeTotal = Object.values(navBadges).reduce((a, n) => a + n, 0);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    router.push('/login');
  };

  // 掲載サロンの非表示トグル（削除ではない・即復帰可）。
  // 非表示にすると公開側（一覧・検索・詳細・所属セラピスト・写メ日記）から見えなくなる。
  // オーナー本人・運営は引き続き閲覧/編集できる（salons RLS）。
  // 「オーナーとしてログイン」：対象オーナーの一時ログインリンクを発行してクリップボードへコピー。
  // 必ずシークレットウィンドウで開く運用（同じブラウザだと管理者ログインがオーナーに置き換わるため）。
  const handleOwnerLogin = async (salon: Salon) => {
    if (!salon.owner_id) return;
    if (!window.confirm(
      `「${salon.name ?? ''}」のオーナーとしてログインするリンクを発行します。\n\n` +
      '⚠ リンクは必ずシークレットウィンドウで開いてください。\n' +
      '（同じブラウザで開くと管理者ログインがオーナーログインに置き換わります）\n' +
      '※ リンクは1回限り・短時間で失効します。操作はオーナー本人の操作として記録されます。'
    )) return;
    setImpersonatingId(salon.id);
    const res = await adminGenerateOwnerLoginLink(salon.owner_id);
    setImpersonatingId(null);
    if (!res.ok) { showToast(res.error); return; }
    try {
      await navigator.clipboard.writeText(res.link);
      showToast('ログインリンクをコピーしました。シークレットウィンドウに貼り付けて開いてください');
    } catch {
      // クリップボードが使えない環境ではリンクを直接提示（手動コピー）。
      window.prompt('このリンクをシークレットウィンドウで開いてください（1回限り有効）', res.link);
    }
  };

  const handleToggleHidden = async (salon: Salon) => {
    const next = !salon.is_hidden;
    if (
      next &&
      !window.confirm(
        `「${salon.name ?? 'この店舗'}」を非表示にしますか？\n公開側（一覧・検索・詳細・所属セラピスト・写メ日記）から見えなくなります。\nデータは残り、いつでも表示に戻せます。`,
      )
    ) {
      return;
    }
    setHidingId(salon.id);
    const { error } = await supabase.from('salons').update({ is_hidden: next }).eq('id', salon.id);
    setHidingId(null);
    if (error) {
      showToast(`更新に失敗しました: ${error.message}`);
      return;
    }
    setSalons(prev => prev.map(s => (s.id === salon.id ? { ...s, is_hidden: next } : s)));
    // 公開側キャッシュ（トップ・地域・当該サロン詳細）を即時再検証して残像を防ぐ。
    revalidateTopAndAreas();
    revalidateSalon(salon.id, { diary: true }); // ★ 第2213便: 写メ日記の詳細（保存24時間）も消す
    showToast(next ? '非表示にしました' : '表示に戻しました');
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) { setAddError('店舗名は必須です'); return; }
    setAddError('');
    setAdding(true);

    const { error } = await supabase.from('salons').insert({
      name:              form.name.trim(),
      area:              form.area,
      price:             form.price.trim(),
      hours:             form.hours.trim(),
      phone:             form.phone.trim(),
      postal_code:       form.postal_code.trim(),
      address:           form.address.trim(),
      access:            form.access.trim(),
      closed_days:       form.closed_days.trim(),
      owner_id:          form.owner_id.trim() || null,
      show_on_top:       showOnTop,
      dispatch_type:     dispatchType,
      listing_plan:      isFreeListing ? 'free' : 'standard', // 無料掲載枠（第368便）
      catchphrase:       form.catchphrase.trim(),
      rating:            0,
      review_count:      0,
      courses:           [],
      tags:              [],
      description:       '',
      appeal:            '',
      therapist_count:   null,
      therapist_types:   null,
      therapist_profile: '',
      note:              '',
    });

    setAdding(false);

    if (error) {
      setAddError(`追加に失敗しました: ${error.message}`);
    } else {
      setForm(EMPTY_FORM);
      setShowOnTop(true);
      setIsFreeListing(false);
      setDispatchType('none');
      revalidateTopAndAreas(); // 新規サロンをトップ＋地域ページ（出張含む）に反映
      showToast('店舗を追加しました');
      await fetchSalons();
    }
  };

  const field = (label: string, key: keyof typeof EMPTY_FORM, placeholder = '', maxLength?: number) => (
    <div className="space-y-1">
      <label className="text-[11px] font-bold text-slate-400 block">{label}</label>
      <input
        type="text"
        placeholder={placeholder}
        value={form[key]}
        maxLength={maxLength}
        onChange={e => setForm(p => ({ ...p, [key]: e.target.value }))}
        className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200"
      />
    </div>
  );

  // 掲載店舗一覧を「表示中（is_hidden でない）／非表示（is_hidden）」で振り分け。
  // ★ 新規追加フォームのオーナーUUID重複チェック（2026-08-20 の事故対策）。
  //   同じ UUID が複数店に入ると、そのオーナーの /mypage が「店舗情報が見つかりません」になる。
  //   salons は非表示店舗も含む全件なので、これだけで漏れなく検出できる。
  const addOwnerUuidDupes = form.owner_id.trim()
    ? salons.filter(s => s.owner_id === form.owner_id.trim())
    : [];

  const visibleSalons = salons.filter(s => !s.is_hidden);
  const hiddenSalons = salons.filter(s => s.is_hidden);
  const listedSalons = salonListTab === 'hidden' ? hiddenSalons : visibleSalons;

  if (authState === 'loading') {
    return (
      <div className="min-h-screen bg-pink-50/30 flex items-center justify-center">
        <p className="text-slate-400 text-sm">読み込み中...</p>
      </div>
    );
  }

  if (authState === 'forbidden') {
    return (
      <div className="min-h-screen bg-pink-50/30 flex items-center justify-center p-4">
        <div className="bg-white rounded-3xl border border-rose-100 shadow-xl p-8 max-w-sm w-full text-center space-y-4">
          <span className="text-4xl">🚫</span>
          <h1 className="text-lg font-black text-slate-800">アクセス権限がありません</h1>
          <p className="text-xs text-slate-400 leading-relaxed">
            このページは管理者専用です。<br />
            権限のないアカウントでログインしています。
          </p>
          <button
            onClick={handleSignOut}
            className="w-full py-2.5 rounded-xl border border-slate-200 text-sm text-slate-500 hover:text-rose-500 hover:border-rose-200 transition-colors font-medium"
          >
            ログアウト
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 bg-white border border-pink-200 shadow-lg rounded-2xl px-6 py-3 text-sm font-bold text-pink-600">
          {toast}
        </div>
      )}

      {/* ★ 第1539便: ヘッダーは タイトル・サイトを見る・ログアウト だけ。お知らせ・請求書などの別画面はサイドバーの下へ移した。 */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-40 shadow-sm">
        <div className="px-4 lg:px-6 h-[56px] flex items-center justify-between">
          <div className="flex items-center gap-3">
            {/* スマホだけ: サイドバー（ドロワー）を開く三本線。★ 閉じていても要対応に気づけるよう、件数の合計を重ねる */}
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="lg:hidden relative -ml-1 p-1.5 text-pink-500"
              aria-label="メニューを開く"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
              {navBadgeTotal > 0 && (
                <span className="absolute -top-0.5 -right-0.5 inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 bg-pink-500 text-white text-[9px] font-black leading-none">
                  {navBadgeTotal}
                </span>
              )}
            </button>
            {/* ★ 第1615便: 歯車 → フクエスの F ロゴ（ヘッダー共通ロゴと同じ /logo.png）・見出しは「管理者ページ」 */}
            <Image src="/logo.png" alt="フクエス" width={28} height={28} priority className="w-7 h-7 flex-shrink-0" />
            <h1 className="text-base font-black text-slate-800 tracking-wide">管理者ページ</h1>
          </div>
          <div className="flex items-center gap-4">
            <Link
              href="/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-slate-400 hover:text-pink-600 font-medium transition-colors"
            >
              サイトを見る
            </Link>
            <button
              onClick={handleSignOut}
              className="text-xs text-slate-400 hover:text-rose-400 font-medium transition-colors"
            >
              ログアウト
            </button>
          </div>
        </div>
      </header>
      <SiteNoticeBanner />

      {/* ── スマホ: ドロワー（/mypage と同じく左から） ── */}
      {drawerOpen && (
        <div className="lg:hidden fixed inset-0 z-50">
          <button type="button" aria-label="メニューを閉じる" className="absolute inset-0 bg-black/40" onClick={() => setDrawerOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-[85%] max-w-[320px] bg-white shadow-xl overflow-y-auto overscroll-contain scrollbar-none">
            <div className="flex items-center justify-between px-4 h-[56px] border-b border-slate-100">
              <span className="text-[15px] font-black text-slate-700">管理メニュー</span>
              <button type="button" onClick={() => setDrawerOpen(false)} className="p-1.5 text-slate-500" aria-label="閉じる">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
            <AdminNavList selected={selectedSection} onSelect={selectSection} badges={navBadges} redBadges={NAV_RED_BADGES} />
          </div>
        </div>
      )}

      <div className="lg:flex">
        {/* ── PC: 左のサイドバー（ヘッダーの下に固定・中だけスクロール） ── */}
        <aside className="hidden lg:block w-[320px] flex-shrink-0 bg-white border-r border-slate-200 sticky top-[56px] h-[calc(100vh-56px)] overflow-y-auto overscroll-contain scrollbar-none">
          <AdminNavList selected={selectedSection} onSelect={selectSection} badges={navBadges} redBadges={NAV_RED_BADGES} />
        </aside>

      <main className="flex-1 min-w-0 max-w-7xl mx-auto px-4 lg:px-6 py-6">

        {/* ══════════ 本体タブ ══════════ */}
        <div className={`${activeTab === 'main' ? '' : 'hidden'}`}>

          <AccordionSection id="option-banners" title="オプションバナー設定" expanded={expandedSections} onToggle={toggleSection}>
            <OptionBannerManager onToast={showToast} />
          </AccordionSection>

          <AccordionSection id="header-slider" title="TOP最上部画像設定" expanded={expandedSections} onToggle={toggleSection}>
            <HeaderSliderManager />
          </AccordionSection>

          <AccordionSection id="featured-salons" title="ピックアップ店舗設定（TOP・地域）" expanded={expandedSections} onToggle={toggleSection}>
            <FeaturedSalonsManager
              allSalons={salons.map(s => ({
                id:   s.id,
                name: s.name   ?? '',
                area: s.area   ?? '',
              }))}
            />
          </AccordionSection>

          <AccordionSection id="recommended-salon-banners" title="おすすめ店舗設定（TOP/中段）" expanded={expandedSections} onToggle={toggleSection}>
            <RecommendedSalonBannerManager
              allSalons={salons.map(s => ({
                id:   s.id,
                name: s.name ?? '',
                area: s.area ?? '',
              }))}
              onToast={showToast}
            />
          </AccordionSection>

          <AccordionSection id="therapist-pickup-banners" title="セラピストピックアップ枠設定" expanded={expandedSections} onToggle={toggleSection}>
            <TherapistPickupBannerManager onToast={showToast} />
          </AccordionSection>

          <AccordionSection id="ad-banners" title="ルックバナー設定" expanded={expandedSections} onToggle={toggleSection}>
            <AdBannerManager onToast={showToast} />
          </AccordionSection>

          <AccordionSection id="theme-wallpaper" title="テーマ壁紙設定" expanded={expandedSections} onToggle={toggleSection}>
            <ThemeWallpaperManager onToast={showToast} />
          </AccordionSection>

          {/* ★ セラピスト共通画像（運営）: 写真なしの既定画像（第217便）＋「一覧を見る」カードの画像（第218便） */}
          <AccordionSection id="therapist-placeholder" title="セラピスト共通画像設定" expanded={expandedSections} onToggle={toggleSection}>
            <TherapistPlaceholderManager onToast={showToast} />
          </AccordionSection>

        </div>
        {/* ══════════ 本体タブ ここまで ══════════ */}

        {/* 店舗管理タブ（本体から移動：店舗登録・サロン一覧・オーナー連絡・優先順位・コラム記事） */}
        <div className={`${activeTab === 'salon' ? '' : 'hidden'}`}>

          {/* ── 新規店舗の初回情報入力フォーム（ワンタイムURL発行・入力内容の確認） ── */}
          <AccordionSection
            id="listing-inquiries"
            title="掲載お問い合わせ"
            meta={
              listingInquiryOpenCount > 0 ? (
                <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-pink-50 text-pink-600 border border-pink-200">
                  未対応{listingInquiryOpenCount}件
                </span>
              ) : undefined
            }
            expanded={expandedSections}
            onToggle={toggleSection}
          >
            <ListingInquiryManager onToast={showToast} onOpenCount={setListingInquiryOpenCount} />
          </AccordionSection>

          <AccordionSection id="salon-intakes" title="新規店舗 入力フォーム発行" expanded={expandedSections} onToggle={toggleSection}>
            <SalonIntakeManager onToast={showToast} />
          </AccordionSection>

          {/* ── 無料掲載枠（/salons のテキスト行）管理 ── */}
          <AccordionSection id="free-salon-listings" title="無料掲載・店舗一覧（/salons）" expanded={expandedSections} onToggle={toggleSection}>
            {/* ★ 第1710便: 無料テキスト掲載（free_salon_listings）と、店舗（salons・有料プラン／店舗カード無料枠）の2タブ */}
            <div className="flex items-center gap-2 mb-4">
              {([
                ['free', '無料掲載（テキスト）'],
                ['salons', '店舗（有料プラン・無料枠）'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSalonsListingTab(key)}
                  className={`px-4 py-2 rounded-full text-sm font-bold border transition-colors ${
                    salonsListingTab === key ? 'bg-pink-500 text-white border-pink-500' : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {salonsListingTab === 'free' ? (
              <FreeSalonListingsManager onToast={showToast} />
            ) : (
              <SalonsListEditor onToast={showToast} />
            )}
          </AccordionSection>

          {/* ── 新規サロン追加フォーム ── */}
          <AccordionSection id="add-salon" title="新規店舗追加" expanded={expandedSections} onToggle={toggleSection}>
          <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-6">
          <form onSubmit={handleAdd} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* 店舗名 */}
              <div className="space-y-1 sm:col-span-2">
                <label className="text-[11px] font-bold text-slate-400 block">
                  店舗名 <span className="text-rose-400">*</span>
                </label>
                <input
                  type="text"
                  placeholder="例: 極楽の宙 博多店"
                  value={form.name}
                  onChange={e => setForm(p => ({ ...p, name: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200"
                />
              </div>

              {/* エリア */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-400 block">エリア</label>
                <select
                  value={form.area}
                  onChange={e => setForm(p => ({ ...p, area: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200"
                >
                  {AREA_ORDER.map(a => <option key={a} value={a}>{areaLabel(a)}</option>)}
                </select>
              </div>

              {field('料金', 'price', '例: 60分 ¥8,000〜')}

              {/* 営業時間 — テキスト入力 + ドラムロールピッカー */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-400 block">営業時間</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="例: 11:00〜翌4:00"
                    value={form.hours}
                    onChange={e => setForm(p => ({ ...p, hours: e.target.value }))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200"
                  />
                  <TimeRangePicker value={form.hours} onChange={v => setForm(p => ({ ...p, hours: v }))} />
                </div>
              </div>

              {field('電話番号', 'phone', '例: 092-XXX-XXXX')}
              {field('郵便番号', 'postal_code', '例: 812-0011')}
              {field('住所', 'address', '例: 福岡市博多区...')}
              {field('アクセス', 'access', '例: 博多駅より徒歩5分')}
              {field('定休日', 'closed_days', '例: 年中無休')}

              {/* オーナーUUID */}
              <div className="space-y-1 sm:col-span-2">
                <label className="text-[11px] font-bold text-slate-400 block">オーナーUUID</label>
                <input
                  type="text"
                  placeholder="例: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                  value={form.owner_id}
                  onChange={e => setForm(p => ({ ...p, owner_id: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200 font-mono"
                />
                {addOwnerUuidDupes.length > 0 && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-600 leading-relaxed">
                    <span className="font-bold">このオーナーUUIDは既に使われています。</span>
                    <br />
                    {addOwnerUuidDupes.map(d => `ID:${d.id} ${d.name ?? '(名称なし)'}`).join(' / ')}
                    <br />
                    このまま登録すると、そのオーナーの /mypage が
                    「店舗情報が見つかりません」になります。
                  </div>
                )}
              </div>
            </div>

            {/* 掲載・出張区分（area とは独立した別軸） */}
            <div className="flex flex-wrap items-center gap-5 pt-1">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showOnTop}
                  onChange={e => setShowOnTop(e.target.checked)}
                  className="w-4 h-4 accent-pink-500"
                />
                トップに表示
              </label>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isFreeListing}
                  onChange={e => setIsFreeListing(e.target.checked)}
                  className="w-4 h-4 accent-pink-500"
                />
                無料掲載枠として登録（TOP最下部の簡易カード・詳細は基本情報と口コミのみ）
              </label>
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-600">出張</label>
                <select
                  value={dispatchType}
                  onChange={e => setDispatchType(e.target.value as 'none' | 'available' | 'only')}
                  className="px-3 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50/50 focus:outline-none focus:ring-2 focus:ring-pink-200"
                >
                  <option value="none">出張なし</option>
                  <option value="available">出張あり</option>
                  <option value="only">出張専門</option>
                </select>
              </div>
            </div>

            {/* 無料掲載枠のカード用の一言（チェック ON のときだけ・第368便） */}
            {isFreeListing && (
              <div className="pt-1">
                {field('一言（カード用・27文字まで）', 'catchphrase', '例: 博多駅チカ・当日予約OK', 27)}
              </div>
            )}

            {addError && (
              <p className="text-xs text-rose-500 bg-rose-50 border border-rose-100 rounded-xl px-3 py-2">{addError}</p>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={adding}
                className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-pink-500 to-fuchsia-500 text-white font-bold text-xs shadow-sm disabled:opacity-50 hover:opacity-90 transition-opacity"
              >
                {adding ? '追加中...' : '追加'}
              </button>
            </div>
          </form>
        </div>

          </AccordionSection>

          {/* ── フクエスリンク：駅ちかの店舗ページ登録（第704便）。★ これが無いと駅ちかからの取り込みが動かない ── */}
          <AccordionSection id="import-sources" title="フクエスリンク：駅ちかの店舗ページ登録" expanded={expandedSections} onToggle={toggleSection}>
            <ImportSourceManager
              allSalons={salons.map(s => ({ id: s.id, name: s.name ?? '' }))}
              onToast={showToast}
            />
          </AccordionSection>

          {/* ── フクエスCRM：グループ・提携店（第1324便）。★ NG・要注意の共有は、ここで入れた店どうしだけ。★ 運営だけが作る ── */}
          <AccordionSection id="crm-groups" title="フクエスCRM：グループ・提携店" expanded={expandedSections} onToggle={toggleSection}>
            <CrmGroupManager
              allSalons={salons.map(s => ({ id: s.id, name: s.name ?? '' }))}
              onToast={showToast}
            />
          </AccordionSection>

          {/* ── フクエスCRM：提携店の部屋共有（第1670便）。★ NG 共有とは別の入れ物（店と店のペア）。★ 運営だけが作る ── */}
          <AccordionSection id="crm-room-share" title="フクエスCRM：提携店の部屋共有" expanded={expandedSections} onToggle={toggleSection}>
            <CrmRoomShareManager
              allSalons={salons.map(s => ({ id: s.id, name: s.name ?? '' }))}
              onToast={showToast}
            />
          </AccordionSection>

          {/* ── 運営スタッフの名簿と、お店に入った記録（第2142便） ── */}
          <AccordionSection id="ops-staff" title="運営スタッフ" expanded={expandedSections} onToggle={toggleSection}>
            <OpsStaffManager onToast={showToast} />
          </AccordionSection>

          {/* ── フクエスCRM：着信ポップ（CTI・第1685便）。★ 受付の Android のアプリ用の端末トークンを出す（QR は1回だけ表示）。★ 運営だけ ── */}
          <AccordionSection id="crm-cti" title="フクエスCRM：着信ポップ（CTI）" expanded={expandedSections} onToggle={toggleSection}>
            <CrmCtiManager
              allSalons={salons.map(s => ({ id: s.id, name: s.name ?? '' }))}
              onToast={showToast}
            />
          </AccordionSection>

          {/* ── コネックエフ：エステ魂【オプション】（第1799便）。★ ON にした店だけコネックエフに出る ── */}
          <AccordionSection id="esutama-options" title="コネックエフ：エステ魂オプション" expanded={expandedSections} onToggle={toggleSection}>
            <EsutamaOptionsAdmin
              allSalons={salons.map(s => ({ id: s.id, name: s.name ?? '' }))}
              onToast={showToast}
            />
          </AccordionSection>

          {/* ── 掲載サロン一覧テーブル（件数はアコーディオン見出しに表示） ── */}
          <AccordionSection
            id="salon-list"
            title="掲載店舗一覧"
            meta={<span className="text-xs text-slate-400 font-medium">{salons.length}件</span>}
            expanded={expandedSections}
            onToggle={toggleSection}
          >
          {/* ── 表示中/非表示のサブタブ（is_hidden で振り分け・件数バッジ付き） ── */}
          <div className="flex gap-1.5 mb-3">
            {([
              ['visible', '表示中', visibleSalons.length],
              ['hidden', '非表示', hiddenSalons.length],
            ] as const).map(([key, label, count]) => {
              const selected = salonListTab === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSalonListTab(key)}
                  aria-pressed={selected}
                  className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full border text-xs font-bold transition-colors ${
                    selected
                      ? 'bg-pink-50 text-pink-600 border-pink-300'
                      : 'bg-white text-slate-400 border-slate-200 hover:text-slate-600 hover:border-slate-300'
                  }`}
                >
                  {label}
                  <span
                    className={`inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-black leading-none ${
                      selected ? 'bg-pink-500 text-white' : 'bg-slate-100 text-slate-400'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">

          {fetchError ? (
            <div className="p-6 text-center text-sm text-rose-400">{fetchError}</div>
          ) : listedSalons.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-400">
              {salonListTab === 'hidden' ? '非表示の店舗はありません' : '表示中の店舗はありません'}
            </div>
          ) : (
            <>
            {/* ★ 第2125便（カッキーさん）: スマホはカード型（表だと「編集」「オーナーとしてログイン」が右の奥に隠れていた） */}
            <ul className="sm:hidden divide-y divide-slate-100">
              {listedSalons.map((salon) => (
                <li key={salon.id} className={`p-4 space-y-2 ${salon.is_hidden ? 'opacity-50' : ''}`}>
                  <div className="flex items-start gap-2">
                    <span className="text-[11px] text-slate-400 font-mono pt-0.5">{salon.id}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-slate-800 break-all">
                        {salon.name ?? '—'}
                        {salon.listing_plan === 'free' && <span className="ml-1.5 align-middle text-[10px] px-2 py-0.5 rounded-full bg-sky-100 text-sky-700 border border-sky-200 font-bold">無料</span>}
                        {salon.listing_plan !== 'free' && <PlanTierBadge tier={salon.plan_tier} />}
                        {salon.crm_until && <span className="ml-1.5 align-middle text-[10px] px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold">セット</span>}
                        {stoppedIds.has(salon.id) && <span className="ml-1.5 align-middle text-[10px] px-2 py-0.5 rounded-full bg-rose-600 text-white font-bold">{stoppedIds.get(salon.id) === 'ended' ? '掲載終了' : '停止中'}</span>}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {salon.area ? areaLabel(salon.area) + (salon.area2 ? ` / ${areaLabel(salon.area2)}` : '') : '—'}
                        {salon.price ? `・${salon.price}` : ''}
                        {salon.rating != null && <span className="ml-1 font-bold text-pink-600">★{salon.rating}</span>}
                      </p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {salon.is_hidden && <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-100 text-rose-600 border border-rose-200 font-bold">非表示中</span>}
                        {salon.show_on_top === false
                          ? <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-400 border border-slate-200 font-medium">非掲載</span>
                          : <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-100 font-medium">トップ</span>}
                        {salon.dispatch_type === 'available' && <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-50 text-blue-600 border border-blue-200 font-medium">出張</span>}
                        {salon.dispatch_type === 'only' && <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 border border-blue-300 font-medium">出張専門</span>}
                        {salon.jobs_enabled && <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-medium">ワーク</span>}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button onClick={() => setEditingSalon(salon)} className="text-[12px] font-bold px-4 py-1.5 rounded-lg border border-pink-200 text-pink-600 hover:bg-pink-50">編集</button>
                    {salon.owner_id && (
                      <button onClick={() => handleOwnerLogin(salon)} disabled={impersonatingId === salon.id} className="text-[12px] font-bold px-4 py-1.5 rounded-lg border border-indigo-200 text-indigo-600 hover:bg-indigo-50 disabled:opacity-50">
                        {impersonatingId === salon.id ? '発行中…' : 'オーナーとしてログイン'}
                      </button>
                    )}
                    <button onClick={() => handleToggleHidden(salon)} disabled={hidingId === salon.id}
                      className={`text-[12px] font-bold px-4 py-1.5 rounded-lg border disabled:opacity-50 ${salon.is_hidden ? 'border-emerald-200 text-emerald-600' : 'border-slate-200 text-slate-500'}`}>
                      {salon.is_hidden ? '表示に戻す' : '非表示にする'}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <div className="hidden sm:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-pink-50/50 border-b border-slate-100">
                    <th className="text-left px-4 py-3 text-[11px] font-bold text-slate-400 w-14">ID</th>
                    <th className="text-left px-4 py-3 text-[11px] font-bold text-slate-400">店舗名</th>
                    <th className="text-left px-4 py-3 text-[11px] font-bold text-slate-400">エリア</th>
                    <th className="text-left px-4 py-3 text-[11px] font-bold text-slate-400">状態</th>
                    <th className="text-left px-4 py-3 text-[11px] font-bold text-slate-400">料金</th>
                    <th className="text-left px-4 py-3 text-[11px] font-bold text-slate-400 w-16">評価</th>
                    <th className="text-left px-4 py-3 text-[11px] font-bold text-slate-400 whitespace-nowrap">オーナー</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {listedSalons.map((salon, i) => (
                    <tr
                      key={salon.id}
                      className={`border-b border-slate-100 hover:bg-pink-50/20 transition-colors ${salon.is_hidden ? 'opacity-50' : i % 2 === 0 ? '' : 'bg-slate-50/30'}`}
                    >
                      <td className="px-4 py-3 text-xs text-slate-500 font-mono">{salon.id}</td>
                      <td className="px-4 py-3 text-xs font-bold text-slate-800 whitespace-nowrap">
                        <span className="align-middle">{salon.name ?? '—'}</span>
                        {salon.listing_plan === 'free' && (
                          <span className="ml-1.5 align-middle text-[10px] px-2 py-0.5 rounded-full bg-sky-100 text-sky-700 border border-sky-200 font-bold">無料</span>
                        )}
                        {salon.listing_plan !== 'free' && <PlanTierBadge tier={salon.plan_tier} />}
                        {salon.crm_until && (
                          <span className="ml-1.5 align-middle text-[10px] px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 border border-indigo-200 font-bold">
                            セット
                          </span>
                        )}
                        {stoppedIds.has(salon.id) && <span className="ml-1.5 align-middle text-[10px] px-2 py-0.5 rounded-full bg-rose-600 text-white font-bold">{stoppedIds.get(salon.id) === 'ended' ? '掲載終了' : '停止中'}</span>}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-pink-50 text-pink-600 border border-pink-100 font-medium">
                          {salon.area ? areaLabel(salon.area) + (salon.area2 ? ` / ${areaLabel(salon.area2)}` : '') : '—'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-nowrap gap-1 whitespace-nowrap">
                          {salon.is_hidden && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-100 text-rose-600 border border-rose-200 font-bold">非表示中</span>
                          )}
                          {salon.show_on_top === false ? (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-400 border border-slate-200 font-medium">非掲載</span>
                          ) : (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-600 border border-emerald-100 font-medium">トップ</span>
                          )}
                          {salon.dispatch_type === 'available' && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-50 text-blue-600 border border-blue-200 font-medium">出張</span>
                          )}
                          {salon.dispatch_type === 'only' && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 border border-blue-300 font-medium">出張専門</span>
                          )}
                          {salon.jobs_enabled && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-medium">ワーク</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">{salon.price ?? '—'}</td>
                      <td className="px-4 py-3 text-xs font-bold text-pink-600 whitespace-nowrap">
                        {salon.rating != null ? `★${salon.rating}` : '—'}
                      </td>
                      {/* ★ 第1541便: UUID は頭の8文字だけ（押すと全部コピー）。★ 36文字を出すと列が太って行が数行に折れていた */}
                      <td className="px-4 py-3 text-[11px] text-slate-400 font-mono whitespace-nowrap">
                        {salon.owner_id ? (
                          <button
                            type="button"
                            title={`${salon.owner_id}（押すとコピー）`}
                            onClick={() => { void navigator.clipboard?.writeText(salon.owner_id ?? '').then(() => showToast('オーナーUUIDをコピーしました')); }}
                            className="hover:text-pink-600 underline decoration-dotted underline-offset-2"
                          >
                            {salon.owner_id.slice(0, 8)}…
                          </button>
                        ) : <span className="text-slate-300">未設定</span>}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2 whitespace-nowrap">
                          <button
                            onClick={() => handleToggleHidden(salon)}
                            disabled={hidingId === salon.id}
                            className={`text-[11px] font-bold px-3 py-1 rounded-lg border transition-colors disabled:opacity-50 ${
                              salon.is_hidden
                                ? 'border-emerald-200 text-emerald-600 hover:bg-emerald-50 hover:border-emerald-300'
                                : 'border-slate-200 text-slate-500 hover:bg-slate-50 hover:border-slate-300'
                            }`}
                          >
                            {salon.is_hidden ? '表示に戻す' : '非表示にする'}
                          </button>
                          {salon.owner_id && (
                            <button
                              onClick={() => handleOwnerLogin(salon)}
                              disabled={impersonatingId === salon.id}
                              className="text-[11px] font-bold px-3 py-1 rounded-lg border border-indigo-200 text-indigo-600 hover:bg-indigo-50 hover:border-indigo-300 transition-colors disabled:opacity-50"
                            >
                              {impersonatingId === salon.id ? '発行中…' : 'オーナーとしてログイン'}
                            </button>
                          )}
                          <button
                            onClick={() => setEditingSalon(salon)}
                            className="text-[11px] font-bold px-3 py-1 rounded-lg border border-pink-200 text-pink-600 hover:bg-pink-50 hover:border-pink-300 transition-colors"
                          >
                            編集
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
          </div>
          </AccordionSection>

        </div>
        {/* 店舗管理タブ ここまで */}

        {/* ══════════ 公式HPタブ（掲載店舗向け公式ホームページ事業・2026-08-09） ══════════ */}
        {/* ══════════ 店舗データタブ（第708便・2026-09-23・カッキーさん）══════════
            ★ 店舗管理タブが長くなったので、【見る・送る・整える】系をこちらへ分けた。
            ★ 店舗管理に残したのは【店舗そのものの登録・一覧・問い合わせ・フクエスリンク登録】。 */}
        <div className={`${activeTab === 'data' ? '' : 'hidden'}`}>
          {/* ── 届かなかったメール（email_events・2026-08-16 新設／第19便） ──
              Resend の Webhook（/api/webhooks/resend）が記録したバウンス等の一覧。
              ★ タブ最上部に置いてあるのは、ここに行があると【ネット予約を取りこぼしている】ため。
                店の booking_email が間違っていると、予約は入るのに店には何も届かない。
                他のどのアコーディオンより先に目に入る位置であること。 */}
          <AccordionSection
            id="email-events"
            title="メール配信トラブル"
            meta={
              emailTroubleOpenCount > 0 ? (
                <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-rose-50 text-rose-600 border border-rose-200">
                  未対応{emailTroubleOpenCount}件
                </span>
              ) : undefined
            }
            expanded={expandedSections}
            onToggle={toggleSection}
          >
            <EmailEventManager onToast={showToast} onOpenCount={setEmailTroubleOpenCount} />
          </AccordionSection>

          {/* ── 店舗別のPV・送客アクション集計（2026-08-06 新設。契約更新やレポートの根拠に使う） ── */}
          <AccordionSection id="salon-stats" title="店舗別アクセス・送客数" expanded={expandedSections} onToggle={toggleSection}>
            <SalonStatsManager onToast={showToast} />
          </AccordionSection>

          {/* ── 契約店舗にそのまま送れる月次レポート（2026-08-06 新設。集計は上と同じ lib/salonStats.ts） ── */}
          <AccordionSection id="salon-monthly-report" title="月次レポート（店舗へ送る文面）" expanded={expandedSections} onToggle={toggleSection}>
            <SalonMonthlyReport onToast={showToast} />
          </AccordionSection>

          {/* ── オーナー連絡（お知らせ配信＋お問い合わせ受信。/mypage「運営から」タブと対） ── */}
          <AccordionSection id="owner-contact" title="オーナー連絡（お知らせ配信・お問い合わせ）" expanded={expandedSections} onToggle={toggleSection}>
            <OwnerContactManager
              allSalons={salons.map(s => ({ id: s.id, name: s.name ?? '' }))}
              onToast={showToast}
              onOpenCount={setOwnerInquiryOpenCount}
            />
          </AccordionSection>

          <AccordionSection id="card-boost" title="店舗カード優先表示（バナー設置特典）" expanded={expandedSections} onToggle={toggleSection}>
            <CardBoostManager onToast={showToast} />
          </AccordionSection>

          {/* ── 週間ランキングの下駄（ハンデ）設定：店舗/セラピストごとに毎週の加算値を設定 ── */}
          <AccordionSection id="ranking-handicap" title="週間ランキング下駄（ハンデ）設定" expanded={expandedSections} onToggle={toggleSection}>
            <RankingHandicapManager onToast={showToast} />
          </AccordionSection>

          {/* ── ページ別ヒーロー（ヘッダー）画像：特徴で探す/写メ日記/口コミ/新人/SNS ── */}
          <AccordionSection id="page-heroes" title="ページ別ヒーロー画像設定" expanded={expandedSections} onToggle={toggleSection}>
            <PageHeroManager onToast={showToast} />
          </AccordionSection>

          {/* ── 口コミ投稿者への個別VIPレター（オープン記念キャンペーン用・運営専用） ── */}
          <AccordionSection id="review-campaign" title="口コミ投稿者へVIPレター送信" expanded={expandedSections} onToggle={toggleSection}>
            <ReviewCampaignManager onToast={showToast} />
          </AccordionSection>

          {/* ★ 第1062便: 本体コラムの案内枠も撤去。コラムは src/content/column/*.md（DB の main_articles は削除予定）。 */}

        </div>

        <div className={`${activeTab === 'hp' ? '' : 'hidden'}`}>

          {/* ── 公式ホームページ制作のお申し込み（/hp/templates/contact のフォーム・2026-08-16 新設） ──
              要対応が最初に目に入るようタブ最上部に配置し、未対応件数を見出しバッジで表示
              （求職マッチング エントリーと同じ考え方）。
              ★ 掲載お問い合わせ（listing_inquiries）とは別テーブル・別タブ。
                「掲載の相談」と「HP制作の申し込み」は対応する人も流れも違うので混ぜないこと。 */}
          <AccordionSection
            id="hp-inquiries"
            title="HP制作のお申し込み"
            meta={
              hpInquiryOpenCount > 0 ? (
                <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-pink-50 text-pink-600 border border-pink-200">
                  未対応{hpInquiryOpenCount}件
                </span>
              ) : undefined
            }
            expanded={expandedSections}
            onToggle={toggleSection}
          >
            <HpInquiryManager onToast={showToast} onOpenCount={setHpInquiryOpenCount} />
          </AccordionSection>

          {/* ── 契約サイト一覧・発行・運営専用編集（段階4） ── */}
          <AccordionSection id="hp-sites" title="公式HP管理（契約サイト）" expanded={expandedSections} onToggle={toggleSection}>
            <HpSitesManager onToast={showToast} />
          </AccordionSection>

          {/* ── デザイン一覧（/hp/templates）の「デモ」が参照するサンプル店舗 ── */}
          <AccordionSection id="hp-demo" title="公式HP サンプル店舗（デモ）" expanded={expandedSections} onToggle={toggleSection}>
            <HpDemoManager onToast={showToast} />
          </AccordionSection>

          {/* ── 営業・確認用のリンク集（毎回URLを思い出さずに済むように） ── */}
          <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 space-y-3">
            <h4 className="text-xs font-black text-slate-700">よく使うページ</h4>
            <div className="flex flex-wrap gap-2">
              <a href="/hp/templates" target="_blank" rel="noreferrer"
                 className="px-4 py-2 rounded-full border border-slate-200 text-xs font-bold text-slate-500 hover:border-slate-300">
                デザイン一覧・LP（店舗に見せる）
              </a>
              <a href="/hp/demo/preview/s/gold" target="_blank" rel="noreferrer"
                 className="px-4 py-2 rounded-full border border-slate-200 text-xs font-bold text-slate-500 hover:border-slate-300">
                デモ（タイプS ゴールド）
              </a>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              ※ デザインは店舗に選ばせず、デザイン一覧を見せて打ち合わせで決定 → 運営がその店の管理画面で設定・確定します。
              <br />
              ※ 独自ドメインを設定したら Vercel（Settings → Domains）にも同じドメインの追加が必要です。
            </p>
          </div>

        </div>
        {/* 公式HPタブ ここまで */}

        {/* ══════════ 求人タブ（本体タブと同じアコーディオン方式） ══════════ */}
        <div className={`${activeTab === 'jobs' ? '' : 'hidden'}`}>

          {/* ── 求職マッチング エントリー（/jobs/matching の公開フォーム受け皿・斡旋支援）。
              要対応が最初に目に入るようタブ最上部に配置し、未対応件数を見出しバッジで表示。 ── */}
          <AccordionSection
            id="work-match-entries"
            title="求職マッチング エントリー"
            meta={
              matchOpenCount > 0 ? (
                <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-pink-50 text-pink-600 border border-pink-200">
                  未対応{matchOpenCount}件
                </span>
              ) : undefined
            }
            expanded={expandedSections}
            onToggle={toggleSection}
          >
            <WorkMatchManager onToast={showToast} onOpenCount={setMatchOpenCount} />
          </AccordionSection>

          {/* おすすめ求人（featured_jobs）設定：本体のピックアップサロンと同方式 */}
          <AccordionSection id="featured-jobs" title="おすすめ求人設定" expanded={expandedSections} onToggle={toggleSection}>
            <FeaturedJobsManager onToast={showToast} />
          </AccordionSection>

          {/* 求人カード優先表示（job_boost・バナー設置特典の求人版）。本体の card-boost と対。 */}
          <AccordionSection id="job-boost" title="求人カード優先表示（バナー設置特典）" expanded={expandedSections} onToggle={toggleSection}>
            <JobBoostManager onToast={showToast} />
          </AccordionSection>

          {/* エリア別ヒーローバナー（area_hero_banners）設定：エリアページ見出し直下のバナー */}
          <AccordionSection id="area-banners" title="エリアバナー設定" expanded={expandedSections} onToggle={toggleSection}>
            <AreaBannerManager onToast={showToast} />
          </AccordionSection>

          {/* エリアアイコン（area_browse_icons）設定：AreaBrowse タイルの画像（/jobs・エリアページ） */}
          <AccordionSection id="area-icons" title="エリアアイコン設定" expanded={expandedSections} onToggle={toggleSection}>
            <AreaIconManager onToast={showToast} />
          </AccordionSection>

          {/* 特徴アイコン（feature_category_icons）設定：FeatureBrowse カテゴリータイルの画像（/jobs・タグ／エリアページ） */}
          <AccordionSection id="feature-icons" title="特徴アイコン設定" expanded={expandedSections} onToggle={toggleSection}>
            <FeatureIconManager onToast={showToast} />
          </AccordionSection>

          {/* 求人ページ別ヒーロー画像：本体タブの「ページ別ヒーロー画像設定」と同じ仕組み（page_heroes）を
              求人系キー（JOBS_PAGE_HERO_KEYS）に絞って表示。対象ページを増やす手順は lib/pageHero.ts のコメント参照。 */}
          <AccordionSection id="jobs-page-heroes" title="求人ページ別ヒーロー画像設定" expanded={expandedSections} onToggle={toggleSection}>
            <PageHeroManager
              onToast={showToast}
              keys={JOBS_PAGE_HERO_KEYS}
              description="フクエスワーク側の各ページ上部に表示するヒーロー画像を設定します（JPEG / PNG / WebP・5MBまで）。本体の「ページ別ヒーロー画像設定」と同じ仕組みです。"
            />
          </AccordionSection>

          {/* ★ 第1062便: ワークのコラム案内枠も撤去。コラムは src/content/work-column/*.md（DB の work_articles は削除予定）。 */}

          {/* 求人管理（フクエスワーク）。件数・新規応募バッジは折りたたみ時も見えるよう見出しに表示。 */}
          <AccordionSection
            id="jobs-manage"
            title="求人管理（フクエスワーク）"
            meta={
              <>
                <span className="text-[10px] px-2 py-0.5 rounded-full font-bold" style={{ background: 'rgba(16,185,129,0.12)', color: '#059669' }}>
                  {jobStats.total}件
                </span>
                {jobStats.newCount > 0 && (
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-pink-50 text-pink-600 border border-pink-200">
                    新規応募{jobStats.newCount}件
                  </span>
                )}
              </>
            }
            expanded={expandedSections}
            onToggle={toggleSection}
          >
            <AdminJobsManager onToast={showToast} onStats={setJobStats} />
          </AccordionSection>

          {/* ── フクエスワーク応募状況：店舗×応募件数の常設集計表（どの店に応募が少ないかの把握用） ── */}
          <AccordionSection id="work-app-stats" title="フクエスワーク応募状況（店舗別）" expanded={expandedSections} onToggle={toggleSection}>
            <WorkAppStats />
          </AccordionSection>

        </div>

        {/* ══════════ 書類タブ（PDF・Word の書類置き場・管理者専用） ══════════ */}
        <div className={`${activeTab === 'docs' ? '' : 'hidden'}`}>
          <AccordionSection id="admin-documents" title="書類置き場（PDF・Word）" expanded={expandedSections} onToggle={toggleSection}>
            <AdminDocumentsManager onToast={showToast} />
          </AccordionSection>
          <AccordionSection id="admin-images" title="画像フォルダ" expanded={expandedSections} onToggle={toggleSection}>
            <AdminImagesManager onToast={showToast} />
          </AccordionSection>
        </div>

      </main>
      </div>

      {/* ── サロン編集モーダル ── */}
      {editingSalon && (
        <SalonEditModal
          salon={editingSalon}
          onClose={() => { setEditingSalon(null); void fetchStops(); }}
          onSaved={(msg) => {
            setEditingSalon(null);
            showToast(msg);
            fetchSalons();
          }}
        />
      )}
    </div>
  );
}