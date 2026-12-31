'use client';

import { useCallback, useEffect, useState } from 'react';
import { getSalonOpsStops, stopSalonOps, releaseSalonOps, type OpsStopAdminRow } from '@/app/actions/opsStopAdmin';
import { opsStopLevelLabel } from '@/lib/opsStop';

// 店舗編集の「利用の停止」欄（第2217便・2026-12-31・カッキーさん）。運営本人だけが押せる（サーバーでも確かめる）。
//   ★ この欄は自分のボタンで動く（下の「保存」とは別）。押したその場で止まる・戻る。
//   ★ 今回は第1段階（操作を止める）だけ。第2段階（掲載を終了する）は第2219便で足す。
//   ★ 止めても、掲載・セラピストページ（/cast）・データはそのまま。運営は今までどおり中に入れる。

const fmt = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export default function SalonOpsStopPanel({ salonId, onChanged }: { salonId: number; onChanged?: () => void }) {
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

  const active = (rows ?? []).find((r) => !r.releasedAt) ?? null;
  const history = (rows ?? []).filter((r) => r.releasedAt);

  const onStop = async () => {
    if (busy) return;
    if (!window.confirm('この店舗の操作を止めます。\n\n・マイページ・コネックエフ・フクエスCRM が開けなくなります\n・予約の電話通知が止まります\n・掲載とセラピストページはそのままです\n\n止めてよろしいですか？')) return;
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

  const onRelease = async () => {
    if (busy) return;
    if (!window.confirm('この店舗を元に戻します（マイページ・コネックエフ・フクエスCRM・電話通知が、止める前と同じように使えます）。\n\n戻してよろしいですか？')) return;
    setBusy(true); setMsg(null);
    try {
      const r = await releaseSalonOps({ salonId });
      if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
      setMsg({ ok: true, text: '元に戻しました' });
      await load();
      onChanged?.();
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
            {fmt(active.stoppedAt)} から止めています。{active.note ? `メモ：${active.note}` : ''}
          </p>
          <button type="button" disabled={busy} onClick={() => void onRelease()}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold disabled:opacity-50">
            {busy ? '処理中…' : '元に戻す'}
          </button>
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
          <button type="button" disabled={busy} onClick={() => void onStop()}
            className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold disabled:opacity-50">
            {busy ? '処理中…' : '操作を止める'}
          </button>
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
