'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { agreeCrmTerms } from '@/app/actions/crmTerms';
import { getCrmAccess } from '@/app/actions/crmAccess';
import type { CrmAccess } from '@/app/lib/crm/types';
import { isCrmHost } from '@/lib/crmHost';
import { createClient } from '@/app/lib/supabase/client';
import { crmDirty, crmLeaveAsk, safeAction, useCrmLinks } from './CrmBase';
import { appConfirm } from '@/app/components/AppConfirm';
import { useRouter } from 'next/navigation';
import { CrmIntro } from './CrmIntro';
import { CrmOperatorBar, CrmStaffBar } from './CrmOperatorBar';
import { CrmIncomingCalls } from './CrmIncomingCalls';

// フクエスCRM の外枠（2026-09-19）。★ 画面が増えても、入口の判定と上の帯はここ1か所。
//   ・未ログイン → オーナーログインへ
//   ・未契約 → 「有料機能です」のご案内だけ（★ 中身はサーバーも返さない）
//   ・契約中 → 上の帯（スケジュール／顧客台帳）＋中身
// ★ 運営（ADMIN）は ?salon=店舗ID で、その店を確認・操作できる（タブを移っても ?salon を引き継ぐ）。★ 第1438便: 店は帯の「店舗を選んで開く」から選ぶ（CrmOperatorBar）

export type CrmNavKey = 'schedule' | 'calls' | 'customers' | 'bookings' | 'reports' | 'money' | 'stats' | 'prices' | 'rooms' | 'settings' | 'group';

// ★ 第631便: href は CRM の中のパス。★ 実際のリンク先は useCrmLinks().href で作る（fukuescrm.com では '/customers'、本体では '/mypage/crm/customers'）。
const NAV: Array<{ key: CrmNavKey; label: string; href: string }> = [
  { key: 'schedule', label: 'スケジュール', href: '/' },
  { key: 'calls', label: '着信履歴', href: '/calls' }, // ★ 第1994便（風俗CTI の「本日着信」）
  { key: 'customers', label: '顧客台帳', href: '/customers' },
  { key: 'bookings', label: '予約一覧', href: '/bookings' },
  { key: 'reports', label: '日報', href: '/reports' },
  { key: 'money', label: '金銭授受', href: '/money' },
  { key: 'stats', label: 'レポート', href: '/stats' },
  { key: 'prices', label: '料金設定', href: '/prices' },
  { key: 'rooms', label: '部屋メモ', href: '/rooms' }, // ★ 第1443便
  { key: 'settings', label: '設定', href: '/settings' },
];
// ★ 第1325便: グループ・提携店の共有リスト。★ グループに入っている店にだけ出す（access.inGroup・サーバーが判定）。「顧客台帳」の右に置く
const NAV_GROUP: { key: CrmNavKey; label: string; href: string } = { key: 'group', label: 'グループ共有', href: '/group' };

/** 入口の判定（契約・店舗）。★ ページごとに書かない */
export function useCrmAccess(): { access: CrmAccess | null; adminSalonQuery: string } {
  const [access, setAccess] = useState<CrmAccess | null>(null);
  const [adminSalonQuery, setAdminSalonQuery] = useState('');
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search);
    const adminSalon = Number(sp.get('salon') ?? '') || undefined;
    safeAction(getCrmAccess(adminSalon)).then((a) => {
      if (!a.ok && 'needLogin' in a && a.needLogin) {
        // ★ 第2142便: 運営・スタッフが ?salon= で開いたとき、ログインのあと同じ店に戻す（番号だけ・このタブだけ）
        if (adminSalon) { try { sessionStorage.setItem('crm_next_salon', String(adminSalon)); } catch { /* 覚えられなくても進む */ } }
        // ★ 第631便: fukuescrm.com では CRM 専用のログインへ
        window.location.href = isCrmHost(window.location.hostname)
          ? '/login'
          : '/owner/login?redirectTo=' + encodeURIComponent(window.location.pathname);
        return;
      }
      if (a.ok && a.isAdmin && adminSalon) setAdminSalonQuery(`?salon=${adminSalon}`);
      setAccess(a);
    });
  }, []);
  return { access, adminSalonQuery };
}

// ★ 第1144便: 未契約の店舗様へのご案内は CrmIntro.tsx（とは → 流れ → できること → 無料との違い → はじめかた）。★ ここにあった Upsell は置き換えた

export function CrmShell({
  access, adminSalonQuery, current, children,
}: {
  access: CrmAccess | null;
  adminSalonQuery: string;
  current: CrmNavKey;
  children: (a: Extract<CrmAccess, { ok: true }>) => React.ReactNode;
}) {
  const links = useCrmLinks();
  const router = useRouter();
  if (!access) return <p className="p-10 text-center text-[14px] text-slate-400">読み込み中です…</p>;
  if (!access.ok) {
    return (
      <>
        {/* ★ 第1438便: 運営アカウントで店をまだ選んでいないときは、店を選ぶ帯だけ出す */}
        {access.operator && <CrmOperatorBar salonId={null} salonName="" />}
        {access.staff && <CrmStaffBar salonName="" />}
        <p className="whitespace-pre-line p-10 text-center text-[14px] text-slate-500">{access.error}</p>
      </>
    );
  }

  return (
    <>
      <header className="sticky top-0 z-40 bg-[#1e2a5a] text-white shadow">
        <div className="flex items-center gap-2 px-3 pt-1.5 md:gap-3 md:px-4 md:pt-3">
          <span className="flex flex-none items-center gap-1.5">
            <Image src="/crm-logo.png" alt="" width={48} height={48} className="h-5 w-5 md:h-6 md:w-6" priority />
            <span className="text-[14px] font-black tracking-wide md:text-[17px]">フクエスCRM</span>
          </span>
          <span className="truncate text-[11px] text-indigo-200 md:text-[12px]">{access.salonName}</span>
          {access.isAdmin && <span className="bg-amber-400 px-1.5 py-0.5 text-[11px] font-bold text-slate-900">{access.isStaff ? '運営スタッフ' : '運営で表示中'}</span>}
          <span className="ml-auto hidden text-[12px] text-indigo-200 sm:inline">
            {/* ★ ON/OFF 運用（9999-12-31＝期限なし）では何も出さない。期限つきのときだけ出す。 */}
            {access.crmUntil && !access.crmUntil.startsWith('9999') ? `ご契約：${access.crmUntil.replaceAll('-', '/')} まで` : ''}
          </span>
          {/* ★ 使い方・よくある質問（第648便）。別タブで開く（受付の途中でも戻れるように） */}
          {access.active && (
            <a
              href={links.special('guide')}
              target="_blank"
              rel="noopener"
              className="flex flex-none items-center gap-1 border border-indigo-300/60 px-2 py-1 text-[12px] font-bold text-indigo-100 hover:bg-white/10 md:text-[13px]"
              title="使い方・よくある質問（別タブ）"
            >
              <span aria-hidden>?</span><span className="hidden sm:inline">使い方</span>
            </a>
          )}
          {/* ★ 画面を更新（第641便・風俗CTIv2 の右上と同じ）。★ スケジュールは読み直すだけ（アラームの音の ON が消えない）。
              ★ ほかの画面は crm:refresh を受け取る人がいないので、ページごと読み直す。 */}
          {access.active && (
            <button
              type="button"
              onClick={async () => {
                if (!(await crmLeaveAsk())) return; // ★ 2026-10-09 点検#6
                const ok = window.dispatchEvent(new CustomEvent('crm:refresh', { cancelable: true }));
                if (ok) window.location.reload();
              }}
              className="flex flex-none items-center gap-1 border border-indigo-300/60 px-2 py-1 text-[12px] font-bold text-indigo-100 hover:bg-white/10 md:text-[13px]"
              title="最新の状態に読み直します"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M21 12a9 9 0 1 1-2.6-6.4" /><path d="M21 3v6h-6" />
              </svg>
              <span className="hidden sm:inline">画面を更新</span>
            </button>
          )}
          {/* ★ 2026-10-09 点検（レイアウト）: ログアウト。店舗のタブレットを共有する運用・運営が店を切り替えるときに要る。
              ★ 未保存の変更があれば先に聞く（crmLeaveOk）。行き先は fukuescrm.com なら /login、本体なら /owner/login */}
          <button
            type="button"
            onClick={async () => {
              if (!(await crmLeaveAsk())) return;
              if (!(await appConfirm('ログアウトしますか？', { ok: 'ログアウト' }))) return;
              try { await createClient().auth.signOut(); } catch { /* 失効済みでも進む */ }
              window.location.href = isCrmHost(window.location.hostname) ? '/login' : '/owner/login';
            }}
            className="flex flex-none items-center gap-1 border border-indigo-300/60 px-2 py-1 text-[12px] font-bold text-indigo-100 hover:bg-white/10 md:text-[13px]"
            title="ログアウト"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M10 17l5-5-5-5" /><path d="M15 12H3" /><path d="M21 4v16" />
            </svg>
            <span className="hidden sm:inline">ログアウト</span>
          </button>
        </div>
        {access.active ? (
          <nav className="mt-1 flex gap-0.5 overflow-x-auto px-2 [scrollbar-width:none] md:mt-2 md:gap-1 md:px-3">
            {/* ★ スマホでタブが収まらないときは横にすべらせる（第541便） */}
            {/* ★ 第1415便: 設定で「金銭授受を使う」を OFF にしたお店には、金銭授受のタブを出さない */}
            {(access.inGroup || access.groupPending ? [...NAV.slice(0, 3), NAV_GROUP, ...NAV.slice(3)] : NAV).filter((n) => n.key !== 'money' || access.moneyEnabled).filter((n) => n.key !== 'calls' || access.ctiOn).map((n) => (
              <Link
                key={n.key}
                href={links.href(n.href) + adminSalonQuery}
                aria-current={current === n.key ? 'page' : undefined}
                // ★ 2026-10-09 点検#6: 設定などに保存していない変更があるとき、タブで移る前に聞く（ソフト遷移は beforeunload が効かない）
                // ★ 第1974便: 聞くのは CRM の見た目の窓。答えを待つあいだは移動を止め、「移動する」なら自分で移る
                onClick={(e) => {
                  if (current === n.key || !crmDirty.current) return;
                  e.preventDefault();
                  const to = links.href(n.href) + adminSalonQuery;
                  void crmLeaveAsk().then((ok) => { if (ok) { crmDirty.current = false; router.push(to); } });
                }}
                // ★ 第1228便: いま開いているタブが画面の外（右）にあるときは、開いたときに見える位置へ寄せる（スマホで「設定」「料金設定」が隠れていた）
                ref={current === n.key ? (el) => { el?.scrollIntoView?.({ inline: 'center', block: 'nearest' }); } : undefined}
                className={`flex-none whitespace-nowrap px-2.5 py-1.5 text-[12px] font-bold md:px-4 md:py-2 md:text-[14px] ${
                  current === n.key ? 'bg-[#eef1f8] text-[#1e2a5a]' : 'text-indigo-200 hover:text-white'
                }`}
              >
                {n.label}
                {/* ★ 第1328便: 署名・承認の返事を待っていることがあるとき（グループ共有のタブ） */}
                {n.key === 'group' && access.groupTodo > 0 && <span className="ml-1 inline-block h-2 w-2 rounded-full bg-rose-500 align-middle" aria-label="確認が必要なことがあります" />}
              </Link>
            ))}
          </nav>
        ) : (
          <div className="h-3" />
        )}
        {/* ★ 第1438便: 運営だけ。?salon= で店を選んでいるときは黄色い「運営として『◯◯』を操作中」 */}
        {access.isStaff && <CrmStaffBar salonName={access.salonName} />}
        {access.isAdmin && !access.isStaff && <CrmOperatorBar salonId={adminSalonQuery ? access.salonId : null} salonName={access.salonName} />}
      </header>
      {!access.active ? <CrmIntro salonName={access.salonName} />
        : !access.termsOk ? <TermsGate salonId={access.salonId} />
        : children(access)}
      {/* ★ 第1686便: 着信ポップ（CTI）。契約中・規約同意済みのときだけ。★ どのタブでも出るように外枠に1つ */}
      {access.active && access.termsOk && access.ctiOn && <CrmIncomingCalls salonId={access.salonId} adminSalonQuery={adminSalonQuery} />}
    </>
  );
}

// 規約への同意（第569便）。★ 版（lib/crm/terms.ts）が決まっていて、まだ同意していない店だけに出る。
function TermsGate({ salonId }: { salonId: number }) {
  const links = useCrmLinks();
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const agree = async () => {
    setBusy(true); setErr('');
    const r = await safeAction(agreeCrmTerms(salonId));
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    window.location.reload();
  };
  return (
    <div className="mx-auto max-w-2xl px-4 py-10">
      <div className="border border-indigo-200 bg-white p-6 shadow-sm">
        <h2 className="text-[20px] font-black text-slate-800">フクエスCRMのご利用にあたって</h2>
        <p className="mt-3 text-[14px] leading-relaxed text-slate-600">
          お使いいただく前に、利用規約と顧客データの取り扱いをお読みいただき、同意をお願いします（規約が新しくなったときも、もう一度お願いしています）。
        </p>
        <ul className="mt-3 space-y-1 text-[14px]">
          <li>・<a href={links.special('terms')} target="_blank" rel="noopener" className="font-bold text-indigo-600 underline">フクエスCRM 利用規約</a></li>
          <li>・<a href={links.special('data')} target="_blank" rel="noopener" className="font-bold text-indigo-600 underline">顧客データの取り扱い</a></li>
        </ul>
        <label className="mt-4 flex cursor-pointer items-center gap-2 text-[15px] font-bold">
          <input type="checkbox" className="h-5 w-5 accent-indigo-600" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
          利用規約と顧客データの取り扱いに同意します
        </label>
        {err && <p className="mt-2 text-[13px] font-bold text-rose-600">{err}</p>}
        <button type="button" disabled={!checked || busy} onClick={agree} className="mt-4 w-full bg-indigo-600 py-3 text-[15px] font-bold text-white disabled:bg-slate-300">
          {busy ? '記録しています…' : '同意して使い始める'}
        </button>
      </div>
    </div>
  );
}
