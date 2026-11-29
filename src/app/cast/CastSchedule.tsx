'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useCastView } from './CastView';
import { getCastScheduleDay, setCastCustomerNickname, type CastScheduleBooking, type CastScheduleDay, type CastUpcomingBooking } from '@/app/actions/castSchedule';
import { CRM_NOMINATION_CLASS } from '@/app/lib/crm/types';
import { addBusinessDays, getBusinessDateJST } from '@/lib/dutyStatus';

// /cast「スケジュール」（第599便）。★ 本人の行だけのタイムライン（CRM のスケジュールと同じ見た目の軸）。
// ★ 左の枠は置かない（第600便）。待機場所（部屋）は上の「出勤」の行にバッジで出し、そのぶんタイムラインを横いっぱいに使う。女子メモは出さない。
// ★ スマホでは枠を画面の左右いっぱいまで広げる（main の px-4 を -mx-4 で打ち消す）。
// ★ 予約は 時間・指名（本／ﾌﾘｰ／ﾈｯﾄ）・お客様の名前・コース。電話番号・料金・報酬は出さない。
// ★ 指名のバッジは CRM のスケジュールと同じ色・同じ短い言い方にそろえる（第614便）。
// ★ 予約（タイムラインの枠・下の一覧）を押すと、その予約の中身をポップアップで出す（第628便）。料金・電話番号は出さない。

const HOUR_W = 64; // 1時間の幅（px）
const ROW_H = 76;

function hhmm(min: number): string {
  const h = Math.floor(min / 60);
  const m = ((min % 60) + 60) % 60;
  return `${h >= 24 ? `翌${h - 24}` : h}:${String(m).padStart(2, '0')}`;
}
function hourLabel(h: number): string {
  return h >= 24 ? `翌${h - 24}時` : `${h}時`;
}
function dayLabel(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  return `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日（${'日月火水木金土'[d.getUTCDay()]}）`;
}
/** 「10/9（金）」 */
function shortDayLabel(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}（${'日月火水木金土'[d.getUTCDay()]}）`;
}
function nowMinOf(date: string): number | null {
  const base = new Date(`${date}T00:00:00+09:00`).getTime();
  const m = Math.floor((Date.now() - base) / 60000);
  return m >= 360 && m < 1800 ? m : null;
}

// ★ 第1209便: initialDate＝最初に開く日（CRM の「LINE」ボタンのリンクから来たとき）。無ければ今日（営業日）。
// ★ 第1211便: upcoming＝今日から先の予約（近い順・親の CastTabs が読む）／newSigs＝まだ見ていなかった予約（「NEW」を付ける）。
export function CastSchedule({
  initialDate = null,
  upcoming = null,
  newSigs,
}: { initialDate?: string | null; upcoming?: CastUpcomingBooking[] | null; newSigs?: Set<string> } = {}) {
  // ★ 第1777便: オーナー様が見るだけで開いているとき
  const { viewAs } = useCastView();
  const today = useMemo(() => getBusinessDateJST(), []);
  const [date, setDate] = useState(initialDate && /^\d{4}-\d{2}-\d{2}$/.test(initialDate) ? initialDate : today);
  const [res, setRes] = useState<{ date: string; day: CastScheduleDay | null; err: string } | null>(null);
  const [nowMin, setNowMin] = useState<number | null>(null);
  const [picked, setPicked] = useState<CastScheduleBooking | null>(null);
  // 日を変えたら開いているポップアップは閉じる
  const go = (d: string) => { setPicked(null); setDate(d); };
  // ★ 第1211便: 「これからの予約」の一覧から、その日へ飛ぶ／新着の案内から一覧へ降りる
  const topRef = useRef<HTMLElement>(null);
  const upcomingRef = useRef<HTMLDivElement>(null);
  // ★★ 第1212便（2026-10-06・カッキーさん）: 同じ予約が「その日の一覧」と「これからの予約」に2回並んで見にくかった。
  //   → 下の一覧は【いま開いている日のぶんを除いた、ほかの日の予約】だけにする。開いている日のぶんは上の一覧に出ているので、
  //     NEW の札は上の一覧の行に付ける（newIds＝まだ見ていなかった予約の id）。
  //   → 上の案内「新しい予約が◯件」も、ほかの日のぶんだけを数える（この日のぶんは、すぐ下に NEW つきで見えている）。
  const otherDays = upcoming ? upcoming.filter((b) => b.date !== date) : [];
  const newIds = new Set((upcoming ?? []).filter((b) => newSigs?.has(b.sig)).map((b) => b.bookingId));
  // ★★ 第1213便（2026-10-06・カッキーさん）: キャンセルになった予約は消さずに「キャンセル」と出す。
  //   → 上の案内は「新しい予約」と「キャンセル」を分けて数える（どちらも、ほかの日のぶんだけ）。
  const newBookCount = otherDays.filter((b) => !b.cancelled && newSigs?.has(b.sig)).length;
  const newCancelCount = otherDays.filter((b) => b.cancelled && newSigs?.has(b.sig)).length;
  const newCount = newBookCount + newCancelCount;
  const otherCancelled = otherDays.filter((b) => b.cancelled).length;
  const openDay = (d: string) => {
    go(d);
    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  useEffect(() => {
    let alive = true;
    getCastScheduleDay(date, viewAs).then((r) => {
      if (!alive) return;
      setRes(r.ok ? { date, day: r.day, err: '' } : { date, day: null, err: r.error });
    });
    return () => { alive = false; };
  }, [date, viewAs]);

  useEffect(() => {
    const tick = () => setNowMin(nowMinOf(date));
    tick();
    const id = window.setInterval(tick, 60_000);
    return () => window.clearInterval(id);
  }, [date]);

  const loading = !res || res.date !== date;
  const day = res?.day ?? null;
  // ★ 第1213便: タイムラインに描くのは生きている予約だけ（キャンセルの枠は空いているので描かない。下の一覧には「キャンセル」と出す）
  const liveBookings = useMemo(() => (day ? day.bookings.filter((b) => !b.cancelled) : []), [day]);

  // 時間軸：設定の表示時間。出勤・予約がはみ出すときは広げる（見落とさないため）
  const axis = useMemo(() => {
    if (!day) return { start: 600, end: 1740 };
    let s = day.dayStartMin;
    let e = day.dayEndMin;
    for (const w of day.shifts) { s = Math.min(s, w.startMin); e = Math.max(e, w.endMin); }
    for (const b of liveBookings) { s = Math.min(s, b.startMin); e = Math.max(e, b.endMin); }
    return { start: Math.floor(s / 60) * 60, end: Math.ceil(e / 60) * 60 };
  }, [day, liveBookings]);

  const hours: number[] = [];
  for (let h = axis.start / 60; h < axis.end / 60; h++) hours.push(h);
  const x = (min: number) => ((min - axis.start) / 60) * HOUR_W;
  const width = hours.length * HOUR_W;

  // 開いたとき、今の時刻（今日）か出勤の始まりが左端近くに来るように横スクロールしておく（第600便）
  const scrollRef = useRef<HTMLDivElement>(null);
  const loadedDate = day?.date ?? null;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !day) return;
    const target = date === today && nowMinOf(date) != null ? (nowMinOf(date) as number) - 60 : (day.shifts[0]?.startMin ?? liveBookings[0]?.startMin ?? null);
    if (target == null) { el.scrollLeft = 0; return; }
    el.scrollLeft = Math.max(0, ((target - axis.start) / 60) * HOUR_W - 8);
  }, [loadedDate]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section ref={topRef} className="-mx-4 scroll-mt-20 bg-white px-2 py-4 shadow-sm ring-1 ring-black/5 sm:mx-0 sm:rounded-2xl sm:p-4">
      {/* ★ 第1211便: まだ見ていなかった予約があるときの案内（押すと下の「これからの予約」へ）。★ 見落とさないよう、日付より上に置く */}
      {newCount > 0 && (
        <button
          type="button"
          onClick={() => upcomingRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          className="mb-3 flex w-full items-center justify-center gap-2 bg-rose-50 px-3 py-2 text-[13px] font-bold text-rose-600 ring-1 ring-rose-200"
        >
          <span className="rounded-full bg-rose-500 px-1.5 text-[11px] font-black leading-[18px] text-white">NEW</span>
          {newBookCount > 0 && newCancelCount > 0
            ? `ほかの日に 新しい予約${newBookCount}件・キャンセル${newCancelCount}件 があります`
            : newCancelCount > 0
              ? `ほかの日の予約が${newCancelCount}件キャンセルになりました`
              : `ほかの日に新しい予約が${newBookCount}件あります`}
          <span aria-hidden="true">▼</span>
        </button>
      )}
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => go(addBusinessDays(date, -1))} className="rounded-full border border-slate-200 px-3 py-1.5 text-[13px] font-bold text-slate-500">◀ 前日</button>
        <p className="flex-1 text-center text-[16px] font-black text-slate-800">{dayLabel(date)}</p>
        <button type="button" onClick={() => go(addBusinessDays(date, 1))} className="rounded-full border border-slate-200 px-3 py-1.5 text-[13px] font-bold text-slate-500">翌日 ▶</button>
      </div>
      {date !== today && (
        <p className="mt-2 text-center">
          <button type="button" onClick={() => go(today)} className="rounded-full bg-pink-50 px-3 py-1 text-[12px] font-bold text-pink-600">今日に戻る</button>
        </p>
      )}

      {loading ? (
        <p className="py-8 text-center text-[14px] text-slate-400">読み込み中…</p>
      ) : res.err || !day ? (
        <p className="py-8 text-center text-[14px] text-slate-500">{res.err || '読み込めませんでした'}</p>
      ) : (
        <>
          <p className="mt-3 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-[13px] font-bold text-slate-600">
            <span className={`px-1.5 py-0.5 text-[12px] font-black ${day.room ? 'bg-[#1e2a5a] text-white' : 'border border-slate-300 text-slate-400'}`}>
              {day.room ? `部屋 ${day.room}` : '部屋 未定'}
            </span>
            <span>出勤 {day.shifts.length > 0 ? day.shifts.map((w) => `${hhmm(w.startMin)}〜${hhmm(w.endMin)}`).join(' / ') : 'なし'}
</span>
            {day.breakStartMin != null && day.breakEndMin != null && <span className="text-slate-400">休憩 {hhmm(day.breakStartMin)}〜{hhmm(day.breakEndMin)}</span>}
            {/* ★ 第1412便（ラビリンス様のご要望）: その日の報酬（フクエスCRM のセラピスト欄と同じ）。出勤も予約も無い日は出さない。
                ★ 上の「今日の報酬」（記録帳で自分で入れた値）とは別で、そちらは変えない */}
            {(day.shifts.length > 0 || day.bookings.some((b) => !b.cancelled)) && (
              <span className="bg-cyan-50 px-1.5 py-0.5 text-[12px] font-black text-slate-700">
                報酬 ¥{day.pay.toLocaleString('ja-JP')}{day.payConfirmed && <span className="ml-1 text-emerald-600">確定</span>}
              </span>
            )}
          </p>

          {/* タイムライン：横いっぱい・横にスクロール（第600便で左の部屋の枠を外した） */}
          <div className="mt-3 overflow-hidden border border-slate-200">
            <div ref={scrollRef} className="overflow-x-auto">
              <div className="relative" style={{ width }}>
                <div className="flex h-8 border-b border-slate-200">
                  {hours.map((h) => (
                    <div key={h} className="flex-none border-r border-slate-100 pl-1 text-[11px] font-bold leading-8 text-slate-400" style={{ width: HOUR_W }}>{hourLabel(h)}</div>
                  ))}
                </div>
                <div className="relative" style={{ height: ROW_H }}>
                  {hours.map((h) => (
                    <div key={h} className="absolute top-0 bottom-0 border-r border-slate-100" style={{ left: x(h * 60), width: HOUR_W }} />
                  ))}
                  {day.shifts.map((w, i) => (
                    <div key={i} className="absolute top-0 bottom-0 bg-pink-50" style={{ left: x(w.startMin), width: x(w.endMin) - x(w.startMin) }} />
                  ))}
                  {day.breakStartMin != null && day.breakEndMin != null && (
                    <div className="absolute top-0 bottom-0 bg-slate-200/70" style={{ left: x(day.breakStartMin), width: x(day.breakEndMin) - x(day.breakStartMin) }} title="休憩" />
                  )}
                  {liveBookings.map((b, i) => (
                    <button
                      type="button"
                      key={i}
                      onClick={() => setPicked(b)}
                      className="absolute top-1.5 bottom-1.5 overflow-hidden border border-sky-300 bg-sky-50 px-1.5 py-1 text-left text-[11px] leading-tight text-slate-700 hover:ring-2 hover:ring-sky-300"
                      style={{ left: x(b.startMin) + 1, width: Math.max(x(b.endMin) - x(b.startMin) - 2, 24) }}
                      title={`${hhmm(b.startMin)}〜${hhmm(b.endMin)} ${b.nomination ? `[${b.nomination}] ` : ''}${b.customerName}様 ${b.course}`}
                    >
                      <p className="truncate font-black">{hhmm(b.startMin)}〜{hhmm(b.endMin)}</p>
                      <p className="flex items-center gap-1 truncate font-bold">
                        {b.nomination && <span className={`flex-none px-1 text-[10px] font-bold leading-none ${CRM_NOMINATION_CLASS[b.nomination]}`}>{b.nomination}</span>}
                        <span className="truncate">{b.customerName ? `${b.customerName}様` : ''}</span>
                      </p>
                      <p className="truncate text-slate-500">{b.course}</p>
                    </button>
                  ))}
                  {nowMin != null && nowMin >= axis.start && nowMin <= axis.end && (
                    <div className="absolute top-0 bottom-0 w-[2px] bg-rose-500" style={{ left: x(nowMin) }} />
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 一覧（スマホで横にスクロールしなくても読めるように） */}
          {day.bookings.length === 0 ? (
            <p className="mt-4 text-center text-[13px] text-slate-400">この日の予約はまだありません</p>
          ) : (
            <ul className="mt-4 divide-y divide-slate-100">
              {day.bookings.map((b, i) => (
                <li key={i}>
                  <button type="button" onClick={() => setPicked(b)} className="flex w-full items-baseline gap-3 py-2 text-left text-[14px] hover:bg-slate-50">
                  {/* ★ 第1213便: キャンセルの予約は消さず、時間と名前に線を引いて「キャンセル」の札を付ける */}
                  <span className={`w-[112px] flex-none font-black ${b.cancelled ? 'text-slate-400 line-through' : 'text-slate-800'}`}>{hhmm(b.startMin)}〜{hhmm(b.endMin)}</span>
                  <span className="min-w-0 flex-1">
                    {/* ★ 第1212便: まだ見ていなかった予約の印（この日のぶんは、下の「ほかの日の予約」には出さずここに付ける） */}
                    {newIds.has(b.bookingId) && <span className="mr-1.5 rounded-full bg-rose-500 px-1.5 text-[10px] font-black leading-[16px] text-white">NEW</span>}
                    {b.cancelled && <span className="mr-1.5 border border-rose-300 bg-rose-50 px-1 text-[11px] font-bold text-rose-600">キャンセル</span>}
                    {b.nomination && !b.cancelled && <span className={`mr-1.5 px-1 text-[11px] font-bold ${CRM_NOMINATION_CLASS[b.nomination]}`}>{b.nomination}</span>}
                    <span className={`font-bold ${b.cancelled ? 'text-slate-400 line-through' : 'text-slate-700'}`}>{b.customerName ? `${b.customerName}様` : 'お客様'}</span>
                    {/* ★ 第651便: ニックネームを一覧にも（ポップアップと同じ紫の札・本人だけに見える値） */}
                    {b.nickname && <span className="ml-1.5 inline-block max-w-[10em] truncate align-bottom rounded-full bg-violet-50 px-2 py-px text-[12px] font-bold text-violet-700">{b.nickname}</span>}
                    <span className="ml-2 text-[13px] text-slate-500">{b.course}</span>
                  </span>
                  <span className="flex-none text-[12px] text-slate-300" aria-hidden="true">›</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-center text-[11px] leading-relaxed text-slate-400">時間の変更やキャンセルは、お店に伝えてください。</p>
        </>
      )}

      {/* ★★ 第1211便（カッキーさん）: 今日から先の予約（近い順・期限なし）を1か所で。
          ★ 1日ずつ「翌日 ▶」を押さなくても、3日後・3週間後の事前予約がここで分かる。押すとその日のスケジュールへ。
          ★★ 第1212便: 出すのは【いま開いている日を除いた、ほかの日の予約】だけ（開いている日のぶんは上の一覧にある＝同じ予約を2回並べない）。
            ほかの日に予約が無いときは、枠ごと出さない。★ 読めていないあいだ（upcoming が null）も出さない。 */}
      {otherDays.length > 0 && (
        <div ref={upcomingRef} className="mt-5 scroll-mt-20 border-t border-slate-200 pt-4">
          <h3 className="px-1 text-[14px] font-black text-slate-700">
            ほかの日の予約
            <span className="ml-1.5 text-[12px] font-bold text-slate-400">
              {otherDays.length - otherCancelled}件{otherCancelled > 0 && `・キャンセル${otherCancelled}件`}
            </span>
          </h3>
          <ul className="mt-1 divide-y divide-slate-100">
            {otherDays.map((b) => (
              <li key={b.bookingId}>
                <button type="button" onClick={() => openDay(b.date)} className="flex w-full items-baseline gap-2 px-1 py-2 text-left text-[14px] hover:bg-slate-50">
                  <span className="w-[76px] flex-none whitespace-nowrap text-[13px] font-black text-slate-600">{shortDayLabel(b.date)}</span>
                  {/* ★ 第1212便: 時刻が2行に折り返していたので、幅をその日の一覧と同じ 112px にして折り返さない */}
                  <span className={`w-[112px] flex-none whitespace-nowrap font-black ${b.cancelled ? 'text-slate-400 line-through' : 'text-slate-800'}`}>{hhmm(b.startMin)}〜{hhmm(b.endMin)}</span>
                  <span className="min-w-0 flex-1">
                    {newSigs?.has(b.sig) && <span className="mr-1.5 rounded-full bg-rose-500 px-1.5 text-[10px] font-black leading-[16px] text-white">NEW</span>}
                    {b.cancelled && <span className="mr-1.5 border border-rose-300 bg-rose-50 px-1 text-[11px] font-bold text-rose-600">キャンセル</span>}
                    {b.nomination && !b.cancelled && <span className={`mr-1.5 px-1 text-[11px] font-bold ${CRM_NOMINATION_CLASS[b.nomination]}`}>{b.nomination}</span>}
                    <span className={`font-bold ${b.cancelled ? 'text-slate-400 line-through' : 'text-slate-700'}`}>{b.customerName ? `${b.customerName}様` : 'お客様'}</span>
                    <span className="ml-2 text-[13px] text-slate-500">{b.course}</span>
                  </span>
                  <span className="flex-none text-[12px] text-slate-300" aria-hidden="true">›</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {picked && (
        <BookingPopup
          key={picked.bookingId}
          b={picked}
          date={date}
          onClose={() => setPicked(null)}
          onSaved={(nickname) => {
            // ★ 同じお客様の別の予約（同じ日のほかの枠）にもそのまま効くように、その日を読み直す
            setPicked((p) => (p ? { ...p, nickname } : p));
            getCastScheduleDay(date, viewAs).then((r) => {
              if (r.ok) setRes({ date, day: r.day, err: '' });
            });
          }}
        />
      )}
    </section>
  );
}

// 予約のポップアップ（第628便）。★ 出すのは お客様の名前・日時・指名・コース・延長・オプション。
// ★ 第629便: 部屋・受付（ネット予約）・未確定 は出さない（カッキーさんの指示）。
// ★ 報酬・電話番号・お店のメモは出さない（サーバーからも来ない）。★ 第2060便: 料金は、お店が ON にしたときだけ来る（b.price）。
function BookingPopup({ b, date, onClose, onSaved }: { b: CastScheduleBooking; date: string; onClose: () => void; onSaved: (nickname: string) => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const rows: Array<[string, ReactNode]> = [
    ['日時', <>{dayLabel(date)} {hhmm(b.startMin)}〜{hhmm(b.endMin)}</>],
    ['指名', b.nominationName
      ? <span className="inline-flex items-center gap-1.5">{b.nomination && <span className={`px-1 text-[11px] font-bold ${CRM_NOMINATION_CLASS[b.nomination]}`}>{b.nomination}</span>}{b.nominationName}</span>
      : <span className="text-slate-400">—</span>],
    ['コース', b.course || <span className="text-slate-400">—</span>],
  ];
  if (b.extensions.length > 0) rows.push(['延長', b.extensions.join('・')]);
  if (b.options.length > 0) rows.push(['オプション', b.options.join('・')]);
  const yen = (n: number) => `${n < 0 ? '-' : ''}${Math.abs(Math.round(n)).toLocaleString('ja-JP')}円`;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose} role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="予約の内容"
        className="w-full max-w-sm bg-white p-5 shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ★ 第1213便: キャンセルになった予約は、いちばん上にはっきり書く */}
        {b.cancelled && (
          <p className="mb-3 bg-rose-50 px-3 py-2 text-center text-[13px] font-black text-rose-600 ring-1 ring-rose-200">この予約はキャンセルになりました</p>
        )}
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 text-[18px] font-black text-slate-800">{b.customerName ? `${b.customerName}様` : 'お客様'}</p>
          <button type="button" onClick={onClose} className="-mr-1 -mt-1 flex-none rounded-full px-2 py-1 text-[18px] leading-none text-slate-400 hover:bg-slate-100" aria-label="閉じる">×</button>
        </div>
        <NicknameLine b={b} onSaved={onSaved} />
        {b.visitNo != null && (
          <p className="mt-1.5 text-[13px] font-bold text-slate-600">
            あなたの接客 <span className={b.visitNo >= 2 ? 'text-pink-600' : 'text-slate-800'}>{b.visitNo}回目</span>
            {b.visitNo === 1 && <span className="ml-1 text-[12px] font-normal text-slate-400">（はじめて）</span>}
          </p>
        )}
        <dl className="mt-3 divide-y divide-slate-100 text-[14px]">
          {rows.map(([k, v]) => (
            <div key={k} className="flex gap-3 py-2">
              <dt className="w-[76px] flex-none text-[12px] font-bold leading-6 text-slate-400">{k}</dt>
              <dd className="min-w-0 flex-1 font-bold text-slate-700">{v}</dd>
            </div>
          ))}
        </dl>
        {/* ★ 第2060便（ラビリンス様）: 料金の内訳と合計。お店が「女子に予約の料金を見せる」を ON にしたときだけ来る。キャンセルの予約には出さない */}
        {b.price && !b.cancelled && (
          <div className="mt-3 bg-slate-50 px-3 py-2.5 text-[14px] ring-1 ring-slate-200">
            <p className="text-[12px] font-bold text-slate-400">料金</p>
            {b.price.lines.map((l, i) => (
              <div key={i} className="mt-1 flex items-baseline gap-2">
                <span className="w-[64px] flex-none text-[12px] font-bold text-slate-400">{l.label}</span>
                <span className="min-w-0 flex-1 truncate font-bold text-slate-700">{l.name}</span>
                <span className={`flex-none font-bold tabular-nums ${l.amount < 0 ? 'text-rose-600' : 'text-slate-700'}`}>{yen(l.amount)}</span>
              </div>
            ))}
            {b.price.pointsYen > 0 && (
              <div className="mt-1 flex items-baseline gap-2">
                <span className="w-[64px] flex-none text-[12px] font-bold text-slate-400">ポイント</span>
                <span className="min-w-0 flex-1 truncate font-bold text-slate-700">フクエスポイント</span>
                <span className="flex-none font-bold tabular-nums text-rose-600">{yen(-b.price.pointsYen)}</span>
              </div>
            )}
            <div className="mt-2 flex items-baseline justify-between border-t border-slate-200 pt-2">
              <span className="text-[13px] font-black text-slate-700">お客様から受け取る額</span>
              <span className="text-[18px] font-black tabular-nums text-slate-900">{yen(b.price.receive)}</span>
            </div>
          </div>
        )}
        {!b.cancelled && <p className="mt-3 text-center text-[11px] leading-relaxed text-slate-400">時間の変更やキャンセルは、お店に伝えてください。</p>}
        <button type="button" onClick={onClose} className="mt-3 w-full rounded-full border border-slate-200 py-2.5 text-[14px] font-bold text-slate-600">閉じる</button>
      </div>
    </div>
  );
}

// ニックネーム（第630便）。★ セラピスト本人だけのお客様の呼び名。ほかのセラピストには見えない（★ 第1777便からお店のオーナー様は見るだけで見られる）。
// ★ お客様は電話番号で同じ人とまとめているので、次に同じお客様が予約すると同じニックネームが出る。
function NicknameLine({ b, onSaved }: { b: CastScheduleBooking; onSaved: (nickname: string) => void }) {
  // ★ 第1777便: オーナー様が見るだけのときは、付いているニックネームを見せるだけ
  const { readOnly } = useCastView();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(b.nickname);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  if (readOnly) {
    return b.nickname ? <p className="mt-1"><span className="rounded-full bg-violet-50 px-2.5 py-0.5 text-[13px] font-bold text-violet-700">{b.nickname}</span></p> : null;
  }
  if (!b.canNickname) {
    return <p className="mt-1 text-[12px] text-slate-400">電話番号が無い予約には、ニックネームを付けられません</p>;
  }

  const save = async (value: string) => {
    setBusy(true);
    setErr('');
    const r = await setCastCustomerNickname(b.bookingId, value);
    setBusy(false);
    if (!r.ok) { setErr(r.error); return; }
    setText(r.nickname);
    setEditing(false);
    onSaved(r.nickname);
  };

  if (!editing) {
    return (
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {b.nickname ? (
          <>
            <span className="rounded-full bg-violet-50 px-2.5 py-0.5 text-[13px] font-bold text-violet-700">{b.nickname}</span>
            <button type="button" onClick={() => { setText(b.nickname); setEditing(true); }} className="text-[12px] font-bold text-slate-400 underline">変更</button>
          </>
        ) : (
          <button type="button" onClick={() => { setText(''); setEditing(true); }} className="rounded-full border border-dashed border-violet-300 px-2.5 py-0.5 text-[12px] font-bold text-violet-600">＋ ニックネームを付ける</button>
        )}
      </div>
    );
  }

  return (
    <div className="mt-2">
      <div className="flex gap-2">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={30}
          autoFocus
          placeholder="自分だけが分かる呼び名"
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-[16px] sm:text-[14px]"
          onKeyDown={(e) => { if (e.key === 'Enter' && !busy) save(text); }}
        />
        <button type="button" disabled={busy} onClick={() => save(text)} className="flex-none rounded-lg bg-violet-600 px-3 text-[13px] font-bold text-white disabled:opacity-50">保存</button>
      </div>
      <div className="mt-1 flex items-center gap-3 text-[12px]">
        <button type="button" disabled={busy} onClick={() => { setEditing(false); setErr(''); }} className="font-bold text-slate-400">やめる</button>
        {b.nickname && <button type="button" disabled={busy} onClick={() => save('')} className="font-bold text-rose-400">消す</button>}
      </div>
      {err && <p className="mt-1 text-[12px] font-bold text-rose-600">{err}</p>}
    </div>
  );
}
