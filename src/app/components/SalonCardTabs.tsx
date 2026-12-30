'use client';

import { useState, type ReactNode } from 'react';
import { CardLink } from '@/components/CardLink';
import { createClient } from '@/app/lib/supabase/client';
import { NewBadge } from '@/components/NewBadge';
import Image from 'next/image';
import { isNewFaceActive } from '@/lib/newFace';
import { formatDiaryDate } from '@/lib/diaryDate';
import { SALON_CARD_DIARY_WINDOW_MS } from '@/lib/diaryNew';
import {
  CARD_TABS, CARD_TAB_ROWS, CARD_DIARY_ROWS, CARD_NEWFACE_ROWS, CARD_REVIEW_ROWS, badgeText, diaryLine, isCouponValid, oneLine, overallRating,
  therapistRefOf, todayJstOf, introText,
  type CardTabKey, type SalonCardTabCount,
} from '@/lib/salonCardTabs';
import type { TherapistThumb } from './useSalonTherapists';

// 店舗カードのタブ（第1126便・2026-10-03・カッキーさんの決定「C案」）。決めごとは src/lib/salonCardTabs.ts。
//   見出しだけ出しておき（閉じたまま）、押すと開く。もう一度押すと閉じる。0件は薄く出す（押せない）。
//   ★ 数は親から受け取る（写メ日記・クーポン＝TOP の作り直しのときに読んだ数／口コミ＝salon.reviewCount／新人＝therapists から）。
//   ★ 中身は【押したとき】に、その店のぶんだけ読む（一度読んだタブは持っておく＝開け閉めで読み直さない）。
//     新人は親が読んでいるセラピストから出すので、読まない。
//   ★ 第1128便: 写メ日記の2件は親から受け取り（counts.diaryRows）、【閉じていても HTML に入れておく】（hidden）。
//     見た目は変えない。検索エンジンは閉じてあるタブの中身も読む＝TOP に写メ日記のタイトルと個別ページへのリンクが載る。
//   ★ 第1131便（カッキーさん）: 写メ日記は3件。「◯時間前」は出さない。3件目は「写メ日記をすべて見る」と同じ行（高さは2件のときと同じ）。
//   ★ カード全体が店舗ページへのリンク（onClick）なので、ここの中の操作は親へ伝えない（stopPropagation）。

type Row = { key: string; href: string; lead: ReactNode; text: string; tail: string };
type Loaded = { status: 'loading' } | { status: 'ready'; rows: Row[] } | { status: 'error' };

/**
 * ★ 第1150便（カッキーさん「小さすぎて見えなかった」）: タブの行のセラピストの写真は、丸（22px・白枠）ではなく【行の高さいっぱいの正方形】（第1151便: 32px＝h-8。行の高さも 28→32px・文字も 12→13.5px）。
 *   ★ 白枠を外して、見える面積をできるだけ広く。角だけ少し丸める。写真が無い方は頭文字。
 */
function TabAvatar({ src, name }: { src: string | null; name: string }) {
  return (
    <span className="relative h-8 w-8 flex-shrink-0 overflow-hidden rounded-[3px] bg-gradient-to-br from-pink-300 to-rose-400 flex items-center justify-center">
      {src ? (
        <Image src={src} alt={name} width={32} height={32} className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <span className="text-[13px] font-bold leading-none text-white">{name.charAt(0) || '♡'}</span>
      )}
    </span>
  );
}

/** 'YYYY-MM-DD' → 'MM/DD' */
const mmdd = (ymd: string) => (/^\d{4}-\d{2}-\d{2}/.test(ymd) ? `${ymd.slice(5, 7)}/${ymd.slice(8, 10)}` : '');

// ★ 第1129便（カッキーさん）: 写メ日記の行の先頭は【丸い写真＋名前の文字】（名前はバッジにしない・新人の行と同じ文字）。
//   写真は、カードが読んでいるセラピスト（既定画像が当たったもの）→ 日記と一緒に読んだ写真 → 無ければ頭文字の丸。
// ★ 第1130便（カッキーさん）: 名前の隣に年齢も出す（「アイ（42）」・新人の行と同じ形）。年齢が無ければ名前だけ。
const diaryLead = (name: string, age: string, image: string | null) => (
  <>
    <TabAvatar src={image} name={name} />
    {name && (
      // ★ 第1138便（カッキーさん）: 太字は名前だけ。年齢「（42）」は普通の太さ
      <span className="flex-shrink-0 max-w-[140px] truncate text-[13.5px] text-slate-700">
        <span className="font-bold">{name}</span>
        {age && `（${age}）`}
      </span>
    )}
  </>
);

/**
 * 押したタブの中身（2件）を読む。★ 部品の外に置く（今の時刻を読むので、描画の中の関数にしない）。
 * @returns 行。null は「まだ読めない」（持っておかず、次に押したときにもう一度読む）
 */
async function fetchTabRows(key: Exclude<CardTabKey, 'newface' | 'intro'>, salonId: number, therapists: TherapistThumb[]): Promise<Row[] | null> {
  const supabase = createClient();
  let rows: Row[] = [];

  if (key === 'diary') {
    const now = Date.now();
    const { data: got, error } = await supabase
      .from('diary_posts')
      .select('id, therapist_id, title, content, created_at, therapists(name, age, profile_image_url)')
      .eq('salon_id', salonId)
      .gte('created_at', new Date(now - SALON_CARD_DIARY_WINDOW_MS).toISOString()) // ★ 第1239便: 数と同じ60時間
      .order('created_at', { ascending: false })
      .limit(CARD_DIARY_ROWS);
    if (error) throw error;
    rows = (got ?? []).map((r) => {
      const th = therapistRefOf(r.therapists);
      return {
        key: String(r.id),
        href: `/diary/${r.id}`,
        lead: (() => {
          const t = therapists.find((x) => x.id === String(r.therapist_id));
          return diaryLead(th.name, t?.age || th.age, t?.imageUrl ?? th.image);
        })(),
        text: diaryLine(r.title, r.content),
        tail: '',
      };
    });
  } else if (key === 'review') {
    // ★ その店の在籍セラピストあての承認済み口コミ（/salon/{id}/reviews と同じ見方）。セラピストは親が読んだものを使う。
    const ids = therapists.map((t) => Number(t.id)).filter((n) => Number.isFinite(n));
    if (ids.length === 0) {
      // ★ セラピストがまだ読めていない。null を返す＝持っておかない（次に押したときにもう一度読む）
      return null;
    }
    // ★ 第1132便・第1133便（カッキーさん）: ★ の左にセラピストの丸い写真。右端の「◯◯さん」は出さない。2件
    const byId = new Map(therapists.map((t) => [Number(t.id), t]));
    const { data: got, error } = await supabase
      .from('therapist_reviews')
      .select('id, therapist_id, rating_service, rating_technique, rating_reception, body, created_at')
      .in('therapist_id', ids)
      .eq('status', 'approved')
      .order('created_at', { ascending: false })
      .limit(CARD_REVIEW_ROWS);
    if (error) throw error;
    rows = (got ?? []).map((r) => {
      const th = byId.get(Number(r.therapist_id));
      return {
        key: String(r.id),
        href: `/salon/${salonId}/reviews`,
        lead: (
          <>
            <TabAvatar src={th?.imageUrl ?? null} name={th?.name ?? ''} />
            <span className="flex-shrink-0 text-[12px] font-bold text-amber-700">
              ★{overallRating(r.rating_service, r.rating_technique, r.rating_reception).toFixed(1)}
            </span>
          </>
        ),
        text: oneLine(r.body) || '口コミが届いています',
        tail: '',
      };
    });
  } else {
    const today = todayJstOf(Date.now());
    const { data: got, error } = await supabase
      .from('coupons')
      .select('id, title, discount, valid_until, sort_order')
      .eq('salon_id', salonId)
      .eq('is_published', true)
      .order('sort_order', { ascending: true })
      .limit(20);
    if (error) throw error;
    rows = (got ?? [])
      .filter((r) => isCouponValid((r.valid_until as string | null) ?? null, today))
      .slice(0, CARD_TAB_ROWS)
      .map((r) => {
        // ★ 第1137便（カッキーさん）: 黄色の枠（割引の文）を優先して出す。幅の上限（行の62%）をやめ、行に収まるかぎり最後まで出す。
        //   後ろの文は残った幅だけ（残らなければ出ない）。行より長いときだけ黄色の枠が「…」になる。
        // ★ 第1127便: 割引の文（「90分 14,000円 ⇨10,000円」など）は字数で切らない。途中で切れると金額が変わって見える。幅に収まらないときだけ画面側で「…」にする
        const discount = oneLine(r.discount, 40);
        const until = mmdd(String(r.valid_until ?? ''));
        return {
          key: String(r.id),
          href: `/salon/${salonId}/coupon`,
          lead: discount ? (
            <span className="min-w-0 shrink truncate rounded bg-amber-100 px-1.5 text-[12px] font-bold leading-5 text-amber-800">
              {discount}
            </span>
          ) : null,
          text: oneLine(r.title) || 'クーポン',
          tail: until ? `${until}まで` : '',
        };
      });
  }
  return rows;
}

// ★ 第1155便: 数のバッジの色はタブごとに分ける（枠と数字。背景は白）。写メ日記＝ピンク・口コミ＝オレンジ・新人＝緑・クーポン＝青
const BADGE_COLOR: Record<CardTabKey, string> = {
  diary: 'border-pink-600 text-pink-600',
  review: 'border-orange-600 text-orange-700',
  newface: 'border-green-700 text-green-700',
  coupon: 'border-blue-600 text-blue-600',
  intro: 'border-violet-600 text-violet-600', // ★ バッジは出さない（色だけ揃えておく）
};

// ★ 第1157便: 押したとき（開いているタブ）の下線・薄い背景・文字も、バッジと同じ色に揃える
const TAB_ACTIVE_COLOR: Record<CardTabKey, string> = {
  diary: 'border-pink-600 bg-pink-50 text-pink-700',
  review: 'border-orange-500 bg-orange-50 text-orange-700',
  newface: 'border-green-600 bg-green-50 text-green-700',
  coupon: 'border-blue-600 bg-blue-50 text-blue-700',
  intro: 'border-violet-600 bg-violet-50 text-violet-700',
};
const TAB_HOVER_COLOR: Record<CardTabKey, string> = {
  diary: 'hover:text-pink-700',
  review: 'hover:text-orange-700',
  newface: 'hover:text-green-700',
  coupon: 'hover:text-blue-700',
  intro: 'hover:text-violet-700',
};

export function SalonCardTabs({ salonId, reviewCount, ratingNode, counts, therapists, description }: {
  salonId: number;
  /** ★ 2026-10-19: お店紹介のタブの元の文（salons.description）。頭 INTRO_MAX 字だけ出す。空ならタブは薄く（押せない） */
  description?: string;
  reviewCount: number;
  /** ★ 第1133便: お店の総合評価（ピンクの ★・点数・件数）。口コミのタブの3行目の左に出す（親が今までの部品をそのまま渡す） */
  ratingNode?: ReactNode;
  counts: SalonCardTabCount;
  therapists: TherapistThumb[];
}) {
  const [open, setOpen] = useState<CardTabKey | null>(null);
  const [data, setData] = useState<Partial<Record<CardTabKey, Loaded>>>({});
  // ★ 第1128便: HTML に入れておく写メ日記の行（親が TOP の作り直しのときに読んだもの）
  const diaryRows: Row[] = (counts.diaryRows ?? []).map((r) => {
    // ★ カードが読んでいるセラピスト（既定画像が当たった写真・年齢）があればそちらを使う
    const t = therapists.find((x) => x.id === r.therapistId);
    return {
      key: r.id,
      href: `/diary/${r.id}`,
      lead: diaryLead(r.name, t?.age || r.age, t?.imageUrl ?? r.image),
      text: r.text,
      tail: '',
    };
  });
  const hasDiaryRows = diaryRows.length > 0;

  // 新人: 入店が新しい順（/salon/{id}/newface と同じ判定・並び）
  const newFaces = therapists
    .filter((t) => isNewFaceActive(t.isNewFace, t.newFaceSince))
    .sort((a, b) => String(b.newFaceSince ?? '').localeCompare(String(a.newFaceSince ?? '')));

  const countOf: Record<CardTabKey, number> = {
    diary: counts.diary,
    review: reviewCount,
    newface: newFaces.length,
    coupon: counts.coupon,
    intro: 0, // ★ 下で上書き（文があれば 1）
  };
  // ★ 2026-10-19: お店紹介（HTML に入れておく・押しても読まない）
  const intro = introText(description);
  countOf.intro = intro ? 1 : 0;

  const load = async (key: Exclude<CardTabKey, 'newface' | 'intro'>) => {
    setData((d) => ({ ...d, [key]: { status: 'loading' } }));
    try {
      const rows = await fetchTabRows(key, salonId, therapists);
      // ★ null（まだ読めない）は「読めなかった」として出す。ready ではないので、もう一度押したときに読み直す
      setData((d) => ({ ...d, [key]: rows !== null ? { status: 'ready', rows } : { status: 'error' } }));
    } catch (e) {
      console.error('[card-tabs] 読めなかった', key, salonId, e instanceof Error ? e.message : e);
      setData((d) => ({ ...d, [key]: { status: 'error' } }));
    }
  };

  const pick = (key: CardTabKey) => {
    if (countOf[key] <= 0) return;
    if (open === key) { setOpen(null); return; }
    setOpen(key);
    // ★ 写メ日記は、親から行をもらっているときは読まない（もらっていないときだけ、今までどおり読む）
    if (key === 'diary' && hasDiaryRows) return;
    if (key === 'intro') return;
    if (key !== 'newface' && data[key]?.status !== 'ready' && data[key]?.status !== 'loading') void load(key);
  };

  // いま開いているタブの中身
  let loaded: Loaded | null = null;
  if (open === 'newface') {
    loaded = {
      status: 'ready',
      // ★ 第1135便・第1136便（カッキーさん）: 丸い写真 → NEW → 名前（年齢）→ 入店日。3件（3件目は「新人をすべて見る」の行）。
      //   スリーサイズは一度出したが、見栄えが悪いのでやめた（第1136便）
      rows: newFaces.slice(0, CARD_NEWFACE_ROWS).map((t) => {
        const since = t.newFaceSince ? formatDiaryDate(t.newFaceSince) : '';
        return {
          key: t.id,
          href: `/therapist/${t.id}`,
          lead: (
            <>
              <TabAvatar src={t.imageUrl} name={t.name} />
              <NewBadge />
              <span className="flex-shrink-0 max-w-[128px] truncate text-[13.5px] text-slate-700">{t.age ? `${t.name}（${t.age}）` : t.name}</span>
              {since && <span className="flex-shrink-0 text-[12px] text-slate-500">{since} 入店</span>}
            </>
          ),
          text: '',
          tail: '',
        };
      }),
    };
  } else if (open === 'intro') {
    loaded = null; // ★ お店紹介は下の renderIntro で出す（行の形ではない）
  } else if (open === 'diary' && hasDiaryRows) {
    loaded = { status: 'ready', rows: diaryRows };
  } else if (open) {
    loaded = data[open] ?? { status: 'loading' };
  }
  const tab = open ? CARD_TABS.find((t) => t.key === open) ?? null : null;
  const panelId = `salon-card-tab-${salonId}`;
  const diaryTab = CARD_TABS[0];
  const introTab = CARD_TABS.find((t) => t.key === 'intro')!;

  /**
   * ★ 2026-10-19: お店紹介の中身。閉じていても HTML に入れておく（hidden）＝検索エンジンが読む。
   *   文（最大 INTRO_MAX 字）＋ 右下に「続きを見る ›」（店舗詳細へ）。
   */
  const renderIntro = (isHidden: boolean) => (
    // ★ 2026-10-19（カッキーさん）: 「続きを見る ›」は文の最後の行に続けて出す（専用の行をやめて縦幅を1行ぶん詰める）
    <div id={isHidden ? undefined : panelId} hidden={isHidden} className="px-2 pt-2 pb-3">
      <p className="text-[13.5px] leading-relaxed text-slate-700 break-words">
        {intro}
        <CardLink
          href={`/salon/${salonId}`}
          onClick={(e) => e.stopPropagation()}
          aria-label={introTab.moreFull}
          className="ml-2 whitespace-nowrap text-[13px] font-bold text-pink-700 hover:text-pink-600"
        >
          {introTab.more} ›
        </CardLink>
      </p>
    </div>
  );

  /** 1行ぶんの中身（写真やバッジ＋文＋右端の小さい文字） */
  const rowInner = (r: Row) => (
    <>
      {r.lead}
      <span className="min-w-0 flex-1 truncate text-[13.5px] text-slate-700">{r.text}</span>
      {r.tail && <span className="flex-shrink-0 text-[12px] text-slate-500">{r.tail}</span>}
    </>
  );

  /**
   * 開いた中身。上の2行＋いちばん下の行（右端に「すべて見る」）。isHidden のときは HTML には入れるが見せない。
   * ★ 第1131便: 3件目がある（写メ日記）ときは、いちばん下の行の左に出す＝高さは2件のときと同じ。
   * ★ 第1133便: 口コミのタブは、いちばん下の行の左にお店の総合評価（ratingNode）を出す。
   */
  const renderPanel = (t: (typeof CARD_TABS)[number], l: Loaded, isHidden: boolean) => {
    const rows = l.status === 'ready' ? l.rows : [];
    const third = rows[CARD_TAB_ROWS] ?? null;
    return (
    <div id={isHidden ? undefined : panelId} hidden={isHidden} className="px-2 pb-1">
      <div className="min-h-[64px]">
        {l.status === 'loading' && <p className="h-16 flex items-center text-[13.5px] text-slate-500">読み込み中…</p>}
        {l.status === 'error' && <p className="h-16 flex items-center text-[13.5px] text-slate-500">読み込めませんでした。下のリンクからご覧ください。</p>}
        {l.status === 'ready' && l.rows.length === 0 && <p className="h-16 flex items-center text-[13.5px] text-slate-500">下のリンクからご覧ください。</p>}
        {rows.slice(0, CARD_TAB_ROWS).map((r) => (
          <CardLink
            key={r.key}
            href={r.href}
            onClick={(e) => e.stopPropagation()}
            className="flex h-8 min-w-0 items-center gap-2 border-b border-slate-100"
          >
            {rowInner(r)}
          </CardLink>
        ))}
      </div>
      <div className="flex h-8 min-w-0 items-center justify-end gap-2">
        {third && (
          <CardLink href={third.href} onClick={(e) => e.stopPropagation()} className="flex h-8 min-w-0 flex-1 items-center gap-2">
            {rowInner(third)}
          </CardLink>
        )}
        {t.key === 'review' && ratingNode && (
          <div className="flex h-8 min-w-0 flex-1 items-center gap-1.5 overflow-hidden">{ratingNode}</div>
        )}
        <CardLink
          href={`/salon/${salonId}/${t.path}`}
          onClick={(e) => e.stopPropagation()}
          aria-label={t.moreFull}
          className="flex-shrink-0 text-[13px] font-bold text-pink-700 hover:text-pink-600"
        >
          {t.more} ›
        </CardLink>
      </div>
    </div>
    );
  };

  return (
    // ★ 第1156便: 見出しの行を、上の線とカードの下の縁のちょうど真ん中に置く。
    //   TOP のカードは下の余白が 7px（ShuffledSalons の pb-[7px]）なので、行を 36 → 43px にして、閉じているときはその 7px を打ち消す
    //   （カードの高さは変わらない）。下線 2px のぶんは上に 2px 足して釣り合わせる。
    <div className={`-mx-2 border-t border-slate-200${open ? '' : ' -mb-[7px]'}`} onClick={(e) => e.stopPropagation()}>
      <div className="flex h-[43px]">
        {CARD_TABS.map((t) => {
          const n = countOf[t.key];
          const active = open === t.key;
          // ★ お店紹介は数のバッジを出さない
          const badge = t.key === 'intro' ? '' : badgeText(n);
          return (
            <button
              key={t.key}
              type="button"
              disabled={n <= 0}
              aria-expanded={active}
              aria-controls={panelId}
              aria-label={t.key === 'intro' ? t.label : `${t.label} ${n}${t.unit}`}
              onClick={() => pick(t.key)}
              // ★ 2026-10-19: タブが5つになりスマホ幅で「写メ…」と切れたため、等幅（flex-1）→ 中身の幅＋余りを分ける（flex-auto）。
              //   すき間も gap-1 → gap-0.5。長い名前（写メ日記・クーポン）が先に削られないようにする。
              //   ★ 画面幅 380px 未満（360px の Android・旧 iPhone SE）は文字 11px・バッジの余白を詰める。
              //     実測: 写メ日記 99+・口コミ 99+ でも、タブの行 295px まで切れない（12px のままだと 320px で切れた）。
              className={`flex-auto min-w-0 box-border h-[43px] pt-0.5 px-0.5 flex items-center justify-center gap-0.5 whitespace-nowrap border-b-2 text-xs max-[380px]:text-[11px] font-bold transition-colors ${
                n <= 0
                  ? 'border-transparent text-slate-300 cursor-default'
                  : active
                    ? TAB_ACTIVE_COLOR[t.key]
                    : `border-transparent text-slate-600 ${TAB_HOVER_COLOR[t.key]}`
              }`}
            >
              <span className="truncate">{t.label}</span>
              {badge && (
                <span className={`flex-shrink-0 box-border min-w-[18px] h-4 rounded-[4px] border bg-white px-1 max-[380px]:px-0.5 text-center text-[10px] font-bold leading-[14px] ${BADGE_COLOR[t.key]}`}>
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ★ 第1128便: 写メ日記は閉じていても HTML に入れておく（hidden）。開いたらそのまま見せる */}
      {hasDiaryRows && renderPanel(diaryTab, { status: 'ready', rows: diaryRows }, open !== 'diary')}
      {tab && loaded && !(open === 'diary' && hasDiaryRows) && renderPanel(tab, loaded, false)}
      {/* ★ 2026-10-19: お店紹介も閉じていても HTML に入れておく（hidden） */}
      {intro && renderIntro(open !== 'intro')}
    </div>
  );
}
