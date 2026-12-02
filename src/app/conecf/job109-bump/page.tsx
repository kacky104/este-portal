'use client';

import { useCallback, useState } from 'react';
import { when, useLoadOnMount } from '../conecfClientUtil';
import Link from 'next/link';
import { ConecfShell } from '../ConecfShell';
import { useConecfHref } from '../ConecfBase';
import { useToast } from '@/app/components/useToast';
import { getConecfJob109Bump, saveConecfJob109Bump, runConecfJob109BumpNow, type ConecfJob109Bump } from '@/app/actions/conecfJob109Bump';
import { JOB109_BUMP_TIMES_MAX, job109MinLabel, job109OutcomeText } from '@/lib/job109Bump';

// コネックエフ「はじ風 上位表示」（第2073便・2026-12-02・カッキーさん）。ベンリーの「はじめての風俗アルバイト（上位表示）」と同じことをする。
// ★ 運営が /admin で ON にした店だけ（サイト自動更新一覧の中）。★ 時刻は朝6時はじまりの1日（夜中は「翌0時」…）
// ★ 決めた時刻ごとに、相手の画面で「本日の上位表示可能数 あと◯回」を読み、残っていれば1回押す（0回なら押さない）

const CARD = 'bg-white border border-slate-200 shadow-[0_1px_2px_rgba(31,35,51,0.05)]';
// ★ 時刻は時と分のプルダウンで選ぶ（バニラ店長ブログと同じ）。値は朝6時はじまりの分（6:00 = 360 … 翌5:59 = 1799）
const HOURS = Array.from({ length: 24 }, (_, i) => 6 + i);
const hourLabel = (h: number) => (h >= 24 ? `翌${h - 24}時` : `${h}時`);
function TimePick({ value, onChange }: { value: number; onChange: (m: number) => void }) {
  const h = Math.floor(value / 60), m = value % 60;
  return (
    <span className="inline-flex items-center gap-1">
      <select value={h} onChange={(e) => onChange(Number(e.target.value) * 60 + m)} className="border border-slate-300 bg-white px-1.5 py-1">
        {HOURS.map((x) => <option key={x} value={x}>{hourLabel(x)}</option>)}
      </select>
      <select value={m} onChange={(e) => onChange(h * 60 + Number(e.target.value))} className="border border-slate-300 bg-white px-1.5 py-1">
        {Array.from({ length: 60 }, (_, i) => i).map((x) => <option key={x} value={x}>{String(x).padStart(2, '0')}分</option>)}
      </select>
    </span>
  );
}

function Editor({ v, onToast, reload }: { v: ConecfJob109Bump; onToast: (m: string) => void; reload: () => void }) {
  const href = useConecfHref();
  const [auto, setAuto] = useState(v.auto);
  const [times, setTimes] = useState<number[]>(v.timesMin);
  const [addAt, setAddAt] = useState(1441);   // 翌0:01
  const [busy, setBusy] = useState(false);

  const addTime = () => {
    if (times.includes(addAt)) { onToast('その時刻はもう入っています'); return; }
    if (times.length >= JOB109_BUMP_TIMES_MAX) { onToast(`時刻は${JOB109_BUMP_TIMES_MAX}個までです`); return; }
    setTimes((ts) => [...ts, addAt].sort((x, y) => x - y));
  };
  const save = async () => {
    setBusy(true);
    const res = await saveConecfJob109Bump({ auto, timesMin: [...new Set(times)].sort((x, y) => x - y) });
    setBusy(false);
    onToast(res.ok ? '保存しました' : res.error);
    if (res.ok) reload();
  };
  const now = async () => {
    setBusy(true);
    const r = await runConecfJob109BumpNow();
    setBusy(false);
    onToast(r.ok ? 'はじめての風俗アルバイトの上位表示を始めました（1〜2分で終わります）' : r.error);
    if (r.ok) setTimeout(reload, 90_000);
  };

  return (
    <div className="space-y-4">
      {!v.hasLogin && (
        <div className="border border-amber-300 bg-amber-50 p-4 text-[14px] leading-relaxed text-amber-900">
          はじめての風俗アルバイトのメールアドレス・パスワードがまだ登録されていません。先に<Link href={href('/sites')} className="mx-1 font-bold underline">ID・パスワード登録</Link>で「はじめての風俗アルバイト」を登録してください。
        </div>
      )}
      <section className={`${CARD} space-y-3 p-5`}>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className={`text-[17px] font-bold ${v.auto ? 'conecf-glint' : 'text-violet-700'}`}>上位表示の時刻</h2>
          <span className={`border px-2 py-0.5 text-[12px] font-bold ${v.auto ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-slate-300 bg-slate-50 text-slate-500'}`}>{v.auto ? '自動 ON' : '自動 OFF'}</span>
          <button type="button" disabled={busy || !v.hasLogin} onClick={now} className="ml-auto bg-violet-600 px-4 py-2 text-[14px] font-bold text-white disabled:opacity-40">今すぐ1回押す</button>
        </div>
        <div className="grid gap-1 text-[13px] text-slate-600 sm:grid-cols-2">
          <div>最後に押した：<b className="text-slate-800">{when(v.lastAt)}</b></div>
          <div>最後の結果：{job109OutcomeText(v.lastOutcome)}</div>
          {v.lastRemaining !== null && <div>最後に見た本日の残り：<b className="text-slate-800">{v.lastRemaining}回</b></div>}
        </div>
        <p className="text-[13px] leading-relaxed text-slate-600">
          決めた時刻が来るたびに、はじめての風俗アルバイトの「本日の上位表示可能数」を確かめ、残っていれば1回押します（残りが0回なら押しません）。
          回数は午前0時に戻ります。押したあと10分は押せません（はじめての風俗アルバイトの決まり）。1日は朝6時はじまりです（夜中の0時〜5時台は「翌0時」〜「翌5時」で選びます）。
        </p>
        <div className="text-[13px] font-bold text-slate-700">時刻（{times.length}個・{JOB109_BUMP_TIMES_MAX}個まで）</div>
        <div className="flex flex-wrap gap-1.5">
          {times.length === 0 && <span className="text-[13px] text-slate-400">まだ入っていません（下で選んで足してください）</span>}
          {times.map((t) => (
            <span key={t} className="inline-flex items-center gap-1 border border-violet-300 bg-violet-50 px-2 py-0.5 text-[13px] text-violet-800">
              {job109MinLabel(t)}
              <button type="button" onClick={() => setTimes((ts) => ts.filter((x) => x !== t))} className="text-violet-400 hover:text-rose-600" aria-label={job109MinLabel(t) + 'を消す'}>×</button>
            </span>
          ))}
          {times.length > 0 && <button type="button" onClick={() => setTimes([])} className="px-1 text-[12px] text-slate-500 underline">すべて消す</button>}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[13px] text-slate-600">
          <span>1つ足す：</span>
          <TimePick value={addAt} onChange={setAddAt} />
          <button type="button" onClick={addTime} className="border border-violet-400 px-3 py-1 text-violet-700">足す</button>
        </div>
        <p className="text-[12.5px] leading-relaxed text-slate-500">
          ベンリーでも押している場合は、二重に押さないよう、ベンリー側の上位表示を止めてから自動を ON にしてください。
        </p>
      </section>

      <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-slate-200 bg-white/95 px-5 py-3 text-[14px]">
        <label className="flex items-center gap-2 font-bold"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> 自動で押す</label>
        <button type="button" disabled={busy} onClick={save} className="bg-violet-600 px-5 py-2 font-bold text-white disabled:opacity-40">保存</button>
      </div>
    </div>
  );
}

export default function ConecfJob109BumpPage() {
  const { toast, showToast } = useToast();
  const [v, setV] = useState<ConecfJob109Bump | null | undefined>(undefined);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await getConecfJob109Bump();
    if (!r.ok) { setError(r.error); return; }
    setV(r.data); setError('');
  }, []);
  useLoadOnMount(load);
  return (
    <ConecfShell current="job109Bump" title="はじ風 上位表示" toast={toast}>
      {() => (
        <div className="space-y-4 pb-24">
          {error && <div className={`${CARD} p-5 text-[14px] text-slate-500`}>読み込めませんでした（{error}）</div>}
          {!error && v === undefined && <div className={`${CARD} p-5 text-[14px] text-slate-400`}>読み込み中…</div>}
          {v === null && <div className={`${CARD} p-5 text-[14px] text-slate-500`}>はじめての風俗アルバイトの上位表示は、まだ使えるようになっていません。「運営お問い合わせ」からご連絡ください。</div>}
          {v && <Editor key={String(v.lastAt) + String(v.readAt)} v={v} onToast={showToast} reload={load} />}
        </div>
      )}
    </ConecfShell>
  );
}
