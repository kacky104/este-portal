'use client';

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { crmStaffViewLink } from '@/app/actions/crmStaffView';
import { safeAction } from './CrmBase';

// フクエスCRM 設定「スタッフ用ページ」（第2183便・2026-12-23・アロマメイ様のご要望）。
// ★ 部屋の空き状況だけを見られる、見るだけのページの専用アドレスを出す・作り直す・止める。
// ★ 使えるアドレスはいつも1つ。作り直すと前のアドレスは開けない（スタッフさんが辞めたときに使う）。
export function StaffViewSection({ salonId }: { salonId: number }) {
  const [state, setState] = useState<{ ready: boolean; url: string | null; createdAt: string | null; showNames: boolean } | null>(null);
  const [img, setImg] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [sure, setSure] = useState<'' | 'issue' | 'stop'>('');
  const [busy, setBusy] = useState(false);
  const day = (iso: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'numeric', day: 'numeric' }).format(new Date(iso));

  const run = async (action: 'issue' | 'stop' | 'names_on' | 'names_off') => {
    setBusy(true); setErr(''); setMsg('');
    const r = await safeAction(crmStaffViewLink(salonId, action));
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    setState({ ready: r.ready, url: r.url, createdAt: r.createdAt, showNames: r.showNames });
    setImg(r.url ? await QRCode.toDataURL(r.url, { width: 480, margin: 2, errorCorrectionLevel: 'M' }) : '');
    setSure('');
    if (action === 'names_on') setMsg('女子の名前を出すようにしました。');
    if (action === 'names_off') setMsg('女子の名前を出さないようにしました。');
    if (action === 'issue' && r.url) setMsg('新しいアドレスにしました。前のアドレスは開けません。');
    if (action === 'stop' && r.ready) setMsg('止めました。今までのアドレスは開けません。');
  };

  useEffect(() => {
    let alive = true;
    safeAction(crmStaffViewLink(salonId, 'get')).then(async (r) => {
      if (!alive) return;
      if (!r.ok) { setErr(r.error); return; }
      const qr = r.url ? await QRCode.toDataURL(r.url, { width: 480, margin: 2, errorCorrectionLevel: 'M' }) : '';
      if (!alive) return;
      setState({ ready: r.ready, url: r.url, createdAt: r.createdAt, showNames: r.showNames });
      setImg(qr);
    });
    return () => { alive = false; };
  }, [salonId]);

  const copy = async () => {
    if (!state?.url) return;
    try { await navigator.clipboard.writeText(state.url); setMsg('アドレスをコピーしました。'); } catch { setErr('コピーできませんでした。下のアドレスを長押しでコピーしてください'); }
  };

  const printIt = () => {
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>部屋の状況</title></head><body style="text-align:center;font-family:sans-serif;padding:24px"><p style="font-size:20px;font-weight:bold">部屋の空き状況（スタッフ用）</p><img src="${img}" style="width:300px;height:300px"><p style="font-size:13px;color:#555">スマホで読み取ると、部屋の空き状況が開きます</p><script>window.onload=function(){window.print()}<\/script></body></html>`);
    w.document.close();
  };

  return (
    <section className="border border-slate-200 bg-white p-5">
      <h2 className="text-[17px] font-black text-slate-800">スタッフ用ページ（部屋の空き状況）</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-slate-600">
        補充をするスタッフさん向けの、見るだけのページです。部屋ごとの今日の予約の時間が、タイムラインで分かります。
      </p>
      <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[13px] leading-relaxed text-slate-600">
        <li>出るのは、部屋・予約の時間・部屋メモだけです（お客様の名前・料金は出ません）。</li>
        <li>女子の名前は、下の「女子の名前を出す」に☑を入れたときだけ出ます。</li>
        <li>ボタンは無く、ログインも要りません。</li>
        <li>女子の「出勤情報」で、その日の部屋を選んでおいてください。</li>
        <li>スタッフさんが辞めたときは「作り直す」を押してください（前のアドレスは開けなくなります）。</li>
      </ul>

      {err && <p className="mt-3 text-[13px] font-bold text-rose-600">{err}</p>}
      {msg && <p className="mt-3 text-[13px] font-bold text-emerald-700">{msg}</p>}

      {state === null ? (
        <p className="mt-3 text-[13px] text-slate-400">{err ? '' : '読み込み中…'}</p>
      ) : !state.ready ? (
        <p className="mt-3 border border-dashed border-slate-300 px-3 py-2 text-[13px] text-slate-500">準備中です。もうしばらくお待ちください。</p>
      ) : !state.url ? (
        <button type="button" disabled={busy} onClick={() => run('issue')} className="mt-3 bg-indigo-600 px-4 py-2 text-[13px] font-bold text-white disabled:opacity-50">
          スタッフ用ページを作る
        </button>
      ) : (
        <div className="mt-3 border border-slate-200 p-3 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {img && <img src={img} alt="スタッフ用ページのQRコード" className="mx-auto h-[160px] w-[160px]" />}
          {state.createdAt && <p className="mt-1 text-[12px] font-bold text-slate-600">作成日：{day(state.createdAt)}（いま使えるのはこれだけ）</p>}
          <p className="mt-0.5 break-all text-[11px] text-slate-500">{state.url}</p>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <a href={state.url} target="_blank" rel="noopener noreferrer" className="bg-indigo-600 px-3 py-1.5 text-[12px] font-bold text-white">ページを開いてみる</a>
            <button type="button" onClick={copy} className="border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-bold text-slate-600">アドレスをコピー</button>
            {img && <button type="button" onClick={printIt} className="border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-bold text-slate-600">印刷用に開く</button>}
            <button type="button" onClick={() => setSure(sure === 'issue' ? '' : 'issue')} className="border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-bold text-slate-500">作り直す</button>
            <button type="button" onClick={() => setSure(sure === 'stop' ? '' : 'stop')} className="border border-slate-300 bg-white px-3 py-1.5 text-[12px] font-bold text-slate-500">止める</button>
          </div>
          {/* ★ 第2190便（アロマメイ様）: 女子の名前を出す・出さない。押すとすぐ変わる（「保存する」は要らない）。アドレスは変わらない */}
          <label className="mt-3 flex cursor-pointer items-center justify-center gap-2 border-t border-slate-200 pt-3 text-[13px] font-bold text-slate-700">
            <input type="checkbox" className="h-5 w-5 accent-indigo-600" checked={state.showNames} disabled={busy}
              onChange={(e) => run(e.target.checked ? 'names_on' : 'names_off')} />
            女子の名前を出す（部屋の名前の下と、予約の帯の中に出ます）
          </label>
          {sure !== '' && (
            <div className="mt-2 border border-amber-300 bg-amber-50 p-2 text-[12px] leading-relaxed text-amber-900">
              <p className="font-bold">
                {sure === 'issue'
                  ? '作り直すと、今のアドレス（QR）は開けなくなります。スタッフさんに新しいアドレスを伝え直してください。'
                  : '止めると、今のアドレス（QR）は開けなくなります。また使うときは、作り直してください。'}
              </p>
              <div className="mt-1 flex justify-center gap-2">
                <button type="button" disabled={busy} onClick={() => run(sure)} className="bg-amber-600 px-3 py-1 font-bold text-white disabled:opacity-50">{sure === 'issue' ? '作り直す' : '止める'}</button>
                <button type="button" onClick={() => setSure('')} className="border border-slate-300 bg-white px-3 py-1 font-bold text-slate-600">やめておく</button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
