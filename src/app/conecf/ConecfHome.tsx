'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getMediaOverview, setMediaLinkMode } from '@/app/actions/mediaCredentials';
import { getDiaryReadiness } from '@/app/actions/diaryForward';
import { workProblemShort, type WorkProblem } from '@/lib/workProblem';
import { consentRecheckNotice, conecfConsentNeededNotice } from '@/lib/mediaConsent';
import { loginRejectNoticeText } from '@/lib/loginAutoPause';
import { useConecfHref } from './ConecfBase';
import { getConecfDiaryMixedBanner } from '@/app/actions/conecfDiaryMixed';
import { diaryMixedBannerText, diaryMixedBannerDismissKey } from '@/lib/diaryMixedPeriod';
import { getConecfSlotMirrorStuck } from '@/app/actions/conecfSlotMirror';
import { getConecfPlaceholder } from '@/app/actions/conecfGirls';
import { slotMirrorStuckDismissKey, slotMirrorStuckIds, slotMirrorStuckShouldShow } from '@/lib/slotMirrorGiveUp';

// コネックエフのホーム（第396便・1b・2026-09-17）。
//
// ★★ フクエスリンクのホーム（MediaHome）とは【作りを分けた】。
//   ★ コネックエフは入力する場所がコネックエフだけ（設計メモ §1）。★ 「駅ちかから反映／フクエスから反映」の選択を置かない。
//   ★ サイトごとに「更新する／更新しない」だけ。★ 裏の仕組み（link_mode）は同じ（write / none）。
// ★ 状態の出どころは getMediaOverview（MediaHome と同じ）。★ ここで数えない・決めない。
// ★ フクエスは同じ仕組みの中にあるので、常に「更新中」（★ 第452便で言い方を揃えた）。

type Site = {
  provider: string;
  slot: number;
  label: string;
  direction: string;
  canSwitch: boolean;
  autoOn: boolean;
  hasCredential: boolean;
  needsConsent: boolean;
  /** ★ 第1287便: いまの同意が【読むだけ（フクエスリンクの文）】。「取り直し」ではなく「ご同意が必要」と言う */
  consentReadOnly?: boolean;
  /** ★ 第1294便: ID・パスワードを一時停止しているだけ（登録は残っている） */
  credentialPaused?: boolean;
  /** ★ 第1378便: 「ID・パスワードが違う」ために自動で止めた（続けてログインできなかった） */
  credentialRejected?: boolean;
  capabilities: string[];
  /** ★ 第1275便: いまうまくいっていないこと。無ければ null */
  problem?: WorkProblem | null;
};

type Overview = { therapistCount: number; sites: Site[] };

const CARD = 'bg-white border border-slate-200 shadow-[0_1px_2px_rgba(31,35,51,0.05)]';

// ★ 第1872便（カッキーさん「全体の見た目を良くする」）: 状態は色つきの丸＋短い言葉の「札」で出す。説明は1行・短く。
function StatusPill({ tone, children }: { tone: 'ok' | 'off' | 'warn' | 'bad'; children: React.ReactNode }) {
  const cls = {
    ok: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    off: 'bg-slate-100 text-slate-500 ring-slate-200',
    warn: 'bg-amber-50 text-amber-800 ring-amber-200',
    bad: 'bg-rose-50 text-rose-700 ring-rose-200',
  }[tone];
  const dot = { ok: 'bg-emerald-500', off: 'bg-slate-400', warn: 'bg-amber-500', bad: 'bg-rose-500' }[tone];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12.5px] font-bold ring-1 ${cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden />
      {children}
    </span>
  );
}

/** ★ 第1700便（B-3）: 「10/28 14:36」。読めなければ空 */
function fmtWhen(iso: string | null | undefined): string {
  const t = Date.parse(String(iso ?? ''));
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// ★ 第756便（カッキーさん）: enabled=false（コネックエフに切り替える前）は【見るだけ】。
//   ★ 更新しているサイトは 0、各サイトは「更新していません」（駅ちかだけ「フクエスリンクで反映中」を出す）、ボタンは出さない。
//   ★ 切り替える前に「コネックエフから更新する」を押せて向きが変わる穴を塞ぐ。
// ★ 第1294便: stopped=true（切り替え済みで、セットのご契約が確認できない店＝保存と各サイトへの更新を止めている）は「更新中」と言わない。
export function ConecfHome({ salonId, enabled = true, stopped = false, onToast }: { salonId: number | null; enabled?: boolean; stopped?: boolean; onToast: (m: string) => void }) {
  const href = useConecfHref();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  // ★ 第1496便（カッキーさん）: 写メ日記がサイトに届かない方（駅ちかと結びついていない／エステ魂の了承が未確認）
  type Person = { id: number; name: string };
  //   ★ 出すのは駅ちかだけ。エステ魂の「了承が未確認」は、魂セラピストを始めていない方まで並んでしまう（始めているかは DB に無い）ので出さない（カッキーさん）
  const [diaryReady, setDiaryReady] = useState<{ ekichikaUnlinked: Person[] } | null>(null);

  // ★★ 第1697便（A-4・カッキーさん）: 写メ日記の移行期間の帯（期限の3日前〜当日／期限後7日間・未投稿が居るときだけ）。
  //   閉じたらこの端末では出さない（鍵に期限の日が入っている＝延長したらまた出る）。決めごとは lib/diaryMixedPeriod.ts
  type MixedBanner = { key: string; title: string; body: string };
  const [mixedBanner, setMixedBanner] = useState<MixedBanner | null>(null);
  useEffect(() => {
    if (salonId == null || !enabled || stopped) return;
    let alive = true;
    getConecfDiaryMixedBanner().then((r) => {
      if (!alive || !r.ok || !r.data.banner) return;
      const b = r.data.banner;
      const key = diaryMixedBannerDismissKey(r.data.salonId, b.lastDay);
      try { if (window.localStorage.getItem(key) === '1') return; } catch { /* 使えない端末では毎回出す */ }
      setMixedBanner({ key, ...diaryMixedBannerText(b) });
    }).catch(() => { /* ★ 読めなければ帯を出さないだけ */ });
    return () => { alive = false; };
  }, [salonId, enabled, stopped]);
  // ★★ 第1698便（A-3・カッキーさん）: 駅ちかの枠2以降に自動で登録できていない方（24時間で3回うまくいかず、試すのをやめた方）。
  //   ★ 出すのは店舗様が直せる理由の方だけ（直せないものは運営だけ）。閉じたらこの端末では出さない／新しい方が増えたらまた出る
  type Stuck = { slot: number; therapistId: number; name: string; reason: string };
  const [stuck, setStuck] = useState<{ key: string; ids: string[]; people: Stuck[] } | null>(null);
  // ★ 第1723便（カッキーさん）: セラピスト既定画像（写真が無い子に使う画像）が未設定の店に、ホームで気づいてもらう。
  //   無いと、写真の無い新人のプロフィール・ジャンルが駅ちかに入らない（駅ちかは1枚目の写真が無いと保存しない・第1549便）。
  //   null＝まだ読んでいない／true＝未設定。閉じるボタンは付けない（設定すれば消える）。
  const [placeholderMissing, setPlaceholderMissing] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    void getConecfPlaceholder().then((r) => { if (alive && r.ok) setPlaceholderMissing(!r.data.url); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (salonId == null || !enabled || stopped) return;
    let alive = true;
    getConecfSlotMirrorStuck().then((r) => {
      if (!alive || !r.ok || r.data.people.length === 0) return;
      const key = slotMirrorStuckDismissKey(r.data.salonId);
      const ids = slotMirrorStuckIds(r.data.people);
      let dismissed: string[] | null = null;
      try {
        const raw = window.localStorage.getItem(key);
        const v = raw ? JSON.parse(raw) : null;
        dismissed = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null;
      } catch { /* 使えない端末では毎回出す */ }
      if (!slotMirrorStuckShouldShow(ids, dismissed)) return;
      setStuck({ key, ids, people: r.data.people });
    }).catch(() => { /* ★ 読めなければ帯を出さないだけ */ });
    return () => { alive = false; };
  }, [salonId, enabled, stopped]);
  const closeStuck = () => {
    if (stuck) { try { window.localStorage.setItem(stuck.key, JSON.stringify(stuck.ids)); } catch { /* 覚えられなくても閉じる */ } }
    setStuck(null);
  };

  const closeMixedBanner = () => {
    if (mixedBanner) { try { window.localStorage.setItem(mixedBanner.key, '1'); } catch { /* 覚えられなくても閉じる */ } }
    setMixedBanner(null);
  };

  useEffect(() => {
    if (salonId == null || !enabled) return;
    let alive = true;
    getDiaryReadiness({ salonId }).then((r) => {
      if (!alive || !r.ok || !r.data.applies) return;
      setDiaryReady({ ekichikaUnlinked: r.data.ekichikaUnlinked });
    }).catch(() => { /* ★ 読めなければ帯を出さないだけ */ });
    return () => { alive = false; };
  }, [salonId, enabled]);

  useEffect(() => {
    if (salonId == null) return;
    let alive = true;
    getMediaOverview({ salonId, service: 'conecf' }).then((res) => {   // ★ 第1287便: 同意はコネックエフの文で見る
      if (!alive) return;
      if (res.ok) setData(res.data as Overview);
      else setError(res.error);
    }).catch(() => { if (alive) setError('読み込めませんでした'); });
    return () => { alive = false; };
  }, [salonId]);

  const onSet = async (s: Site, mode: 'write' | 'none') => {
    if (salonId == null) return;
    setBusy(s.provider + '#' + s.slot);
    const res = await setMediaLinkMode({ salonId, provider: s.provider, slot: s.slot, mode });
    if (res.ok) {
      const back = await getMediaOverview({ salonId, service: 'conecf' });
      if (back.ok) setData(back.data as Overview);
      onToast(mode === 'write'
        ? `${s.label}への更新を始めました。出勤の自動更新は「出勤をサイトへ」で設定してください`
        : `${s.label}への更新をやめました。いつでも戻せます`);
    } else {
      onToast(res.error);
    }
    setBusy('');
  };

  if (salonId == null) {
    return <div className={`${CARD} p-5 text-[14px] text-slate-500`}>店舗が選ばれていません。</div>;
  }
  if (error) {
    return <div className={`${CARD} p-5 text-[14px] text-slate-500`}>連携の状態を読み込めませんでした（{error}）。しばらくして開き直してください。</div>;
  }

  const sites = data?.sites ?? [];
  // ★ 第1287便: 「取り直し」（古い版）と「読むだけの同意のまま」（フクエスリンクから切り替えた店）を言い分ける。
  //   ★ 後者の帯は切り替えたあとだけ（★ 切り替える前は見るだけ。フクエスリンクとしては同意済み）。
  const recheck = sites.filter((s) => s.needsConsent && !s.consentReadOnly);
  const needAgree = enabled ? sites.filter((s) => s.needsConsent && s.consentReadOnly) : [];
  const updating = sites.filter((s) => s.direction === 'write' && !s.needsConsent);
  // ★ 第1378便（カッキーさん）: 「ID・パスワードが違う」ために自動で止めた枠。開いたとき、いちばん上で分かるように。
  //   ★ メールを見ないオーナー様もいるので、画面で言う。入れ直して保存すると再開して、この帯は消える。
  const rejected = sites.filter((s) => s.credentialRejected);
  const slotName = (s: Site) => s.label + (s.slot > 1 ? `（枠${s.slot}）` : '');

  return (
    <div className="space-y-3">
      {/* ── 第1378便: ID・パスワードが違うため、ログインを止めている（赤）── */}
      {rejected.length > 0 && (
        <div className="border-2 border-rose-300 bg-rose-50 px-4 py-3">
          <p className="text-[15.5px] font-black text-rose-700">{loginRejectNoticeText(rejected.map(slotName)).title}</p>
          <p className="mt-1 text-[14px] text-rose-900/80 leading-relaxed">{loginRejectNoticeText(rejected.map(slotName)).body}</p>
          <Link href={href('/sites')} className="inline-block mt-2.5 px-3 py-1.5 border border-rose-400 bg-white text-[13.5px] font-bold text-rose-700 hover:bg-rose-100">ID・パスワードを入れ直す</Link>
        </div>
      )}

      {/* ── 同意の取り直し（琥珀）── */}
      {recheck.length > 0 && (
        <div className="border border-amber-300 bg-amber-50 px-4 py-3">
          <p className="text-[15px] font-bold text-amber-800">{consentRecheckNotice(recheck.map((x) => x.label)).title}</p>
          <p className="mt-1 text-[14px] text-amber-900/80 leading-relaxed">{consentRecheckNotice(recheck.map((x) => x.label)).body}</p>
          <Link href={href('/sites')} className="inline-block mt-2 text-[14px] font-bold text-amber-800 underline underline-offset-4">ID・パスワード登録を開く ›</Link>
        </div>
      )}

      {/* ── 第1287便: 読むだけの同意（フクエスリンク）のまま切り替えた店（琥珀）── */}
      {needAgree.length > 0 && (
        <div className="border border-amber-300 bg-amber-50 px-4 py-3">
          <p className="text-[15px] font-bold text-amber-800">{conecfConsentNeededNotice(needAgree.map((x) => x.label)).title}</p>
          <p className="mt-1 text-[14px] text-amber-900/80 leading-relaxed">{conecfConsentNeededNotice(needAgree.map((x) => x.label)).body}</p>
          <Link href={href('/sites')} className="inline-block mt-2 text-[14px] font-bold text-amber-800 underline underline-offset-4">ID・パスワード登録を開く ›</Link>
        </div>
      )}

      {/* ── 第1698便（A-3）: 駅ちかの枠2以降に自動で登録できていない方（琥珀・閉じられる）── */}
      {stuck && (() => {
        const labelOf = (slot: number) => {
          const site = (data?.sites ?? []).find((x) => x.provider === 'ekichika' && x.slot === slot);
          return site ? slotName(site) : '駅ちか（枠' + slot + '）';
        };
        const slots = [...new Set(stuck.people.map((p) => p.slot))];
        return (
          <div className="relative border border-amber-300 bg-amber-50 px-4 py-3 pr-10">
            <p className="text-[15px] font-bold text-amber-800">{slots.map(labelOf).join('・')}に自動で登録できていない方がいます</p>
            <ul className="mt-1 space-y-0.5 text-[14px] text-amber-900/80 leading-relaxed">
              {stuck.people.map((p) => (
                <li key={p.slot + '-' + p.therapistId}>
                  ・<b className="font-bold">{p.name}</b> さん{slots.length > 1 ? `（${labelOf(p.slot)}）` : ''} — {p.reason}
                </li>
              ))}
            </ul>
            <p className="mt-1 text-[13.5px] text-amber-900/70 leading-relaxed">直すと、次の周から自動の登録を再開します。</p>
            <Link href={href('/girls/sync')} className="inline-block mt-2 text-[14px] font-bold text-amber-800 underline underline-offset-4">セラピスト登録状況一覧を開く ›</Link>
            <button type="button" onClick={closeStuck} aria-label="閉じる"
              className="absolute top-2 right-2 w-8 h-8 flex items-center justify-center text-[18px] leading-none text-amber-700 hover:bg-amber-100">×</button>
          </div>
        );
      })()}

      {/* ── 第1697便（A-4）: 写メ日記の移行期間の期限（琥珀・閉じられる）── */}
      {mixedBanner && (
        <div className="relative border border-amber-300 bg-amber-50 px-4 py-3 pr-10">
          <p className="text-[15px] font-bold text-amber-800">{mixedBanner.title}</p>
          <p className="mt-1 text-[14px] text-amber-900/80 leading-relaxed">{mixedBanner.body}</p>
          <Link href={href('/diary')} className="inline-block mt-2 text-[14px] font-bold text-amber-800 underline underline-offset-4">写メ日記転送を開く ›</Link>
          <button type="button" onClick={closeMixedBanner} aria-label="閉じる"
            className="absolute top-2 right-2 w-8 h-8 flex items-center justify-center text-[18px] leading-none text-amber-700 hover:bg-amber-100">×</button>
        </div>
      )}

      {/* ── 第1496便: 写メ日記が駅ちかに届かない方（琥珀）。10/14 の「新人の日記が駅ちかに載らない」を、言われる前に分かるように ── */}
      {!stopped && diaryReady && diaryReady.ekichikaUnlinked.length > 0 && (
        <div className="border border-amber-300 bg-amber-50 px-4 py-3">
          <p className="text-[15px] font-bold text-amber-800">写メ日記が駅ちかに届かない方がいます</p>
          {diaryReady.ekichikaUnlinked.length > 0 && (
            <p className="mt-1 text-[14px] text-amber-900/80 leading-relaxed">
              <b className="font-bold">駅ちか</b>: {diaryReady.ekichikaUnlinked.map((p) => p.name).join('・')}（{diaryReady.ekichikaUnlinked.length}名）
　— 駅ちかと連携していないため、投稿用アドレスを読めません。
              <Link href={href('/girls/sync')} className="ml-1 font-bold underline underline-offset-4">セラピスト登録状況一覧で連携する ›</Link>
            </p>
          )}
        </div>
      )}

      {/* ── 第1723便: セラピスト既定画像が未設定（琥珀・設定すれば消える）── */}
      {placeholderMissing === true && (
        <div className="border border-amber-300 bg-amber-50 px-4 py-3">
          <p className="text-[15px] font-bold text-amber-800">セラピスト既定画像が未設定です</p>
          <p className="mt-1 text-[14px] text-amber-900/80 leading-relaxed">
            写真が無いセラピストに使う画像です。未設定だと、写真の無い新人のプロフィールが駅ちかに入りません。「NO PHOTO」などの画像を1枚入れてください。
          </p>
          <Link href={href('/girls/placeholder')} className="inline-block mt-2 text-[14px] font-bold text-amber-800 underline underline-offset-4">セラピスト既定画像を設定する ›</Link>
        </div>
      )}

      {/* ★★ 第442便（カッキーさん）: 出勤の自動更新の赤い帯はやめた。
          ★ 同じことを、下の【そのサイトの行】に1行で出している（第437便）。★ 二重に出さない。 */}

      {/* ── 数 ── */}
      <div className="grid grid-cols-2 gap-3">
        <Link href={href('/girls')} className={`${CARD} group flex items-center gap-3 px-4 py-3.5 hover:border-indigo-300`}>
          <span className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-pink-50 text-pink-500">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="12" cy="8" r="4" /><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1" /></svg>
          </span>
          <div className="min-w-0">
            <div className="text-[12px] font-bold text-slate-400">セラピスト</div>
            <div className="text-[22px] font-black leading-tight text-slate-800 tabular-nums">
              {data ? data.therapistCount : '—'}<span className="ml-0.5 text-[13px] font-bold text-slate-400">名</span>
            </div>
          </div>
        </Link>
        <div className={`${CARD} flex items-center gap-3 px-4 py-3.5`}>
          <span className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-indigo-50 text-indigo-500">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16" /><path d="M3 21v-5h5" /><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8" /><path d="M21 3v5h-5" /></svg>
          </span>
          <div className="min-w-0">
            <div className="text-[12px] font-bold text-slate-400">更新しているサイト</div>
            <div className="text-[22px] font-black leading-tight text-slate-800 tabular-nums">
              {data ? (enabled && !stopped ? updating.length + 1 : 0) : '—'}<span className="ml-0.5 text-[13px] font-bold text-slate-400">サイト</span>
            </div>
          </div>
        </div>
      </div>

      {/* ── サイトごとの状態 ── */}
      <div className={CARD}>
        <div className="flex items-center justify-between px-4 pt-4 pb-2.5">
          <p className="text-[15px] font-black text-slate-800">各サイトの状態</p>
          <Link href={href('/sites')} className="text-[13px] font-bold text-indigo-600 hover:underline">ID・パスワード登録 ›</Link>
        </div>
        <ul className="divide-y divide-slate-100 border-t border-slate-100">
          <li className="px-4 py-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <b className="text-[15px] font-black text-slate-800">フクエス</b>
            {/* ★ 第721便（カッキーさん）: 写メ日記はフクエスから投稿だが、利用者に分かりやすいよう並べて出す */}
            {/* ★ 第769便（カッキーさん）: スマホは 1行目 サイト名／2行目 送るもの／3行目 状態 */}
            <div className="basis-full sm:basis-auto">
              <span className="inline-block text-[12px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5">出勤・セラピスト・写メ日記・今すぐ・お知らせ</span>
            </div>
            <span className="sm:ml-auto">
              {stopped
                ? <StatusPill tone="warn">止めています</StatusPill>
                : enabled
                  ? <StatusPill tone="ok">更新中</StatusPill>
                  : <StatusPill tone="off">更新していません</StatusPill>}
            </span>
          </li>

          {!data && <li className="px-4 py-3 text-[14px] text-slate-400">読み込み中…</li>}

          {sites.map((s) => {
            const k = s.provider + '#' + s.slot;
            let status: { text: string; tone: 'ok' | 'off' | 'warn' | 'bad' };
            let action: React.ReactNode = null;
            /** ★ 第437便: 状態の下に出す1行（★ 直し方まで書く） */
            let note: { text: string; tone: string; link: { href: string; label: string } | null } | null = null;

            if (!enabled) {
              // ★ 第756便: 切り替える前は見るだけ。★ 駅ちかから反映中だけは事実として出す
              status = s.direction === 'read'
                ? { text: 'フクエスリンクで反映中', tone: 'warn' }
                : { text: '更新していません', tone: 'off' };
            } else if (s.needsConsent) {
              status = { text: s.consentReadOnly ? 'ご同意が必要です' : '同意の取り直しが必要です', tone: 'warn' };
              action = <Link href={href('/sites')} className="text-[13.5px] font-bold text-indigo-600 underline underline-offset-4">開く</Link>;
            } else if (!s.hasCredential && s.credentialRejected) {
              // ★ 第1378便: 自動で止めた枠は、理由を言う（店舗様が自分で止めた「一時停止中」と分ける）
              status = { text: 'ID・パスワードが違います', tone: 'bad' };
              action = <Link href={href('/sites')} className="text-[13.5px] font-bold text-indigo-600 underline underline-offset-4">入れ直す</Link>;
            } else if (!s.hasCredential && s.credentialPaused) {
              // ★ 第1294便: 一時停止しただけの枠を「未登録」と言わない（登録は残っている。再開は ID・パスワード登録から）
              status = { text: '一時停止中', tone: 'off' };
              action = <Link href={href('/sites')} className="text-[13.5px] font-bold text-indigo-600 underline underline-offset-4">開く</Link>;
            } else if (!s.hasCredential) {
              status = { text: 'ID・パスワード未登録', tone: 'off' };
              action = <Link href={href('/sites')} className="text-[13.5px] font-bold text-indigo-600 underline underline-offset-4">登録する</Link>;
            } else if (s.direction === 'write') {
              // ★★ 第437便（カッキーさん）: 「更新中（出勤の自動更新は未設定）」＋「更新しない」は、
              //   ★ いまの状態なのか、押すと何が起きるのかが読み取れない（★ 実際に迷った）。
              //   → 状態は【コネックエフから更新中】の1つだけ。出勤の自動更新は【別の行】で直し方まで出す。
              //   → ボタンは押したあとの結果が分かる言葉（★ 「更新を止める」）にする。
              // ★ 第1294便: 止めている店（セットのご契約が確認できない）は、送っていないので「更新中」と言わない
              status = stopped ? { text: '止めています', tone: 'warn' } : { text: '更新中', tone: 'ok' };
              action = (
                <button type="button" disabled={busy !== ''} onClick={() => void onSet(s, 'none')}
                  className="px-3 py-1.5 border border-slate-300 bg-white text-[13px] font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40">
                  {busy === k ? '変えています…' : '更新を止める'}
                </button>
              );
              // ★★★ 第1275便: うまくいっていないことがあれば、それを先に言う（「自動で更新しています」と言い切らない）。
              //   ★ 自動が切られた店に「未設定です」と出していた（＝設定し忘れに見える）。「止まりました」と言う。
              //   ★ 詳しい説明と直し方は行き先の画面が出す。ここは1行と行き先だけ。
              note = stopped
                ? { text: 'フクエスCRMのご契約が確認できないため止めています', tone: 'text-amber-700', link: null }
                : s.problem
                ? {
                    // ★ 第1700便（B-3）: 自動が止まったときは、いつ止まったかも添える
                    text: workProblemShort(s.problem) + (s.problem.kind === 'auto_off' && fmtWhen(s.problem.at) ? `（${fmtWhen(s.problem.at)}）` : ''),
                    // ★ 第2083便: 相手サイトのメンテナンス等は赤にしない（お店の方に直すことが無い）
                    tone: s.problem.kind === 'site_down' ? 'text-amber-700' : 'text-rose-700',
                    link: s.problem.kind === 'site_down' ? null : s.problem.kind === 'login'
                      ? { href: href('/sites'), label: 'ID・パスワードを確認する' }
                      : { href: href('/schedule/sync') + `?site=${s.provider}_${s.slot ?? 1}`, label: s.problem.kind === 'auto_off' ? '再開する' : '確認する' },
                  }
                : s.autoOn
                  ? { text: '出勤は自動更新中', tone: 'text-slate-500', link: null }
                  : { text: '出勤の自動更新が未設定', tone: 'text-rose-700', link: { href: href('/schedule/sync') + `?site=${s.provider}_${s.slot ?? 1}`, label: '設定する' } };
            } else if (s.direction === 'read') {
              status = { text: 'フクエスリンクで反映中', tone: 'warn' };
              action = (
                <button type="button" disabled={busy !== ''} onClick={() => void onSet(s, 'write')}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-[13px] font-bold disabled:opacity-40">
                  {busy === k ? '変えています…' : 'コネックエフから更新する'}
                </button>
              );
            } else if ((s.provider === 'zenkoku' || s.provider === 'suguru') && !s.canSwitch) {   // ★ 第2174便: 公式HP（すぐるくん）も
              // ★ 第1770便（カッキーさん）: 全国エステランキングは、出勤の反映ができあがるまで「更新する」を出さない（押せない）
              status = { text: '準備中', tone: 'off' };
            } else {
              status = { text: '更新していません', tone: 'off' };
              action = (
                <button type="button" disabled={busy !== ''} onClick={() => void onSet(s, 'write')}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-[13px] font-bold disabled:opacity-40">
                  {busy === k ? '変えています…' : '更新する'}
                </button>
              );
            }

            return (
              <li key={k} className="px-4 py-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <b className="text-[15px] font-black text-slate-800">{s.label}</b>
                {s.capabilities.length > 0 && (
                  <div className="basis-full sm:basis-auto">
                    {/* ★ 第769便（カッキーさん）: 駅ちかはココア（店長ブログ）にも送れるので最後に足す */}
                    <span className="inline-block text-[12px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5">{[...s.capabilities, ...(s.provider === 'ekichika' ? ['ココア'] : [])].join('・')}</span>
                  </div>
                )}
                <span className="sm:ml-auto"><StatusPill tone={status.tone}>{status.text}</StatusPill></span>
                {action && <span className="ml-auto sm:ml-0">{action}</span>}
                {note && (
                  <span className={`basis-full text-[12.5px] font-bold ${note.tone} sm:pl-0`}>
                    {note.text}
                    {note.link && (
                      <Link href={note.link.href} className="ml-2 font-bold text-indigo-600 underline underline-offset-4">{note.link.label} ›</Link>
                    )}
                  </span>
                )}
              </li>
            );
          })}

          {data && sites.length === 0 && (
            <li className="px-4 py-3 text-[14px] text-slate-500">
              まだどのサイトも登録されていません。<Link href={href('/sites')} className="font-bold text-indigo-600 underline underline-offset-4">ID・パスワード登録</Link>から始めてください。
            </li>
          )}
        </ul>
      </div>
    </div>
  );
}
