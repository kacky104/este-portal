'use client';

import { useCallback, useEffect, useState } from 'react';
import { listDiaryDrafts, saveDiaryDraft, deleteDiaryDraft, type DiaryDraft } from '@/app/actions/diaryDrafts';

// ★★ 第2108便（2026-12-09・カッキーさん）: 予約投稿（日時を指定して投稿）。7日先まで・5分刻み。fukuX への同時投稿も選べる。
//   予約した日記は下書きの一覧に「予約中」で出る。5分ごとの見回り（/api/admin/diary-scheduled）が時刻を過ぎたものを投稿する。
const SCHEDULE_DAYS = 7;   // ★ diaryDrafts.ts の DIARY_SCHEDULE_MAX_DAYS と同じ
const STEP_MIN = 5;

// ★★ 第2106便（2026-12-09・カッキーさん）: 写メ日記の下書き（オイルクエスト様のご要望）。
//   ・セラピスト本人の写メ日記（/cast の CastDiary）と、お店のマイページの「写メ日記」タブで同じ部品を使う（★ 2か所に書かない）。
//   ・「下書き保存」ボタン＋下書きの一覧（続きを書く／削除）。★ 投稿フォームの値は親が持つ（ここは受け取って保存するだけ）。
//   ・投稿したあとの片付け（consumeDiaryDraft）は親が投稿の成功のあとに呼ぶ。reloadKey を変えると一覧を読み直す。

export type DiaryDraftFields = { title: string; body: string; image: string | null };

function fmt(iso: string): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tokyo' }).format(new Date(iso));
}

/** 日本時間の YYYY-MM-DD と HH:MM */
function jstParts(ms: number): { date: string; time: string } {
  const d = new Date(ms + 9 * 3600 * 1000);
  const iso = d.toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}
function jstToIso(date: string, time: string): string {
  return new Date(`${date}T${time}:00+09:00`).toISOString();
}
/** いまから30分後の、5分刻みの時刻 */
function defaultSchedule(): { date: string; time: string } {
  const step = STEP_MIN * 60 * 1000;
  return jstParts(Math.ceil((Date.now() + 30 * 60 * 1000) / step) * step);
}
const WEEK = ['日', '月', '火', '水', '木', '金', '土'];
function dateOptions(): Array<{ value: string; label: string }> {
  const out: Array<{ value: string; label: string }> = [];
  for (let i = 0; i <= SCHEDULE_DAYS; i++) {
    const { date } = jstParts(Date.now() + i * 24 * 3600 * 1000);
    const [, m, d] = date.split('-').map(Number);
    const w = WEEK[new Date(`${date}T12:00:00+09:00`).getUTCDay()];
    out.push({ value: date, label: `${m}/${d}（${w}）${i === 0 ? '今日' : i === 1 ? '明日' : ''}` });
  }
  return out;
}
const TIME_OPTIONS: string[] = Array.from({ length: (24 * 60) / STEP_MIN }, (_, i) => {
  const m = i * STEP_MIN;
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
});

function label(d: DiaryDraft): string {
  const t = d.title.trim() || d.content.trim().split('\n')[0] || '';
  return t ? (t.length > 24 ? t.slice(0, 24) + '…' : t) : '（タイトルなし）';
}

export function DiaryDraftsPanel({
  therapistId, current, draftId, onDraftIdChange, onLoad, notify, disabled, reloadKey, tone = 'pink', xAvailable = false,
}: {
  therapistId: string;
  current: DiaryDraftFields;
  draftId: string | null;
  onDraftIdChange: (id: string | null) => void;
  onLoad: (fields: DiaryDraftFields) => void;
  notify: (msg: string) => void;
  disabled?: boolean;
  /** 投稿のあとなどに変えると一覧を読み直す */
  reloadKey?: number;
  tone?: 'pink' | 'slate';
  /** ★ 第2108便: fukuX と連携しているセラピストのとき true（予約でも「fukuX にも投稿する」を選べる） */
  xAvailable?: boolean;
}) {
  const [drafts, setDrafts] = useState<DiaryDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  // ★ 第2108便: 予約投稿
  const [schedOn, setSchedOn] = useState(false);
  const [schedDate, setSchedDate] = useState(() => defaultSchedule().date);
  const [schedTime, setSchedTime] = useState(() => defaultSchedule().time);
  const [xCross, setXCross] = useState(true);
  const [xNoReplies, setXNoReplies] = useState(true);

  const load = useCallback(async () => {
    if (!therapistId) { setDrafts([]); return; }
    try {
      const r = await listDiaryDrafts(therapistId);
      if (r.ok) setDrafts(r.drafts);
    } catch { /* ★ 一覧が出ないだけ */ }
  }, [therapistId]);

  useEffect(() => { void load(); }, [load, reloadKey]);

  const empty = !current.title.trim() && !current.body.trim() && !current.image;

  const handleSave = async (asSchedule: boolean) => {
    if (empty) { notify('画像・タイトル・本文のどれかを入れてから保存してください'); return; }
    setSaving(true);
    try {
      const r = await saveDiaryDraft({
        id: draftId, therapistId, title: current.title, content: current.body, images: current.image ? [current.image] : [],
        scheduledAt: asSchedule ? jstToIso(schedDate, schedTime) : null,
        xCrosspost: asSchedule && xAvailable ? xCross : false,
        xNoReplies,
      });
      if (!r.ok) { notify(r.error); return; }
      if (asSchedule) {
        // ★ 予約したらフォームは空に戻す（予約は一覧に「予約中」で残る）
        onLoad({ title: '', body: '', image: null });
        onDraftIdChange(null);
        setSchedOn(false);
        notify(`予約しました（${fmt(r.draft.scheduledAt ?? '')} に投稿します）`);
      } else {
        onDraftIdChange(r.draft.id);
        notify('下書きを保存しました（まだ投稿されていません）');
      }
      void load();
    } catch {
      notify('通信できませんでした。電波のよい場所で、もう一度押してください。');
    } finally {
      setSaving(false);
    }
  };

  const handleLoad = (d: DiaryDraft) => {
    // ★ 書きかけの内容を黙って上書きしない
    if (!empty && draftId !== d.id && !window.confirm('いま書いている内容は消えます。この下書きを開きますか？（いまの内容を残すときは、先に「下書き保存」を押してください）')) return;
    onLoad({ title: d.title, body: d.content, image: d.images[0] ?? null });
    onDraftIdChange(d.id);
    // ★ 第2108便: 予約中の日記を開いたら、予約の日時も戻す（そのまま「予約する」で日時や中身を直せる）
    if (d.scheduledAt) {
      const p = jstParts(Date.parse(d.scheduledAt));
      setSchedOn(true); setSchedDate(p.date); setSchedTime(p.time); setXCross(d.xCrosspost); setXNoReplies(d.xNoReplies);
    } else {
      setSchedOn(false);
    }
    notify('下書きを開きました。続きを書いて「投稿する」か「下書き保存」を押してください');
  };

  const handleUnschedule = async (d: DiaryDraft) => {
    setBusyId(d.id);
    try {
      const r = await saveDiaryDraft({ id: d.id, therapistId, title: d.title, content: d.content, images: d.images, scheduledAt: null });
      if (!r.ok) { notify(r.error); return; }
      notify('予約をやめて、下書きに戻しました');
      void load();
    } catch {
      notify('通信できませんでした。電波のよい場所で、もう一度押してください。');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (d: DiaryDraft) => {
    if (!window.confirm(`下書き「${label(d)}」を消しますか？（元に戻せません）`)) return;
    setBusyId(d.id);
    try {
      const r = await deleteDiaryDraft(d.id, therapistId);
      if (!r.ok) { notify(r.error); return; }
      if (draftId === d.id) onDraftIdChange(null);
      notify('下書きを消しました');
      void load();
    } catch {
      notify('通信できませんでした。電波のよい場所で、もう一度押してください。');
    } finally {
      setBusyId(null);
    }
  };

  const pink = tone === 'pink';
  const btn = pink
    ? 'border-pink-300 text-pink-600 hover:bg-pink-50'
    : 'border-slate-300 text-slate-700 hover:bg-slate-50';

  return (
    <div className="space-y-2">
      {/* ★ 第2108便: 日時を指定して投稿（予約） */}
      <div className={`rounded-xl border ${pink ? 'border-pink-100' : 'border-slate-200'} bg-white px-3 py-2.5 space-y-2`}>
        <label className="flex items-center gap-2 cursor-pointer select-none">
          <input type="checkbox" checked={schedOn} onChange={(e) => setSchedOn(e.target.checked)}
            className="w-4 h-4 rounded border-slate-300 text-pink-500 focus:ring-pink-200" />
          <span className="text-[13px] font-bold text-slate-700">日時を指定して投稿する（予約）</span>
        </label>
        {schedOn && (
          <div className="space-y-2 pl-6">
            <div className="flex flex-wrap items-center gap-2">
              <select value={schedDate} onChange={(e) => setSchedDate(e.target.value)}
                className="px-2 py-1.5 rounded-lg border border-slate-200 text-[13px] text-slate-800 bg-white">
                {dateOptions().map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              <select value={schedTime} onChange={(e) => setSchedTime(e.target.value)}
                className="px-2 py-1.5 rounded-lg border border-slate-200 text-[13px] text-slate-800 bg-white">
                {TIME_OPTIONS.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <span className="text-[12px] text-slate-500">に投稿</span>
            </div>
            <p className="text-[11px] text-slate-400">{SCHEDULE_DAYS}日先まで・5分刻みで選べます。指定の時刻から数分以内に投稿されます。</p>
            {xAvailable && (
              <div className="space-y-1">
                <label className="flex items-center gap-2 cursor-pointer select-none">
                  <input type="checkbox" checked={xCross} onChange={(e) => { setXCross(e.target.checked); if (!e.target.checked) setXNoReplies(true); }}
                    className="w-4 h-4 rounded border-slate-300 text-pink-500 focus:ring-pink-200" />
                  <span className="text-[12px] font-bold text-slate-600">fukuX にも投稿する</span>
                </label>
                {xCross && (
                  <label className="flex items-center gap-2 cursor-pointer select-none pl-6">
                    <input type="checkbox" checked={xNoReplies} onChange={(e) => setXNoReplies(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-pink-500 focus:ring-pink-200" />
                    <span className="text-[12px] font-bold text-slate-600">リプライできないようにする</span>
                  </label>
                )}
              </div>
            )}
            <button type="button" onClick={() => handleSave(true)} disabled={disabled || saving}
              className="w-full py-2 rounded-xl text-white text-sm font-bold disabled:opacity-50"
              style={{ background: 'linear-gradient(to right, #8b5cf6, #ec4899)' }}>
              {saving ? '予約中...' : '予約する'}
            </button>
          </div>
        )}
      </div>
      {!schedOn && (
        <button
          type="button"
          onClick={() => handleSave(false)}
          disabled={disabled || saving}
          className={`w-full py-2 rounded-xl border-2 bg-white text-sm font-bold disabled:opacity-50 ${btn}`}
        >
          {saving ? '保存中...' : draftId ? '下書きを上書き保存' : '下書き保存'}
        </button>
      )}
      {draftId && (
        <p className="text-[11px] text-slate-500">
          下書きを編集中です。「投稿する」を押すと投稿され、この下書きは一覧から消えます。
          <button type="button" className="ml-1 underline text-slate-600" onClick={() => onDraftIdChange(null)}>新しく書く</button>
        </p>
      )}
      {drafts.length > 0 && (
        <div className={`rounded-xl border ${pink ? 'border-pink-100 bg-pink-50/40' : 'border-slate-200 bg-slate-50'} p-2.5`}>
          <p className="text-[12px] font-bold text-slate-600 mb-1.5">下書き・予約（{drafts.length}件）</p>
          <ul className="space-y-1.5">
            {drafts.map((d) => (
              <li key={d.id} className={`flex flex-wrap items-center gap-2 rounded-lg bg-white px-2 py-1.5 ${draftId === d.id ? 'ring-2 ring-pink-300' : ''}`}>
                {d.images[0] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={d.images[0]} alt="" className="w-9 h-9 rounded object-cover flex-none" />
                ) : (
                  <span className="w-9 h-9 rounded bg-slate-100 flex-none" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-bold text-slate-800">{label(d)}</span>
                  {d.scheduledAt ? (
                    <span className="block text-[11px] font-bold text-violet-600">予約中 {fmt(d.scheduledAt)} に投稿{d.xCrosspost ? '（fukuX にも）' : ''}</span>
                  ) : (
                    <span className="block text-[11px] text-slate-400">{fmt(d.updatedAt)} 保存</span>
                  )}
                  {d.lastError && <span className="block text-[11px] text-rose-600">予約の投稿に失敗：{d.lastError}</span>}
                </span>
                <button type="button" onClick={() => handleLoad(d)} disabled={disabled}
                  className={`flex-none px-2 py-1 rounded-lg border text-[12px] font-bold disabled:opacity-50 ${btn}`}>
                  {draftId === d.id ? '編集中' : '続きを書く'}
                </button>
                {d.scheduledAt && (
                  <button type="button" onClick={() => handleUnschedule(d)} disabled={busyId === d.id}
                    className="flex-none px-2 py-1 rounded-lg border border-violet-200 text-[12px] font-bold text-violet-600 hover:bg-violet-50 disabled:opacity-50">
                    予約をやめる
                  </button>
                )}
                <button type="button" onClick={() => handleDelete(d)} disabled={busyId === d.id}
                  className="flex-none px-2 py-1 rounded-lg border border-rose-200 text-[12px] font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-50">
                  削除
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
