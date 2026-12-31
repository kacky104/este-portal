'use client';

import { useCallback, useEffect, useState } from 'react';
import { getSalonOpsStops, stopSalonOps, endSalonListing, releaseSalonOps, type OpsStopAdminRow } from '@/app/actions/opsStopAdmin';
import { opsStopLevelLabel } from '@/lib/opsStop';

// 店舗編集の「利用の停止」欄（第2217便・2026-12-31・カッキーさん）。運営本人だけが押せる（サーバーでも確かめる）。
//   ★ この欄は自分のボタンで動く（下の「保存」とは別）。押したその場で止まる・戻る。
//   ★ 第1段階「操作を止める」（入金遅れ）: 掲載・セラピストページ（/cast）・データはそのまま。
//   ★ 第2段階「掲載を終了する」（契約終了・第2219便）: 無料枠の表示へ。セラピスト・求人を非公開、公式HP を停止中、取り込みも止める。
//     操作を止めている店からも、そのまま進める。戻すときは「元に戻す」で全部戻る（第1段階だけに戻す道は無い）。
//   ★ どちらも、運営は今までどおり中に入れる。データは消さない。

const fmt = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export default function SalonOpsStopPanel({ salonId, salonName, onChanged, onListingChanged }: {
  salonId: number;
  /** ★ 第2220便: 確認の窓に店名を出す（別の店で押してしまうのを防ぐ） */
  salonName?: string | null;
  onChanged?: () => void;
  /** ★ 第2219便: 掲載の終了・その戻しで、店舗の掲載プランなどが変わった。開いている編集画面の中身が古くなるので、親に閉じてもらう */
  onListingChanged?: (message: string) => void;
}) {
  const [rows, setRows] = useState<OpsStopAdminRow[] | null>(null);
  const [ready, setReady] = useState(true);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const r = await getSalonOpsStops(salonId);
    if (!r.ok) { setMsg({ ok: false, text: r.error }); setRows([]); return; }
    setReady(r.ready);
    setRows(r.data);
  }, [salonId]);

  useEffect(() => {
    let alive = true;
    getSalonOpsStops(salonId).then((r) => {
      if (!alive) return;
      if (!r.ok) { setMsg({ ok: false, text: r.error }); setRows([]); return; }
      setReady(r.ready);
      setRows(r.data);
    }, () => { if (alive) setRows([]); });
    return () => { alive = false; };
  }, [salonId]);

  // ★ 第2220便: 確認・結果の窓の先頭に出す「どの店か」
  const who = `【${salonName?.trim() || '店名なし'}（ID: ${salonId}）】\n`;

  const active = (rows ?? []).find((r) => !r.releasedAt) ?? null;
  const history = (rows ?? []).filter((r) => r.releasedAt);

  const onStop = async () => {
    if (busy) return;
    if (!window.confirm(who + 'この店舗の操作を止めます。\n\n・マイページ・コネックエフ・フクエスCRM が開けなくなります\n・予約の電話通知が止まります\n・掲載とセラピストページはそのままです\n\n止めてよろしいですか？')) return;
    setBusy(true); setMsg(null);
    try {
      const r = await stopSalonOps({ salonId, note });
      if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
      setNote('');
      setMsg({ ok: true, text: '操作を止めました' });
      await load();
      onChanged?.();
    } catch {
      setMsg({ ok: false, text: '通信に失敗しました。もう一度お試しください' });
    } finally {
      setBusy(false);
    }
  };

  const onEnd = async () => {
    if (busy) return;
    if (!window.confirm(who + 'この店舗の掲載を終了します（無料掲載枠へ移します）。\n\n・店舗ページは、基本情報と口コミだけになります\n・セラピストと求人が、公開ページから消えます\n・公式HP（公開中のとき）が停止中になります\n・駅ちかからの取り込み・他サイトへの更新が止まります\n・マイページ・コネックエフ・フクエスCRM・セラピストページが開けなくなります\n\nデータは消えません。「元に戻す」で元どおりになります。\n終了してよろしいですか？')) return;
    setBusy(true); setMsg(null);
    try {
      const r = await endSalonListing({ salonId, note });
      // ★ 途中まで進んで失敗したときは、掲載プランなどが変わっていることがある → 編集画面を閉じてもらう（古い中身で「保存」を押さないように）
      if (!r.ok) { setMsg({ ok: false, text: r.error }); await load(); onChanged?.(); if (/停止の記録は入りました/.test(r.error)) { window.alert(who + r.error); onListingChanged?.(r.error); } return; }
      setNote('');
      const done = `掲載を終了しました（セラピスト ${r.therapists}名・求人 ${r.jobs}件を非公開にしました）`;
      setMsg({ ok: true, text: done });
      await load();
      onChanged?.();
      // ★ 第2220便: 結果は OK を押すまで出したままにする（編集画面がすぐ閉じて、読めなかったため）
      window.alert(who + done + '。\n\nOK を押すと、この編集画面を閉じて一覧を読み直します。');
      onListingChanged?.(done);
    } catch {
      setMsg({ ok: false, text: '通信に失敗しました。状態を読み直して確かめてください' });
      await load();
    } finally {
      setBusy(false);
    }
  };

  const onRelease = async () => {
    if (busy) return;
    const text = active?.level === 'ended'
      ? 'この店舗を元に戻します。\n\n・掲載プラン・求人・公式HP を、終了する前の状態に戻します\n・終了のとき非公開にしたセラピストと求人を、公開に戻します\n・マイページ・コネックエフ・フクエスCRM・セラピストページ・自動更新が使えるようになります\n\n戻してよろしいですか？'
      : 'この店舗を元に戻します（マイページ・コネックエフ・フクエスCRM・電話通知が、止める前と同じように使えます）。\n\n戻してよろしいですか？';
    if (!window.confirm(who + text)) return;
    setBusy(true); setMsg(null);
    try {
      const r = await releaseSalonOps({ salonId });
      if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
      setMsg({ ok: true, text: '元に戻しました' });
      await load();
      onChanged?.();
      if (r.wasEnded) {
        window.alert(who + '掲載を元に戻しました（掲載プラン・求人・公式HP・セラピストを、終了する前の状態に戻しました）。\n\nOK を押すと、この編集画面を閉じて一覧を読み直します。');
        onListingChanged?.('掲載を元に戻しました');
      }
    } catch {
      setMsg({ ok: false, text: '通信に失敗しました。もう一度お試しください' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`rounded-xl border p-3 space-y-2 ${active ? 'border-rose-300 bg-rose-50/60' : 'border-slate-200 bg-slate-50/50'}`}>
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-bold text-slate-500">利用の停止</span>
        {rows === null ? (
          <span className="text-[11px] text-slate-400">読み込み中…</span>
        ) : active ? (
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-600 text-white font-bold">{opsStopLevelLabel(active.level)}</span>
        ) : (
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 border border-emerald-200 font-bold">利用中</span>
        )}
      </div>

      {!ready && (
        <p className="text-[11px] text-amber-700">この欄を使うには、先に SQL（追加SQL_第2217便）を流してください。</p>
      )}

      {rows !== null && ready && active && (
        <>
          <p className="text-[11px] text-slate-600 leading-relaxed">
            {fmt(active.stoppedAt)} から{active.level === 'ended' ? '掲載を終了しています（無料掲載枠の表示）' : '止めています'}。{active.note ? `メモ：${active.note}` : ''}
          </p>
          {active.level === 'ended' && (
            <p className="text-[11px] text-rose-700 leading-relaxed">
              この下の「掲載プラン」「フクエスワーク掲載」は、ここで変えないでください（「元に戻す」が前の状態に戻します）。
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void onRelease()}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold disabled:opacity-50">
              {busy ? '処理中…' : '元に戻す'}
            </button>
            {active.level === 'ops' && (
              <button type="button" disabled={busy} onClick={() => void onEnd()}
                className="px-3 py-1.5 rounded-lg border border-rose-400 bg-white text-rose-700 text-xs font-bold disabled:opacity-50">
                掲載を終了する（無料枠へ）
              </button>
            )}
          </div>
        </>
      )}

      {rows !== null && ready && !active && (
        <>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            止めると、店舗様はマイページ・コネックエフ・フクエスCRM を開けなくなり、予約の電話通知も止まります。掲載・セラピストページ・データはそのままです。運営は今までどおり中に入れます。
          </p>
          <input type="text" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500}
            placeholder="運営だけのメモ（例：1月分 未入金・1/20 IMC より連絡）"
            className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-pink-200" />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void onStop()}
              className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold disabled:opacity-50">
              {busy ? '処理中…' : '操作を止める'}
            </button>
            <button type="button" disabled={busy} onClick={() => void onEnd()}
              className="px-3 py-1.5 rounded-lg border border-rose-400 bg-white text-rose-700 text-xs font-bold disabled:opacity-50">
              掲載を終了する（無料枠へ）
            </button>
          </div>
          <p className="text-[10px] text-slate-400 leading-relaxed">
            「操作を止める」＝入金遅れなど。掲載はそのまま。／「掲載を終了する」＝契約終了。無料掲載枠の表示（基本情報と口コミだけ）になり、セラピスト・求人は公開ページから消えます。どちらもデータは消えず、「元に戻す」で戻せます。
          </p>
        </>
      )}

      {msg && <p className={`text-[11px] ${msg.ok ? 'text-emerald-700' : 'text-rose-600'}`}>{msg.text}</p>}

      {history.length > 0 && (
        <details className="text-[11px] text-slate-500">
          <summary className="cursor-pointer">これまでの記録（{history.length}件）</summary>
          <ul className="mt-1 space-y-0.5">
            {history.map((h) => (
              <li key={h.id}>{fmt(h.stoppedAt)} 〜 {fmt(h.releasedAt)}（{opsStopLevelLabel(h.level)}）{h.note ? ` ${h.note}` : ''}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
