'use client';

// ★ 第1928便（2026-11-11・カッキーさん「エステ魂も駅ちかみたいに」）: エステ魂の集客アピールの設定画面（枠ごと）。
//   中身は今までの一覧のカード（SlotCard）をそのまま置いた
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useState } from 'react';
import { useLoadOnMount } from '../../../conecfClientUtil';
import { ConecfShell } from '../../../ConecfShell';
import { useConecfHref } from '../../../ConecfBase';
import { useToast } from '@/app/components/useToast';
import { getConecfBump, getEsutamaAppealRows, saveEsutamaAppealRow, runEsutamaAppealRowNow, saveEsutamaAppealAll, stopEsutamaAppealAll, saveEsutamaAppealWeekTimes, type ConecfBumpSlot, type EsutamaAppealRowSlot } from '@/app/actions/conecfBump';
import { APPEAL_WEEK_KEYS, APPEAL_WEEK_LABEL, APPEAL_WEEK_TIMES_MAX, appealBusinessWeekKey, type AppealWeekKey, type AppealWeekTimes } from '@/lib/esutamaAppealWeek';
import { ESUTAMA_APPEAL_ALL_SLUG, esutamaAppealRowFromSlug, esutamaAppealRowLabel, ESUTAMA_APPEAL_INTERVAL_CHOICES } from '@/lib/esutamaAppealRows';
import { ScheduleEditor, type ScheduleSaveInput } from '../../ScheduleEditor';
import { SITES, SlotCard } from '../../BumpParts';
import { conecfConfirm } from '@/app/conecf/ConecfConfirm';
import { parseBumpTimesText } from '@/lib/ekichikaBump';

function Body({ slotNo, enabled, onToast }: { slotNo: number; enabled: boolean; onToast: (m: string) => void }) {
  const href = useConecfHref();
  const [data, setData] = useState<{ slot: ConecfBumpSlot | null; many: boolean } | undefined>(undefined);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const res = await getConecfBump('esutama');
    if (!res.ok) { setError(res.error); return; }
    setData({ slot: res.data.slots.find((x) => x.slot === slotNo) ?? null, many: res.data.slots.length > 1 }); setError('');
  }, [slotNo]);
  useLoadOnMount(load);
  return (
    <div className="space-y-3 pb-40">
      <Link href={href('/bump')} className="inline-flex items-center gap-1 text-[15px] font-bold text-slate-500 hover:text-slate-700">← 上位表示設定の一覧へ</Link>
      {error && <div className="bg-white border border-slate-200 p-5 text-[14px] text-slate-500">読み込めませんでした（{error}）</div>}
      {!error && data === undefined && <div className="bg-white border border-slate-200 p-5 text-[14px] text-slate-400">読み込み中…</div>}
      {!error && data && !data.slot && <div className="bg-white border border-slate-200 p-5 text-[14px] text-slate-500">エステ魂の枠{slotNo}は登録されていません。</div>}
      {!error && data?.slot && (
        <SlotCard key={[data.slot.enabled, data.slot.startMin, data.slot.endMin, data.slot.intervalMin].join(':')}
          site={SITES.esutama} s={data.slot} many={data.many} enabled={enabled} onToast={onToast} onSaved={load} />
      )}
    </div>
  );
}

// ★ 第1930便: 行ごと（/bump/esutama/shop・coupon・exp）。タイマー更新／時刻指定更新は駅ちかの枠と同じ部品
function RowBody({ rowKey, enabled, onToast }: { rowKey: string; enabled: boolean; onToast: (m: string) => void }) {
  const href = useConecfHref();
  const [row, setRow] = useState<EsutamaAppealRowSlot | null | undefined>(undefined);
  const [allRows, setAllRows] = useState<EsutamaAppealRowSlot[]>([]); // ★ 第2136便: 3つまとめて保存するときに使う
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const res = await getEsutamaAppealRows();
    if (!res.ok) { setError(res.error); return; }
    if (!res.data.ready) { setError('準備中です（運営事務局までご連絡ください）'); return; }
    setRow(res.data.rows.find((x) => x.rowKey === rowKey) ?? null); setAllRows(res.data.rows); setError('');
  }, [rowKey]);
  useLoadOnMount(load);
  const label = esutamaAppealRowLabel(rowKey);
  if (error) return <div className="bg-white border border-slate-200 p-5 text-[16px] text-slate-500">読み込めませんでした（{error}）</div>;
  if (row === undefined) return <div className="bg-white border border-slate-200 p-5 text-[16px] text-slate-400">読み込み中…</div>;
  if (row === null) return <div className="bg-white border border-slate-200 p-5 text-[16px] text-slate-500">見つかりませんでした。<Link href={href('/bump')} className="underline">一覧へ</Link></div>;
  // ★ 第2070便（オイルクエスト様「どちらで動いているか分からない」）: 曜日ごとの時刻が入っている日は、そちらで押す。上の表示とタブの注記に出す
  const week = row.weekTimes ?? null;
  const filledDays = week ? APPEAL_WEEK_KEYS.filter((k) => (week[k]?.length ?? 0) > 0) : [];
  const todayKey = appealBusinessWeekKey(new Date());
  const todayN = week?.[todayKey]?.length ?? 0;
  const activeOverride = filledDays.length === 0 ? undefined : {
    label: todayN > 0 ? `曜日ごとの時刻指定・今日は${APPEAL_WEEK_LABEL[todayKey]}曜の${todayN}回` : `今日（${APPEAL_WEEK_LABEL[todayKey]}曜）は${row.times ? `時刻指定・${row.times.length}回` : 'タイマー'}`,
    note: (filledDays.length === APPEAL_WEEK_KEYS.length ? '毎日「曜日ごとの時刻指定」で押しているため、このタブの設定は使っていません。'
      : `${filledDays.map((k) => APPEAL_WEEK_LABEL[k]).join('・')}曜は「曜日ごとの時刻指定」で押します（このタブは使いません）。`),
  };
  return (
    <div className="space-y-3">
    <ScheduleEditor activeOverride={activeOverride} key={[row.enabled, row.startMin, row.endMin, row.intervalMin, (row.times ?? []).join(',')].join('|')}
      s={row} enabled={enabled} onToast={onToast} onSaved={load}
      name={label} siteName="エステ魂" defaultQuota={10} choices={ESUTAMA_APPEAL_INTERVAL_CHOICES}
      heading={<>エステ魂　<span className="text-violet-600">集客アピール（{label}）</span></>}
      save={(i) => saveEsutamaAppealRow({ row: rowKey, ...i })}
      run={() => runEsutamaAppealRowNow({ row: rowKey })} what="アピール"
      extraTab={row.weekTimes ? {
        label: '曜日ごとの時刻指定',
        content: <WeekTimesEditor rowKey={rowKey} week={row.weekTimes} allRows={allRows} enabled={enabled} onToast={onToast} onSaved={load} />,
      } : undefined} />
    </div>
  );
}

// ★★ 第2137便（2026-12-19・オイルクエスト様のご要望）: 3つまとめて（/bump/esutama/all）。店舗情報・クーポン情報・お店体験談に同じ設定を入れる。
//   画面に出すのは店舗情報の設定。3つがそろっていないときは、その旨と「保存で置き換わる」確認を出す
function AllBody({ enabled, onToast }: { enabled: boolean; onToast: (m: string) => void }) {
  const href = useConecfHref();
  const [rows, setRows] = useState<EsutamaAppealRowSlot[] | undefined>(undefined);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const res = await getEsutamaAppealRows();
    if (!res.ok) { setError(res.error); return; }
    if (!res.data.ready || res.data.rows.length === 0) { setError('準備中です（運営事務局までご連絡ください）'); return; }
    setRows(res.data.rows); setError('');
  }, []);
  useLoadOnMount(load);
  if (error) return <div className="bg-white border border-slate-200 p-5 text-[16px] text-slate-500">読み込めませんでした（{error}）<Link href={href('/bump')} className="ml-2 underline">一覧へ</Link></div>;
  if (rows === undefined) return <div className="bg-white border border-slate-200 p-5 text-[16px] text-slate-400">読み込み中…</div>;
  const base = rows[0];
  const names = rows.map((x) => esutamaAppealRowLabel(x.rowKey)).join('・');
  const sig = (x: EsutamaAppealRowSlot) => (x.times ? 't' + x.times.join(',') : [x.startMin, x.endMin, x.intervalMin].join(':'));
  const diff = rows.filter((x) => sig(x) !== sig(base));
  const weekDiff = rows.some((x) => !sameWeek(x.weekTimes ?? {}, base.weekTimes ?? {}));
  // ★ 第2138便: どのタブが違うのかを書く。7曜日とも曜日ごとの時刻があれば、タイマー／時刻指定の違いは動きに関係しない
  const diffWhat = rows.every((x) => x.times) ? '「時刻指定更新」の時刻' : '「タイマー更新」「時刻指定更新」の設定';
  const tabUnused = rows.every((x) => weekDays(x.weekTimes ?? {}) === APPEAL_WEEK_KEYS.length);
  const allOn = rows.every((x) => x.enabled);
  const someOn = rows.some((x) => x.enabled);
  const rems = rows.map((x) => (x.countStale ? (x.quota ?? 10) : x.remaining));
  const s: ConecfBumpSlot = {
    ...base, enabled: allOn, hasCredential: rows.every((x) => x.hasCredential), linkOff: rows.some((x) => x.linkOff),
    remaining: rems.some((x) => x === null) ? null : Math.min(...(rems as number[])), countStale: false,
    lastAt: rows.map((x) => x.lastAt).filter((x): x is string => !!x).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null,
  };
  const save = async (i: ScheduleSaveInput) => {
    // ★ 「止める」は、それぞれの時刻・時間帯を残したまま止めるだけ（店舗情報の設定で上書きしない）
    if (allOn && !i.enabled) return stopEsutamaAppealAll();
    if (diff.length > 0 && !(await conecfConfirm(`今は3つの設定が同じではありません。${names}のすべてが、この画面の設定に置き換わります。よろしいですか？`, { ok: '置き換える' }))) return { ok: false as const, error: '保存していません' };
    return saveEsutamaAppealAll({ enabled: i.enabled ? true : null, startMin: i.startMin, endMin: i.endMin, intervalMin: i.intervalMin, times: i.times ?? [] });
  };
  const hasWeek = rows.some((x) => weekDays(x.weekTimes ?? {}) > 0);
  const todayKey = appealBusinessWeekKey(new Date());
  const todayN = base.weekTimes?.[todayKey]?.length ?? 0;
  const activeOverride = !hasWeek ? undefined : {
    label: weekDiff ? '曜日ごとの時刻指定・3つの時刻は別々'
      : todayN > 0 ? `曜日ごとの時刻指定・今日は${APPEAL_WEEK_LABEL[todayKey]}曜の${todayN}回` : `今日（${APPEAL_WEEK_LABEL[todayKey]}曜）は曜日ごとの時刻なし`,
    note: '「曜日ごとの時刻指定」に時刻が入っている曜日は、そちらで押します（このタブの設定は使いません）。',
  };
  return (
    <div className="space-y-3">
      <p className="border border-violet-200 bg-violet-50 px-4 py-3 text-[16px] font-bold text-slate-700 leading-relaxed">
        ここで保存すると、{names}の3つが同じ設定になります。
        {weekDiff && <span className="block text-[15px] text-amber-800">「曜日ごとの時刻指定」の時刻が、3つで違います。下に出ているのは{esutamaAppealRowLabel(base.rowKey)}の時刻です。</span>}
        {diff.length > 0 && (tabUnused
          ? <span className="block text-[15px] font-normal text-slate-500">{diffWhat}が3つで違いますが、毎日「曜日ごとの時刻指定」で押しているため、今は使っていません。</span>
          : <span className="block text-[15px] text-amber-800">{diffWhat}が、3つで違います。下に出ているのは{esutamaAppealRowLabel(base.rowKey)}の設定です。</span>)}
        {someOn && !allOn && <span className="block text-[15px] text-amber-800">今、自動更新中なのは{rows.filter((x) => x.enabled).map((x) => esutamaAppealRowLabel(x.rowKey)).join('・')}だけです。</span>}
      </p>
      <ScheduleEditor activeOverride={activeOverride} key={rows.map((x) => [x.enabled, sig(x)].join('|')).join('/')}
        s={s} enabled={enabled} onToast={onToast} onSaved={load}
        name={names} siteName="エステ魂" defaultQuota={10} choices={ESUTAMA_APPEAL_INTERVAL_CHOICES}
        heading={<>エステ魂　<span className="text-violet-600">集客アピール（3つまとめて）</span></>}
        save={save} run={() => runEsutamaAppealRowNow({ row: base.rowKey, rows: rows.map((x) => x.rowKey) })} what="アピール"
        extraTab={base.weekTimes ? {
          label: '曜日ごとの時刻指定',
          content: <WeekTimesEditor all rowKey={base.rowKey} week={base.weekTimes} allRows={rows} enabled={enabled} onToast={onToast} onSaved={load} />,
        } : undefined} />
    </div>
  );
}

// ★ 第2048便（2026-11-28・オイルクエスト様のご要望）: 曜日ごとの時刻指定（月〜日それぞれ10個まで・朝6時はじまりの1日）
// ★ 第2050便: 入力を「時刻指定更新」と同じ形に（1行に1つの時刻・×で消す・＋時刻を足す）。説明文をタブの位置に合わせる
// ★ 第2136便（2026-12-19・オイルクエスト様「3つを10個、7日間設定が大変だった」）:
//   ① 3つまとめて保存（第2137便で、一覧の「3つまとめて」の画面＝all のときだけにした。行ごとの画面はその行だけ）② いまの曜日の時刻を、ほかの曜日へコピー ③ 時刻をまとめて貼り付け
const sameWeek = (a: AppealWeekTimes, b: AppealWeekTimes) => APPEAL_WEEK_KEYS.every((k) => (a[k] ?? []).join(',') === (b[k] ?? []).join(','));
const weekDays = (w: AppealWeekTimes) => APPEAL_WEEK_KEYS.filter((k) => (w[k]?.length ?? 0) > 0).length;

function WeekTimesEditor({ rowKey, week, allRows, all = false, enabled, onToast, onSaved }: {
  rowKey: string; week: AppealWeekTimes; allRows: EsutamaAppealRowSlot[]; all?: boolean; enabled: boolean; onToast: (m: string) => void; onSaved: () => void;
}) {
  // ★ 第2051便（カッキーさん）: はじめは「月」。「今日」の印と、今日の曜日へ合わせるのはやめた（保存のあとも開いている曜日のまま）
  const [tab, setTab] = useState<AppealWeekKey>('mon');
  const pad = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const [rows, setRows] = useState<Record<AppealWeekKey, string[]>>(() => Object.fromEntries(APPEAL_WEEK_KEYS.map((k) => [k, (week[k] ?? []).map(pad)])) as Record<AppealWeekKey, string[]>);
  const [busy, setBusy] = useState(false);
  const others = allRows.filter((x) => x.rowKey !== rowKey && x.weekTimes);
  const targets = all ? [rowKey, ...others.map((x) => x.rowKey)] : [rowKey];
  const [paste, setPaste] = useState('');
  const count = (k: AppealWeekKey) => rows[k].filter((v) => v.trim() !== '').length;
  const cur = rows[tab];
  const setCur = (f: (v: string[]) => string[]) => setRows((p) => ({ ...p, [tab]: f(p[tab]) }));
  /** いまの曜日の時刻を、ほかの曜日へ（置き換え） */
  const copyTo = async (days: AppealWeekKey[]) => {
    const src = cur.filter((v) => v.trim() !== '');
    if (src.length === 0) { onToast(`先に${APPEAL_WEEK_LABEL[tab]}曜日の時刻を入れてください`); return; }
    const filled = days.filter((k) => count(k) > 0 && rows[k].join(',') !== src.join(','));
    if (filled.length > 0 && !(await conecfConfirm(`${filled.map((k) => APPEAL_WEEK_LABEL[k]).join('・')}曜の今の時刻は、${APPEAL_WEEK_LABEL[tab]}曜と同じ時刻に置き換わります。よろしいですか？`, { ok: '置き換える' }))) return;
    setRows((p) => ({ ...p, ...Object.fromEntries(days.map((k) => [k, [...src]])) }));
    onToast(`${APPEAL_WEEK_LABEL[tab]}曜の${src.length}個を、${days.length === APPEAL_WEEK_KEYS.length - 1 ? 'ほかの全部の曜日' : `${days.map((k) => APPEAL_WEEK_LABEL[k]).join('・')}曜`}に入れました。「保存」で決まります`);
  };
  const addPaste = () => {
    const p = parseBumpTimesText(paste);
    if (p.times.length === 0) { onToast('読める時刻がありませんでした（「11:04 12:36」のように入れてください）'); return; }
    const merged = [...new Set([...cur.filter((v) => v.trim() !== ''), ...p.times.map(pad)])].sort();
    if (merged.length > APPEAL_WEEK_TIMES_MAX) { onToast(`合わせて${merged.length}個になります。1つの曜日に${APPEAL_WEEK_TIMES_MAX}個までです`); return; }
    setCur(() => merged); setPaste('');
    if (p.bad.length > 0) onToast(`読めなかったもの: ${p.bad.slice(0, 5).join('・')}`);
  };
  const stopped = allRows.filter((x) => targets.includes(x.rowKey) && !x.enabled);
  const save = async () => {
    const newWeek: AppealWeekTimes = Object.fromEntries(APPEAL_WEEK_KEYS.map((k) => [k, parseBumpTimesText(rows[k].join(' ')).times]).filter(([, v]) => v.length > 0));
    const replaced = others.filter((x) => targets.includes(x.rowKey) && weekDays(x.weekTimes!) > 0 && !sameWeek(x.weekTimes!, newWeek));
    if (replaced.length > 0 && !(await conecfConfirm(`${replaced.map((x) => esutamaAppealRowLabel(x.rowKey)).join('・')}に入っている曜日ごとの時刻は、この内容に置き換わります。よろしいですか？`, { ok: '置き換えて保存' }))) return;
    setBusy(true);
    const r = await saveEsutamaAppealWeekTimes({ row: rowKey, rows: targets, week: Object.fromEntries(APPEAL_WEEK_KEYS.map((k) => [k, rows[k].filter((v) => v.trim() !== '').join(' ')])) });
    setBusy(false);
    if (!r.ok) { onToast(r.error); return; }
    onToast(r.data.days > 0 ? `${targets.map(esutamaAppealRowLabel).join('・')}の曜日ごとの時刻を保存しました（${r.data.days}曜日）` : '曜日ごとの時刻を空にしました（毎日「時刻指定更新」の設定で押します）');
    onSaved();
  };
  return (
    <div className="space-y-3">
      <p className="text-[15px] text-slate-500 leading-relaxed">
        曜日ごとに{APPEAL_WEEK_TIMES_MAX}個まで入れられます（月曜の深夜1:00は「月」に 01:00）。
        <br />入れていない曜日は、「タイマー更新」「時刻指定更新」の設定で押します。
      </p>
      <div className="flex flex-wrap gap-1">
        {APPEAL_WEEK_KEYS.map((k) => (
          <button key={k} type="button" onClick={() => setTab(k)}
            className={`h-10 min-w-[56px] px-3 text-[16px] font-bold border ${k === tab ? 'bg-violet-600 text-white border-violet-600' : 'bg-white text-slate-700 border-slate-300'}`}>
            {APPEAL_WEEK_LABEL[k]}{count(k) > 0 ? `（${count(k)}）` : ''}
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between border-b border-slate-100 pb-2">
        <span className="text-[16px] font-bold text-slate-700">{APPEAL_WEEK_LABEL[tab]}曜日に押す時刻</span>
        <span className="text-[15px] text-slate-500 tabular-nums">{count(tab)}/{APPEAL_WEEK_TIMES_MAX}個</span>
      </div>
      {cur.length === 0 ? (
        <p className="text-[15px] text-slate-400">時刻なし（「タイマー更新」「時刻指定更新」の設定で押します）。</p>
      ) : (
        <ol className="space-y-1.5">
          {cur.map((v, i) => (
            <li key={i} className="flex items-center gap-2">
              <span className="w-6 text-right text-[16px] text-slate-400 tabular-nums">{i + 1}</span>
              <input type="time" step={60} value={v} disabled={!enabled}
                onChange={(e) => { const x = e.target.value; setCur((arr) => arr.map((y, j) => (j === i ? x : y))); }}
                className="w-52 px-3 py-1.5 text-[18px] border border-slate-300 bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-orange-200" />
              <button type="button" aria-label="この時刻を消す" onClick={() => setCur((arr) => arr.filter((_, j) => j !== i))}
                className="px-2 text-[16px] text-slate-400 hover:text-rose-600">×</button>
            </li>
          ))}
        </ol>
      )}
      {cur.length < APPEAL_WEEK_TIMES_MAX && (
        <button type="button" disabled={!enabled} onClick={() => setCur((arr) => [...arr, ''])}
          className="px-3 py-1.5 text-[17px] font-bold text-slate-600 border border-dashed border-slate-300 hover:bg-slate-50 disabled:opacity-40">＋ 時刻を足す</button>
      )}
      {cur.length < APPEAL_WEEK_TIMES_MAX && (
        <div className="flex items-center gap-2 flex-wrap">
          <input type="text" value={paste} onChange={(e) => setPaste(e.target.value)} disabled={!enabled} aria-label="時刻をまとめて入れる"
            placeholder="まとめて入れる（例 11:04 12:36 14:10）"
            className="min-w-0 flex-1 max-w-[420px] px-3 py-2 text-[16px] border border-slate-300 bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-orange-200" />
          <button type="button" onClick={addPaste} disabled={!enabled || !paste.trim()}
            className="px-4 py-2 text-[16px] font-bold text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40">入れる</button>
        </div>
      )}

      {/* ② ほかの曜日へコピー */}
      <div className="border border-violet-200 bg-violet-50 p-3 space-y-2">
        <p className="text-[16px] font-bold text-slate-700">{APPEAL_WEEK_LABEL[tab]}曜日の時刻を、ほかの曜日にも入れる</p>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" disabled={!enabled || count(tab) === 0} onClick={() => void copyTo(APPEAL_WEEK_KEYS.filter((k) => k !== tab))}
            className="h-10 px-4 text-[16px] font-black text-white bg-violet-600 hover:bg-violet-700 disabled:opacity-40">全部の曜日に入れる</button>
          {APPEAL_WEEK_KEYS.filter((k) => k !== tab).map((k) => (
            <button key={k} type="button" disabled={!enabled || count(tab) === 0} onClick={() => void copyTo([k])}
              className="h-10 min-w-[44px] px-2 text-[16px] font-bold text-violet-700 border border-violet-300 bg-white hover:bg-violet-100 disabled:opacity-40">{APPEAL_WEEK_LABEL[k]}</button>
          ))}
        </div>
      </div>

      {stopped.length > 0 && (
        <p className="border border-amber-300 bg-amber-50 px-3 py-2 text-[14px] font-bold text-amber-800">{stopped.map((x) => esutamaAppealRowLabel(x.rowKey)).join('・')}は自動更新が止まっています。時刻を保存しても、自動更新を始めるまで押しません。</p>
      )}
      <div className="flex items-center gap-3 flex-wrap border-t border-slate-100 pt-3">
        <button type="button" onClick={() => void save()} disabled={busy || !enabled}
          className="px-6 py-2.5 text-[17px] font-black text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40">{busy ? '保存中…' : targets.length > 1 ? `${targets.length}つまとめて保存` : '曜日ごとの時刻を保存'}</button>
        <span className="text-[16px] text-slate-500">月〜日の7曜日ぶんを、まとめて保存します。</span>
      </div>
    </div>
  );
}

export default function ConecfEsutamaBumpSlotPage() {
  const params = useParams<{ slot: string }>();
  const rowKey = esutamaAppealRowFromSlug(String(params?.slot ?? ''));
  const slotNo = Number(params?.slot);
  const { toast, showToast } = useToast();
  return (
    <ConecfShell current="bump" title="エステ魂の集客ワンクリックアピール" toast={toast}>
      {(a) => String(params?.slot ?? '') === ESUTAMA_APPEAL_ALL_SLUG ? <AllBody enabled={!!a.enabledAt} onToast={showToast} /> : rowKey ? <RowBody rowKey={rowKey} enabled={!!a.enabledAt} onToast={showToast} /> : (Number.isInteger(slotNo) && slotNo >= 1
        ? <Body slotNo={slotNo} enabled={!!a.enabledAt} onToast={showToast} />
        : <div className="bg-white border border-slate-200 p-5 text-[14px] text-slate-500">枠の指定が正しくありません。</div>)}
    </ConecfShell>
  );
}
