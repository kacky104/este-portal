'use client';

import { ConecfShell } from './ConecfShell';
import { ConecfHome } from './ConecfHome';
import { CastLinkProgress } from '@/app/components/CastLinkProgress';
import { useConecfHref } from './ConecfBase';
import { useToast } from '@/app/components/useToast';
import { useState } from 'react';
import { enableConecf } from '@/app/actions/conecf';
import { CONECF_OPTION_LINE, SET_PLAN_APPLY_LINE } from '@/lib/setPlan';
import { FUKUES_ORIGIN } from '@/lib/crmHost';
import { ConecfOpsNotices, useConecfOpsNotices } from './ConecfOpsNotices';
import { DiaryOnlyCard } from './DiaryOnlyCard';

// コネックエフのホーム（第395便 1a → 第396便 1b で連携の状態を足した）。

// ★★ 「コネックエフに切り替える」（第399便・カッキーさんの決定）。★ 押す前に、何が変わるかを言う。
// ★★ 第1241便（カッキーさん）: セット（コネックエフ＋フクエスCRM・月額22,000円 税込）を契約していない店には、
//   切り替えるボタンの代わりに料金と「お申し込みは運営へ」を出す（canSwitch=false）。サーバー（enableConecf）でも止めている。
function SwitchCard({ enabledAt, canSwitch, staff, applyHref, onToast }: { enabledAt: string | null; /** ★ 第2144便: 運営スタッフとして操作中 */ staff: boolean; canSwitch: boolean; applyHref: string; onToast: (m: string) => void }) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [released, setReleased] = useState(false);
  const staffReady = !staff || (agreed && released);
  const [done, setDone] = useState<string | null>(enabledAt);
  // ★ 第400便: 駅ちかから反映が残っているとき、止めてよいかを聞く
  const [reading, setReading] = useState<string[] | null>(null);

  // ★ 第411便（カッキーさん）: 切り替え済みの帯は出さない（★ ベンリーに寄せて上をすっきり）。★ 切り替え前の案内だけ残す
  if (done) return null;

  if (!canSwitch) {
    return (
      <div className="bg-white border-2 border-indigo-200 px-5 py-4 space-y-3">
        <p className="text-[16px] font-black text-indigo-800">コネックエフは、フクエスCRMの無料オプションです</p>
        <p className="text-[14px] text-slate-600 leading-relaxed">
          いまは見るだけです。{CONECF_OPTION_LINE}{SET_PLAN_APPLY_LINE}ご契約後に切り替えられます。
        </p>
        <a href={applyHref} className="inline-block px-5 py-2.5 bg-gradient-to-r from-indigo-700 to-indigo-500 text-white text-[15px] font-bold">
          運営に申し込む
        </a>
      </div>
    );
  }

  const onGo = async (stopRead = false) => {
    setBusy(true);
    const res = await enableConecf({ stopRead, ...(staff ? { staffConfirmed: agreed && released } : {}) });
    setBusy(false);
    if (!res.ok) {
      if (res.readingSites && res.readingSites.length > 0) { setReading(res.readingSites); return; }
      onToast(res.error); return;
    }
    setDone(res.enabledAt); setAsk(false);
    onToast('コネックエフに切り替えました');
    window.location.reload();
  };

  return (
    <div className="bg-white border-2 border-indigo-200 px-5 py-4 space-y-3">
      <p className="text-[16px] font-black text-indigo-800">コネックエフに切り替えましょう</p>
      <p className="text-[14px] text-slate-600 leading-relaxed">
        いまは見るだけです。切り替えると、セラピスト・写真・出勤をコネックエフから各サイトへ反映できます。
      </p>
      {!ask ? (
        <button type="button" onClick={() => setAsk(true)} className="px-5 py-2.5 bg-gradient-to-r from-indigo-700 to-indigo-500 text-white text-[15px] font-bold">
          コネックエフに切り替える
        </button>
      ) : (
        <div className="border border-amber-300 bg-amber-50 px-4 py-3 space-y-2.5">
          <p className="text-[14px] font-bold text-amber-900">切り替えますか？</p>
          {/* ★ 第2018便（2026-11-14・カッキーさん）: 誤って押した店（コネクト様 11/12）で、駅ちかで書いた出勤・写メ日記がフクエスに入らなくなった。うっかり押しにくくする */}
          {/* ★ 第2018便（2026-11-14）: 誤って押した店（コネクト様 11/12）で、駅ちかで書いた出勤・写メ日記がフクエスに入らなくなった。うっかり押しにくくする
              ★ 第2043便（2026-11-23・カッキーさん）: 文章を端的に（言うことは同じ） */}
          <div className="border border-rose-300 bg-rose-50 px-3 py-2.5 text-[13.5px] text-rose-800 leading-relaxed">
            <b>これからはコネックエフで出勤を上げます。フクエスから写メ日記を上げます。</b>
            <br />駅ちかで入力を続ける場合は、切り替えないでください。
          </div>
          <ul className="text-[13.5px] text-amber-900/90 leading-relaxed list-disc pl-5 space-y-0.5">
            {/* ★ 2026-11-14・カッキーさん: 他社の連携サービスと同じサイトへ二重に書き込まないため（他社の名前は出さない） */}
            <li>他社の連携サービスをお使いの場合は、解除が必要です（運営が代わりに解除できます。切り替える前にご連絡ください）。</li>
            <li>元に戻すときは、運営までご連絡ください。</li>
          </ul>
          {reading && (
            <div className="border border-rose-300 bg-rose-50 px-3 py-2.5 text-[13.5px] text-rose-800 leading-relaxed">
              現在、<b>{reading.join('・')}</b>から出勤などを反映させています。{reading.join('・')}からの反映を止めてコネックエフからの反映に切り替えますか？
            </div>
          )}
          {staff && (
            <div className="border border-slate-300 bg-white px-3 py-2.5 space-y-2 text-[14px] font-bold text-slate-800">
              <p className="text-[12.5px] text-slate-500">運営スタッフの確認（お店の画面には出ません）</p>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 h-5 w-5 flex-none accent-indigo-600" />
                お店から、切り替えの了承をもらいました
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" checked={released} onChange={(e) => setReleased(e.target.checked)} className="mt-0.5 h-5 w-5 flex-none accent-indigo-600" />
                他社の連携サービスは、解除済みか、使っていません
              </label>
            </div>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={() => { setAsk(false); setAgreed(false); setReleased(false); setReading(null); }} disabled={busy} className="px-4 py-2 border border-slate-300 bg-white text-[14px] font-bold text-slate-600">やめる</button>
            <button type="button" onClick={() => void onGo(reading !== null)} disabled={busy || !staffReady} className="px-5 py-2 bg-indigo-600 text-white text-[14px] font-bold disabled:opacity-50">
              {busy ? '切り替えています…' : reading ? '反映を止めて切り替える' : '切り替える'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ConecfHomePage() {
  const { toast, showToast } = useToast();
  const href = useConecfHref();
  // ★ 第2167便（カッキーさん）: 運営からのお知らせ。PC（xl 以上）は右の欄、それより狭い画面はいちばん上に最新3件。読むのは1回
  const { notices: opsNotices } = useConecfOpsNotices();
  const hasNotices = opsNotices.length > 0;
  return (
    <ConecfShell current="home" title="ホーム" toast={toast} wide>
      {(access) => (
        <div className={hasNotices ? 'max-w-[1500px] xl:grid xl:grid-cols-[minmax(0,1fr)_420px] xl:items-start xl:gap-5' : 'max-w-5xl'}>
        <div className="space-y-3 min-w-0">
          {hasNotices && <div className="xl:hidden"><ConecfOpsNotices notices={opsNotices} variant="top" /></div>}
          {/* ★ 第411便: 「◯◯ 様」の帯は外した（★ 店舗名はサイドバーに出ている。★ はじめての方へはサイドバーから） */}
          <SwitchCard
            enabledAt={access.enabledAt}
            canSwitch={access.contract}
            staff={access.staff === true}
            applyHref={`${FUKUES_ORIGIN}/mypage?tab=support&apply=crm`}
            onToast={showToast}
          />
          {/* ★ 第2293便（カッキーさん）: 契約店で、切り替える前のお店だけ。写メ日記だけフクエスで書いて駅ちかへ載せる、をお店が選ぶ */}
          {!access.enabledAt && access.contract && access.salonId != null && <DiaryOnlyCard salonId={access.salonId} staff={access.staff === true} onToast={showToast} />}
          {/* ★ 第884便（カッキーさん）: セラピストページ連携の連携率と未連携の一覧。第1776便: その下に連携済みの方も */}
          <CastLinkProgress salonId={access.salonId} editHref={(id) => href(`/girls/${id}`)} onToast={showToast} guideHref={href('/cast-guide')} aboutHref={href('/cast-about')} showLinked viewHref={(id) => href(`/cast-view/${id}`)} />
          <ConecfHome salonId={access.salonId} enabled={!!access.enabledAt} stopped={!!access.enabledAt && !access.contract} onToast={showToast} />
        </div>
        {hasNotices && <aside className="hidden xl:block"><ConecfOpsNotices notices={opsNotices} variant="side" /></aside>}
        </div>
      )}
    </ConecfShell>
  );
}
