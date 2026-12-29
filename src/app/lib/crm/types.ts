// フクエスCRM（有料）で画面とサーバーが共有する型・定数（2026-09-19）。

import type { CrmGroupHit } from '@/lib/crmGroup';

// ★ 第1742便（2026-11-05 カッキーさん）: 分類は「一般」と「出禁（お店に出入り禁止）」の2つだけ。
//   会員・常連・VIP はやめた。DB の check（general/member/regular/vip/ng）と古い値はそのまま残し、
//   読むときに toCrmCategory で一般に寄せる（SQL なし）。'ng' の表示は「NG」→「出禁」（女子NG＝セラピストごとの受付禁止と取り違えないため）。
export const CRM_CATEGORIES = ['general', 'ng'] as const;
export type CrmCategory = (typeof CRM_CATEGORIES)[number];

export const CRM_CATEGORY_LABEL: Record<CrmCategory, string> = {
  general: '一般',
  ng: '出禁',
};

/** 分類バッジの色（Tailwind のクラス） */
export const CRM_CATEGORY_CLASS: Record<CrmCategory, string> = {
  general: 'bg-slate-100 text-slate-600 border-slate-200',
  ng: 'bg-rose-600 text-white border-rose-600',
};

export function toCrmCategory(v: unknown): CrmCategory {
  return (CRM_CATEGORIES as readonly string[]).includes(String(v)) ? (v as CrmCategory) : 'general';
}

/** 予約から数えた利用状況 */
export type CrmStats = {
  visits: number;       // 利用（キャンセル以外・開始時刻が過ぎたもの）
  upcoming: number;     // これからの予約（キャンセル以外・開始前）
  cancels: number;      // キャンセル（悪質を含む）
  badCancels: number;   // うち悪質
  lastVisitISO: string | null;
};

/** ★ 第1230便: 休眠客（しばらく来ていないお客様）の1行（レポート用） */
export type CrmDormantCustomer = {
  id: number;
  name: string;
  memberNo: string;
  category: CrmCategory;
  visits: number;
  lastVisitISO: string;
  /** 最終利用から何日 */
  daysAgo: number;
};

export type CrmCustomerRow = {
  id: number;
  name: string;
  nameKana: string;
  category: CrmCategory;
  memberNo: string;
  phones: string[];
  cautionMemo: string;
  stats: CrmStats;
  /** 検索の言葉がメモ・要注意メモに当たったときの前後の文（第553便） */
  memoHit?: { kind: 'caution' | 'memo'; text: string };
};

export type CrmCustomerDetail = CrmCustomerRow & {
  memo: string;
  ngTherapistIds: number[];
  createdAt: string;
};

export type CrmBookingRow = {
  id: string;
  slotStartISO: string;
  slotEndISO: string;
  courseName: string;
  courseMin: number;
  therapistId: number | null;
  therapistName: string;   // フリー客は「フリー」
  status: string;          // new / confirmed / cancelled
  cancelBad: boolean;
  source: string;          // web / manual
  note: string;
  customerName: string;    // 予約に書かれた名前（台帳の名前と違うことがある）
  consentAt: string | null; // 同意書を了承した時刻（第574便）
};

export type CrmTherapist = { id: number; name: string; isActive: boolean };

export type CrmAccess =
  | {
      ok: true; salonId: number; salonName: string; crmUntil: string | null; active: boolean; isAdmin: boolean; termsOk: boolean;
      /** ★ 第2142便: 運営スタッフが開いている（isAdmin も true） */
      isStaff: boolean;
      /** グループ・提携店の共有に入っているか（第1325便）。★ 入っている店にだけ「グループ共有」のタブと欄を出す */
      inGroup: boolean;
      /** 画面での申込みの途中（第1328便）。★ 申込書を出してよい店にだけ true（タブを出す。共有はまだ使えない） */
      groupPending: boolean;
      /** この店が、まだ返事をしていない署名・承認の数（第1328便）。★ タブに赤い印を付ける */
      groupTodo: number;
      /** ★ 第1415便: 金銭授受を使うか（設定）。false のお店には「金銭授受」のタブを出さない */
      moneyEnabled: boolean;
      /** ★ 第1415便: 受領が未入力の予約を「女子が受領」とみなす日（から先）。null＝しない */
      autoReceivedFrom: string | null;
      /** ★ 第2061便: CTI（着信ポップ・着信履歴）を使うお店か（/admin で切り替え）。false のお店には、タブも設定も着信の窓も出さない */
      ctiOn: boolean;
    }
  /** ★ operator: 運営アカウントで、まだ店舗を選んでいない（上の「店舗を選んで開く」を出す） */
  | { ok: false; error: string; needLogin?: boolean; operator?: boolean; /** ★ 第2142便: 運営スタッフ。/staff へのリンクを出す */ staff?: boolean };

// ── 本日スケジュール（CRM版・2026-09-19）────────────────
/** 予約に重ねるお客様の情報（台帳にひも付いている予約だけ） */
export type CrmScheduleCustomer = {
  id: number;
  name: string;
  category: CrmCategory;
  cautionMemo: string;
  ngTherapistIds: number[];
  stats: CrmStats;
};

export type CrmScheduleBooking = {
  id: string;
  therapistId: number | null;   // null＝フリー客
  slotStartISO: string;
  slotEndISO: string;
  courseName: string;
  courseMin: number;
  customerName: string;         // 予約に書かれた名前
  customerTel: string;
  note: string;
  status: string;               // new / confirmed / cancelled
  cancelBad: boolean;
  source: string;               // web / manual
  customer: CrmScheduleCustomer | null;
  // 料金と報酬（第2段階）
  items: CrmBookingItem[];
  priceAdjust: number;
  payAdjust: number;
  priceTotal: number | null;    // null＝まだ料金を入れていない
  payTotal: number | null;
  paymentMethod: string;
  /** ★ 第1363便: 支払いの内訳（カード 20,000＋現金 5,000 のように分けたとき）。分けていなければ空 */
  paymentSplit: CrmPaymentSplit[];
  /** プレイ状況：'' ＝ 予約だけ ／ address_sent ＝ 住所送済 ／ entered ＝ 入室済（第544便） */
  playStatus: string;
  /** 受領：'' ＝ 未受領 ／ therapist ＝ 女子が受領 ／ shop ＝ お店が受領（第554便） */
  receivedBy: string;
  /** 同意書を了承した時刻（有効なもの・無ければ null）（第560便） */
  consentAt: string | null;
  /** この予約の電話番号が、グループ・提携店の共有リストに当たった分（第1325便）。★ 出した店の名前は入っていない */
  groupHits: CrmGroupHit[];
  /** ★ 第1454便: この予約でお客様が使ったフクエスポイント（円・0＝なし）。負担はフクエス＝売上・女子報酬は変えない。
   *  お客様から受け取る額は「料金 − これ」。★ 会員の名前・残高はお店に渡さない */
  pointsYen: number;
  /** ★ 第1514便: この予約が、そのお客様の何件目の予約か（キャンセル込み・入れた順・1＝新規）。
   *  お客様なし・読めなかったときは null（カードに何も出さない）。★ 台帳の「利用◯回」（来店回数）とは別物 */
  ordinal: number | null;
};

export type CrmScheduleTherapist = {
  id: number;
  name: string;
  profileImageUrl: string | null;
  /** 女子メモ（お店の内部メモ・crm_therapist_memos）。無ければ空 */
  memo: string;
  /** 出勤枠（ISO）。前日の夜跨ぎの尻尾も入る */
  schedules: Array<{ start: string; end: string; startISO: string; endISO: string }>;
};

export type CrmScheduleData = {
  date: string;                 // YYYY-MM-DD（営業日）
  /** グループ・提携店の共有リストを読めなかった（第1325便）。★ true のとき、印が出ていなくても「当たりなし」とは限らない */
  groupFailed: boolean;
  therapists: CrmScheduleTherapist[];
  /** ★ 第1410便: セラピストの並び（公開中の方の id を上から順に・コネックエフのセラピスト一覧と同じ表）。無ければ []＝出勤の早い順 */
  therapistOrder: number[];
  bookings: CrmScheduleBooking[];
  /** 受付フォームのコース候補（salons.booking_courses・予約ボードと同じ） */
  courses: Array<{ name: string; durationMin: number; price: string }>;
  /** 施術後インターバルの店舗設定（受付フォームの初期値） */
  defaultIntervalMin: number;
  /** 料金表（使うものだけ・並び順） */
  priceItems: CrmPriceItem[];
  /** 報酬確定（この営業日） */
  confirms: CrmPayConfirm[];
  /** 日報（締め済みなら） */
  report: CrmDailyReport | null;
  /** 店の設定（第548便） */
  settings: CrmSettings;
  /** その日の「受まで／上がり」（セラピストID → 種類）。無い人は settings.defaultEndType */
  workEnds: Record<number, CrmEndType>;
  /** その日の出勤情報（セラピストID → 情報・第550便） */
  workDays: Record<number, CrmWorkDay>;
  /** ★ 第1669便: 同じ部屋を使う提携店の予約の時間帯（セラピストID → 帯）。部屋共有のグループに入っていない店は {} */
  roomBands: Record<number, CrmRoomBand[]>;
  /** ★ 第1669便: 出勤情報で選べる提携店の部屋（部屋共有のグループに入っていない店は []） */
  partnerRooms: CrmPartnerRoom[];
};

// ── 料金と報酬（第2段階・2026-09-19）────────────────────
export const CRM_PRICE_KINDS = ['course', 'nomination', 'extension', 'option', 'discount'] as const;
export type CrmPriceKind = (typeof CRM_PRICE_KINDS)[number];
export const CRM_PRICE_KIND_LABEL: Record<CrmPriceKind, string> = {
  course: 'コース',
  nomination: '指名',
  extension: '延長',
  option: 'オプション',
  discount: '割引',
};
/** コース・指名は1つだけ選ぶ。延長・オプション・割引はいくつでも */
export const CRM_PRICE_SINGLE: Record<CrmPriceKind, boolean> = {
  course: true, nomination: true, extension: false, option: false, discount: false,
};

export type CrmPriceItem = {
  id: number;
  kind: CrmPriceKind;
  name: string;
  minutes: number;
  price: number;  // 割引は「引く額」（正の数）
  pay: number;    // 割引は「報酬から引く額」
  sort: number;
  isActive: boolean;
  /** ★ 第1782便: 女の子別の料金（セラピストID → 上書き）。null は基本と同じ。個別の料金が無ければ無い */
  byTherapist?: Record<string, CrmPriceOverride>;
};

/** ★ 第1782便（カッキーさん・店舗様のご要望）: 女の子別の料金・女子報酬（null は基本と同じ） */
export type CrmPriceOverride = { price: number | null; pay: number | null };

/** ★ 第1782便: その女の子のときの料金・報酬（個別の料金が無ければ基本のまま・フリーは基本） */
export function priceForTherapist(p: CrmPriceItem, therapistId: number | null | undefined): { price: number; pay: number; custom: boolean } {
  const o = therapistId != null ? p.byTherapist?.[String(therapistId)] : undefined;
  const price = o?.price ?? p.price;
  const pay = o?.pay ?? p.pay;
  return { price, pay, custom: price !== p.price || pay !== p.pay };
}

/** 予約に写して持つ項目（料金表を直しても過去の予約は変わらない） */
export type CrmBookingItem = {
  kind: CrmPriceKind;
  name: string;
  minutes: number;
  price: number;
  pay: number;
  priceItemId?: number;
};

export const CRM_PAYMENT_METHODS = ['現金', 'カード', 'PayPay', 'その他'] as const;
/** ★ 第1363便: 支払いの内訳（1本の予約を複数の方法で払ったとき） */
export type CrmPaymentSplit = { method: string; amount: number };
/** 支払いの内訳 → 表示（「カード 20,000・現金 5,000」）。内訳が無ければ payment_method をそのまま */
export function paymentLabel(method: string, split: CrmPaymentSplit[] | null | undefined): string {
  if (split && split.length > 1) return split.map((s) => `${s.method} ${s.amount.toLocaleString()}`).join('・');
  return method;
}
/** 内訳（jsonb）を読む。形が違えば空 */
export function parsePaymentSplit(raw: unknown): CrmPaymentSplit[] {
  if (!Array.isArray(raw)) return [];
  const out: CrmPaymentSplit[] = [];
  for (const r of raw as Array<Record<string, unknown>>) {
    const method = String(r?.method ?? '').trim();
    const amount = Math.round(Number(r?.amount) || 0);
    if (method && amount > 0) out.push({ method, amount });
  }
  return out;
}

/** 項目の合計（割引は引く）。補正は別に足す */
export function sumCrmItems(items: CrmBookingItem[]): { price: number; pay: number } {
  let price = 0;
  let pay = 0;
  for (const it of items) {
    const sign = it.kind === 'discount' ? -1 : 1;
    price += sign * (Number(it.price) || 0);
    pay += sign * (Number(it.pay) || 0);
  }
  return { price, pay };
}

export function yen(n: number | null | undefined): string {
  if (n == null) return '—';
  return `¥${Number(n).toLocaleString('ja-JP')}`;
}

// ── 報酬確定と締め（第538便）────────────────────────
export type CrmPayConfirm = {
  therapistId: number;
  bookingCount: number;
  payTotal: number;     // 確定したときの予約の報酬合計
  allowance: number;    // 手当・交通費など（±）
  note: string;
  confirmedAt: string;
};

export type CrmDailyReport = {
  date: string;
  bookingCount: number;
  cancelCount: number;
  workingCount: number;
  sales: number;
  cashSales: number;
  pay: number;
  expense: number;
  profit: number;
  memo: string;
  closedAt: string;
};

export type CrmDaySummary = {
  date: string;
  bookingCount: number;
  cancelCount: number;
  workingCount: number;
  sales: number;
  cashSales: number;
  pay: number;          // 予約の報酬＋確定の手当
  allowance: number;
  freeUnassigned: number; // 担当未定のままの予約
  unconfirmed: string[];  // まだ報酬を確定していない人の名前
  unreceived: number;     // 未受領（キャンセル以外・料金あり・開始を過ぎた予約）（第554便）
  unsettled: string[];    // その日に動きがあって、残高が 0 でない人（名前）（第558便）
  /** ★ 第1454便: フクエスポイントが使われた予約の件数と額（円）。売上には含めたまま・「うち現金」からは引いている */
  pointsCount: number;
  pointsYen: number;
  report: CrmDailyReport | null;
};

/** 営業日（朝6時区切り）の予約か：その日 0:00 からの分で 6:00〜翌6:00 に始まる */
export function inBusinessDay(startMinOfDay: number): boolean {
  return startMinOfDay >= 6 * 60 && startMinOfDay < 30 * 60;
}

// ── レポート（第540便）────────────────────────────────
/** ★ 第2204便: 指名の内訳の本数（キャンセルは入れない）。other＝その他の指名と、指名を選んでいない予約。4つを足すと count と同じ */
export type CrmStatNoms = { hon: number; net: number; free: number; other: number };
export type CrmStatRow = { key: string; label: string; count: number; cancels: number; sales: number; pay: number; noms?: CrmStatNoms };
export type CrmMonthStats = {
  ym: string;
  total: { count: number; cancels: number; badCancels: number; sales: number; pay: number; allowance: number; unpriced: number };
  customers: { people: number; newPeople: number; repeatPeople: number; noTel: number };
  byDay: CrmStatRow[];        // key=YYYY-MM-DD
  byTherapist: CrmStatRow[];  // key=therapistId か 'free'
  bySource: CrmStatRow[];     // key=web / manual
  byHour: CrmStatRow[];       // key=開始の時（6〜29）
  /** 指名別（第644便）：key=hon / net / free / other / none */
  byNomination: CrmStatRow[];
  /** 新規／リピート（本数・第644便）：key=new / repeat / notel */
  byNewRepeat: CrmStatRow[];
  /** ★ 第1363便: 支払い別（key=現金 / カード / PayPay / その他 / none）。分けた予約は金額ごとに振り分ける（本数は方法ごとに1） */
  byPayment: CrmStatRow[];
};

// ── プレイ状況・指名のバッジ（第544便）────────────────
export const CRM_PLAY_STATUS = ['', 'address_sent', 'entered'] as const;
export type CrmPlayStatus = (typeof CRM_PLAY_STATUS)[number];
export const CRM_PLAY_LABEL: Record<CrmPlayStatus, string> = { '': '予約', address_sent: '住所送済', entered: '入室済' };

/** 受領（お金を受け取ったか・誰が受け取ったか）（第554便） */
export const CRM_RECEIVED = ['', 'therapist', 'shop'] as const;
export type CrmReceivedBy = (typeof CRM_RECEIVED)[number];
export const CRM_RECEIVED_LABEL: Record<CrmReceivedBy, string> = { '': '未受領', therapist: '女子が受領', shop: 'お店が受領' };
/** 未受領として数える予約か：キャンセル以外・料金が入っている・開始を過ぎた。
 *  ★ 第1415便: 設定「受領を自動で」（autoReceivedFrom）の日から先の予約は、未入力でも受領済み扱い（未受領に数えない） */
export function isUnreceived(b: { status: string; priceTotal: number | null; receivedBy: string; slotStartISO: string }, nowMs: number, autoReceivedFrom?: string | null): boolean {
  if (autoReceivedFrom && crmBusinessDateOf(b.slotStartISO) >= autoReceivedFrom) return false;
  return b.status !== 'cancelled' && b.priceTotal != null && !b.receivedBy && new Date(b.slotStartISO).getTime() <= nowMs;
}

/** ★ 第1415便: 予約の開始（ISO）→ 営業日（朝6時区切り・JST）YYYY-MM-DD */
export function crmBusinessDateOf(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + 9 * 3600_000 - 6 * 3600_000).toISOString().slice(0, 10);
}

/** ★ 第1415便: お店（店頭の端末）に入る払い方。受領が未入力のとき、この分は「お店が受領」として数える */
export const CRM_SHOP_PAYMENT_METHODS = ['カード', 'PayPay'] as const;

/**
 * ★ 第1415便: その予約で「女子が受領した料金」として数える額。
 *   ・受領が入っていれば今までどおり（女子が受領＝料金の全額／お店が受領＝0）
 *   ・未入力で、設定「受領を自動で」の日から先の予約なら、料金からカード・PayPay の分を引いた額（現金・その他・未入力の払い方は女子が受領）
 *   ・それ以外（未入力・設定なし）は 0（今までどおり）
 *   ★ DB の関数 crm_money_balances（追加SQL_第1415便）も同じ決め方。変えるときは両方そろえること。
 */
export function crmReceivedByTherapist(
  b: { receivedBy: string; priceTotal: number | null; paymentMethod: string; paymentSplit: CrmPaymentSplit[]; slotStartISO: string; pointsYen?: number },
  autoReceivedFrom: string | null | undefined,
): number {
  // ★ 第1454便: フクエスポイントの分（フクエス負担）はお客様から受け取らない＝受け取った額から引く（DB の crm_money_balances と同じ）
  const pts = Math.max(0, b.pointsYen ?? 0);
  const price = Math.max(0, (b.priceTotal ?? 0) - pts);
  if (b.receivedBy === 'therapist') return price;
  if (b.receivedBy) return 0;
  if (!autoReceivedFrom || crmBusinessDateOf(b.slotStartISO) < autoReceivedFrom) return 0;
  const shop = (m: string) => (CRM_SHOP_PAYMENT_METHODS as readonly string[]).includes(m);
  const shopPart = b.paymentSplit.length > 0
    ? b.paymentSplit.filter((x) => shop(x.method)).reduce((a, x) => a + x.amount, 0)
    : (shop(b.paymentMethod) ? price : 0);
  return Math.max(0, price - shopPart);
}

/** 指名のバッジ：本指名＝本／フリー＝ﾌﾘｰ／ネット指名＝ﾈｯﾄ（第614便で追加）／それ以外（お店が足した指名）は出さない */
export type CrmNominationBadge = '本' | 'ﾌﾘｰ' | 'ﾈｯﾄ';
export function nominationBadge(items: CrmBookingItem[]): CrmNominationBadge | null {
  const n = items.find((i) => i.kind === 'nomination');
  if (!n) return null;
  if (n.name.includes('本')) return '本';
  if (/フリー|ﾌﾘｰ|free/i.test(n.name)) return 'ﾌﾘｰ';
  if (/ネット|ﾈｯﾄ|ねっと|net|web/i.test(n.name)) return 'ﾈｯﾄ';
  return null;
}
/** バッジの色（CRM・/cast で同じ見た目にする） */
export const CRM_NOMINATION_CLASS: Record<CrmNominationBadge, string> = {
  '本': 'bg-pink-200 text-pink-800',
  'ﾌﾘｰ': 'bg-slate-200 text-slate-700',
  'ﾈｯﾄ': 'bg-sky-200 text-sky-800',
};

/** 最初から用意する指名（名前は変えられない・消せない。要らなければ「使う」を外す）（第546便） */
export const CRM_FIXED_NOMINATIONS = ['フリー', 'ネット指名', '本指名'] as const;
export function isFixedNomination(kind: string, name: string): boolean {
  return kind === 'nomination' && (CRM_FIXED_NOMINATIONS as readonly string[]).includes(name);
}

// ── 設定と「受まで／上がり」（第548便）────────────────
export type CrmEndType = 'accept' | 'finish';
export const CRM_END_LABEL: Record<CrmEndType, string> = { accept: '受まで', finish: '上がり' };
export type CrmSettings = {
  dayStartMin: number;   // 時間軸の始まり（その日 0:00 からの分・6:00〜）
  dayEndMin: number;     // 時間軸の終わり（〜翌7:00＝1860）
  defaultEndType: CrmEndType;
  /** 待機場所（部屋）の一覧（第550便） */
  rooms: string[];
  /** 部屋ごとのバッジの色（部屋名 → 色の名前・第552便） */
  roomColors: Record<string, string>;
  /** 予約アラーム（第559便） */
  alarms: CrmAlarm[];
  /** 来店時の同意書（第560便） */
  consentEnabled: boolean;
  consentTitle: string;
  consentBody: string;
  /** セラピストに /cast でスケジュール（本人の出勤と予約）を見せる（第599便で報酬明細から変更。列名 cast_pay_enabled は第572便のまま） */
  castPayEnabled: boolean;
  /** ★ 第2060便: /cast の予約に、料金の内訳と合計（お客様から受け取る額）を見せる（crm_settings.cast_price_enabled・既定 OFF）。報酬の内訳は見せない */
  castPriceEnabled: boolean;
  /** 自由に作れる出勤情報の項目（最大2つ・第597便）。例：掛け持ち出勤／A・B・C */
  customToggles: CrmToggle[];
  /** ★ 第1415便: 金銭授受を使う（false＝「金銭授受」のタブと、報酬確定の画面の精算欄を出さない）。既定 true */
  moneyEnabled: boolean;
  /**
   * ★ 第1415便: 受領が未入力の予約を「女子が受領」とみなす（その日から先の営業日 YYYY-MM-DD・null＝しない）。
   *   カード・PayPay で払われた分は「お店が受領」として数える（crmReceivedByTherapist）。ON にした日より前の予約は変えない。
   */
  autoReceivedFrom: string | null;
};

/**
 * 出勤情報の自由項目（第597便）。★ id で値を持つので、題名を変えても選んだ値は残る。
 * ★ 選べるのは1つだけ（もう一度押すと外れる）。
 */
// ★ colors（第638便）: 選択肢ごとの予約ブロックの背景色。無い選択肢は「なし」（色を変えない）。
//   ★ custom_toggles は JSON なので列は足していない。★ 鍵は選択肢の文字（選択肢の文字を変えると色も付け直し）。
export type CrmToggleColor = 'yellow' | 'green';
export type CrmToggle = { id: string; title: string; options: string[]; colors?: Record<string, CrmToggleColor> };
/** ★ 予約ブロックの文字（黒・各バッジ）が読める淡い色だけにする。★ 出勤のピンク・予約の水色／ピンクと区別がつく色 */
export const CRM_TOGGLE_COLORS: Array<{ key: CrmToggleColor; label: string; bg: string; border: string }> = [
  { key: 'yellow', label: '黄', bg: '#fef3c7', border: '#f59e0b' },
  { key: 'green', label: '緑', bg: '#dcfce7', border: '#22c55e' },
];
export const CRM_TOGGLE_MAX = 2;
export const CRM_TOGGLE_OPTION_MAX = 10;
export const CRM_TOGGLE_TITLE_LEN = 20;
export const CRM_TOGGLE_OPTION_LEN = 10;
/** 保存された項目の形を整える（壊れた値・空の題名・空の選択肢は落とす） */
export function normalizeCrmToggles(raw: unknown): CrmToggle[] {
  if (!Array.isArray(raw)) return [];
  const out: CrmToggle[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const id = String(o.id ?? '').trim();
    const title = String(o.title ?? '').trim().slice(0, CRM_TOGGLE_TITLE_LEN);
    const options = [...new Set((Array.isArray(o.options) ? o.options : []).map((x) => String(x).trim().slice(0, CRM_TOGGLE_OPTION_LEN)).filter(Boolean))].slice(0, CRM_TOGGLE_OPTION_MAX);
    if (!/^[a-z0-9]{1,12}$/.test(id) || !title || options.length === 0) continue;
    if (out.some((t) => t.id === id)) continue;
    const colors: Record<string, CrmToggleColor> = {};
    const rawColors = o.colors && typeof o.colors === 'object' && !Array.isArray(o.colors) ? (o.colors as Record<string, unknown>) : {};
    for (const op of options) {
      const c = rawColors[op];
      if (c === 'yellow' || c === 'green') colors[op] = c;
    }
    out.push(Object.keys(colors).length ? { id, title, options, colors } : { id, title, options });
    if (out.length >= CRM_TOGGLE_MAX) break;
  }
  return out;
}
/** その日の選択を、いまの項目に合うものだけに絞る（消した項目・消した選択肢は出さない） */
export function pickCrmToggleValues(toggles: CrmToggle[], values: Record<string, string> | undefined): Array<{ title: string; value: string }> {
  const out: Array<{ title: string; value: string }> = [];
  for (const t of toggles) {
    const v = values?.[t.id];
    if (v && t.options.includes(v)) out.push({ title: t.title, value: v });
  }
  return out;
}

/** その日の選択から、予約ブロックの背景色を決める（第638便）。★ 色の付いた選択肢が無ければ null。★ 2つとも色付きなら上の項目を優先 */
export function crmToggleBookingColor(toggles: CrmToggle[], values: Record<string, string> | undefined): { bg: string; border: string } | null {
  for (const t of toggles) {
    const v = values?.[t.id];
    if (!v || !t.options.includes(v)) continue;
    const key = t.colors?.[v];
    const c = key ? CRM_TOGGLE_COLORS.find((x) => x.key === key) : undefined;
    if (c) return { bg: c.bg, border: c.border };
  }
  return null;
}

/** 予約アラーム（第559便・風俗CTIv2 の予約アラームにあたる）。on: 予約開始／予約終了・min 分前・sec 秒鳴らす・sound 音1〜4 */
export type CrmAlarm = { on: 'start' | 'end'; min: number; sec: number; sound: number };
export const CRM_ALARM_SOUNDS = [1, 2, 3, 4] as const;
export const CRM_DEFAULT_ALARMS: CrmAlarm[] = [
  { on: 'start', min: 5, sec: 30, sound: 2 },
  { on: 'end', min: 10, sec: 30, sound: 4 },
];
/** 保存されたアラームの形を整える（null・壊れた値 → 既定）。空配列は「アラームなし」 */
export function normalizeCrmAlarms(raw: unknown): CrmAlarm[] {
  if (!Array.isArray(raw)) return CRM_DEFAULT_ALARMS.map((a) => ({ ...a }));
  const out: CrmAlarm[] = [];
  for (const r of raw.slice(0, 10)) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const min = Math.round(Number(o.min));
    const sec = Math.round(Number(o.sec));
    const sound = Math.round(Number(o.sound));
    if (!(min >= 0 && min <= 120) || !(sec >= 5 && sec <= 300)) continue;
    out.push({ on: o.on === 'end' ? 'end' : 'start', min, sec, sound: sound >= 1 && sound <= 4 ? sound : 1 });
  }
  return out;
}

export const CRM_DEFAULT_SETTINGS: CrmSettings = { dayStartMin: 600, dayEndMin: 1740, defaultEndType: 'finish', rooms: [], roomColors: {}, alarms: CRM_DEFAULT_ALARMS, consentEnabled: false, consentTitle: '', consentBody: '', castPayEnabled: false, castPriceEnabled: false, customToggles: [], moneyEnabled: true, autoReceivedFrom: null };

/** 同意書（第560便）：CRM で見る1件 */
export type CrmConsent = {
  id: number;
  createdAt: string;
  room: string;
  title: string;
  body: string;
  signaturePng: string;
  superseded: boolean;
  /** 紙でもらって、お店が手動で了承済にしたもの（第639便）。★ サインの画像は無い */
  manual: boolean;
  /** 手動の了承を押したのが運営（ADMIN）か */
  manualByAdmin: boolean;
};

/** 部屋のバッジの色（第552便）。無い・知らない名前は紺 */
export const CRM_ROOM_COLORS: Array<{ key: string; label: string; bg: string; fg: string }> = [
  { key: 'navy', label: '紺', bg: '#1e2a5a', fg: '#ffffff' },
  { key: 'blue', label: '青', bg: '#2563eb', fg: '#ffffff' },
  { key: 'sky', label: '水色', bg: '#7dd3fc', fg: '#0c4a6e' },
  { key: 'green', label: '緑', bg: '#15803d', fg: '#ffffff' },
  { key: 'lime', label: '黄緑', bg: '#a3e635', fg: '#1a2e05' },
  { key: 'yellow', label: '黄', bg: '#facc15', fg: '#422006' },
  { key: 'orange', label: 'オレンジ', bg: '#f97316', fg: '#ffffff' },
  { key: 'red', label: '赤', bg: '#dc2626', fg: '#ffffff' },
  { key: 'pink', label: 'ピンク', bg: '#f9a8d4', fg: '#831843' },
  { key: 'purple', label: '紫', bg: '#7e22ce', fg: '#ffffff' },
  { key: 'gray', label: '灰', bg: '#9ca3af', fg: '#111827' },
  { key: 'black', label: '黒', bg: '#111111', fg: '#ffffff' },
  // 第564便で8色追加
  { key: 'teal', label: '青緑', bg: '#0d9488', fg: '#ffffff' },
  { key: 'mint', label: 'ミント', bg: '#99f6e4', fg: '#134e4a' },
  { key: 'brown', label: '茶', bg: '#78350f', fg: '#ffffff' },
  { key: 'beige', label: 'ベージュ', bg: '#e7d3b1', fg: '#422006' },
  { key: 'gold', label: '金', bg: '#ca8a04', fg: '#ffffff' },
  { key: 'wine', label: 'ワイン', bg: '#881337', fg: '#ffffff' },
  { key: 'lavender', label: 'ラベンダー', bg: '#c4b5fd', fg: '#2e1065' },
  { key: 'white', label: '白', bg: '#ffffff', fg: '#111827' },
];
export function roomColor(key: string | undefined): { bg: string; fg: string } {
  return CRM_ROOM_COLORS.find((c) => c.key === key) ?? CRM_ROOM_COLORS[0];
}

// ── 出勤情報（第550便）──────────────────────────────
export const CRM_ATTENDANCE = ['', 'late', 'absent', 'sent_home'] as const;
export type CrmAttendance = (typeof CRM_ATTENDANCE)[number];
export const CRM_ATTENDANCE_LABEL: Record<CrmAttendance, string> = { '': '—', late: '遅刻', absent: '当欠', sent_home: '休ませた' };
export type CrmWorkDay = {
  breakStartMin: number | null; // その日 0:00 からの分
  breakEndMin: number | null;
  breakMemo: string;
  room: string;
  /** ★ 第1669便: 借りた部屋の店（null＝自店の部屋）。提携店の部屋共有 */
  roomSalonId: number | null;
  attendance: CrmAttendance;
  transport: number;
  /** 自由項目の選択（項目の id → 選んだ選択肢・第597便） */
  toggles: Record<string, string>;
};
export const CRM_EMPTY_WORK_DAY: CrmWorkDay = { breakStartMin: null, breakEndMin: null, breakMemo: '', room: '', roomSalonId: null, attendance: '', transport: 0, toggles: {} };

/** ★ 第1669便: 本日画面の帯「◯◯（提携店）使用中」。時間帯と店名・部屋名だけ（お客様の情報は無い） */
export type CrmRoomBand = { startISO: string; endISO: string; salonName: string; room: string };
/** ★ 第1669便: 出勤情報の「待機場所」に並べる提携店の部屋 */
export type CrmPartnerRoom = { salonId: number; salonName: string; room: string };

// ── 金銭授受（第558便・2026-09-20）────────────────────
// 女子の残高 ＝ 女子が受領した料金 − 女子の報酬 − 女子→お店に渡した額 ＋ お店→女子に払った額
// ＋ ならお店が受け取る側、− ならお店が払う側。0 で精算済み。
// 報酬は、報酬確定した日は確定の数字（手当込み）、まだの日は予約の報酬の合計（見込み）。
export const CRM_MONEY_DIRECTIONS = ['to_shop', 'to_therapist'] as const;
export type CrmMoneyDirection = (typeof CRM_MONEY_DIRECTIONS)[number];
export const CRM_MONEY_DIRECTION_LABEL: Record<CrmMoneyDirection, string> = { to_shop: '女子→お店', to_therapist: 'お店→女子' };
export const CRM_MONEY_CATEGORIES = ['settle', 'change', 'advance', 'other'] as const;
export type CrmMoneyCategory = (typeof CRM_MONEY_CATEGORIES)[number];
export const CRM_MONEY_CATEGORY_LABEL: Record<CrmMoneyCategory, string> = { settle: '精算', change: '釣銭', advance: '前借り', other: 'その他' };

export type CrmMoneyMove = {
  id: number;
  therapistId: number;
  therapistName: string;
  date: string;               // 営業日
  direction: CrmMoneyDirection;
  category: CrmMoneyCategory;
  amount: number;
  memo: string;
  createdAt: string;
  cancelledAt: string | null;
};

export type CrmMoneyBalance = {
  therapistId: number;
  name: string;
  received: number;     // 女子が受領した料金
  pay: number;          // 女子の報酬
  toShop: number;       // 女子→お店
  toTherapist: number;  // お店→女子
  balance: number;      // received − pay − toShop + toTherapist
};

/** 報酬確定の画面の「精算」欄：その日の分と、前日までの残高 */
export type CrmMoneyDay = {
  prior: number;        // 前日までの残高
  received: number;     // その日に女子が受領した料金
  pay: number;          // その日の報酬
  payConfirmed: boolean;
  moves: CrmMoneyMove[]; // その日の動き（取り消し含む）
  balance: number;      // その日の終わりの残高（prior ＋ received − pay − 渡した ＋ 払った）
};

export function moneyBalanceLabel(balance: number): string {
  if (balance > 0) return `お店が受け取る ${yen(balance)}`;
  if (balance < 0) return `お店が払う ${yen(-balance)}`;
  return '精算済み';
}

// ── 同意書の初期の文面（第562便）。★ ひな形。お店が自由に書き換える。「初期の文面に戻す」でここに戻る。
export const CRM_CONSENT_DEFAULT_TITLE = 'ご利用にあたっての注意事項';
export const CRM_CONSENT_DEFAULT_BODY = `当店をご利用いただく前に、以下の内容をお読みください。

1. 18歳未満の方（高校生を含む）はご利用いただけません。

2. 暴力団等の反社会的勢力に関係する方はご利用いただけません。

3. 飲酒により泥酔されている方、体調のすぐれない方、感染症・皮膚疾患のある方は、ご利用をお断りする場合があります。

4. 当店はリラクゼーションを目的としたマッサージ店です。性的なサービスは一切行っておりません。

5. セラピストへのわいせつな行為、体に触れる行為、しつこい誘い、暴言・暴力は禁止です。

6. 室内での撮影・録音・録画は禁止です。

7. セラピストへの連絡先の交換・店外での待ち合わせの誘い・引き抜き行為は禁止です。

8. 貴重品はお客様ご自身で管理してください。紛失・盗難について当店は責任を負いかねます。

9. 上記に反する行為があった場合は、その時点で施術を中止し、料金の返金はいたしません。悪質な場合は出入り禁止とし、損害賠償を請求することがあります。

10. お預かりした個人情報は、ご予約とご来店の管理のためにのみ使用します。

以上をご確認のうえ、下の「上記の内容をすべて了承します」に☑を入れ、サインをお願いします。`;

// ── 予約一覧・検索（第571便）───────────────────────────
export type CrmBookingSearch = {
  from: string;          // 営業日 YYYY-MM-DD
  to: string;
  therapistId: number | null; // null＝全員／0＝フリー（担当未定）
  status: 'all' | 'active' | 'unconfirmed' | 'cancelled' | 'bad';
  source: '' | 'web' | 'manual';
  q: string;             // 名前・電話番号の一部
};
/** ★ 第2202便: 予約一覧の合計（一覧に出ている分ではなく、条件に合う全部の予約。売上・報酬はキャンセルを除く） */
export type CrmBookingListTotals = { count: number; cancels: number; sales: number; pay: number };
export type CrmBookingListRow = {
  id: string;
  slotStartISO: string;
  slotEndISO: string;
  therapistName: string;
  courseName: string;
  customerName: string;
  customerTel: string;
  customerId: number | null;
  status: string;
  cancelBad: boolean;
  source: string;
  priceTotal: number | null;
  payTotal: number | null;
  receivedBy: string;
  consentAt: string | null; // 同意書を了承した時刻（第574便）
};

// ── 部屋メモ（第1443便）──────────────────────────────
/** 部屋ごとの、ずっと残るメモ（crm_settings.room_notes） */
export type CrmRoomNote = { text: string; at: string | null };
export const CRM_ROOM_NOTE_MAX = 500;
