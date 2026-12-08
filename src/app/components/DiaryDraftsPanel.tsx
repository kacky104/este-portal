'use client';

import { useCallback, useEffect, useState } from 'react';
import { listDiaryDrafts, saveDiaryDraft, deleteDiaryDraft, type DiaryDraft } from '@/app/actions/diaryDrafts';

// ★★ 第2106便（2026-12-09・カッキーさん）: 写メ日記の下書き（オイルクエスト様のご要望）。
//   ・セラピスト本人の写メ日記（/cast の CastDiary）と、お店のマイページの「写メ日記」タブで同じ部品を使う（★ 2か所に書かない）。
//   ・「下書き保存」ボタン＋下書きの一覧（続きを書く／削除）。★ 投稿フォームの値は親が持つ（ここは受け取って保存するだけ）。
//   ・投稿したあとの片付け（consumeDiaryDraft）は親が投稿の成功のあとに呼ぶ。reloadKey を変えると一覧を読み直す。

export type DiaryDraftFields = { title: string; body: string; image: string | null };

function fmt(iso: string): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tokyo' }).format(new Date(iso));
}

function label(d: DiaryDraft): string {
  const t = d.title.trim() || d.content.trim().split('\n')[0] || '';
  return t ? (t.length > 24 ? t.slice(0, 24) + '…' : t) : '（タイトルなし）';
}

export function DiaryDraftsPanel({
  therapistId, current, draftId, onDraftIdChange, onLoad, notify, disabled, reloadKey, tone = 'pink',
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
}) {
  const [drafts, setDrafts] = useState<DiaryDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!therapistId) { setDrafts([]); return; }
    try {
      const r = await listDiaryDrafts(therapistId);
      if (r.ok) setDrafts(r.drafts);
    } catch { /* ★ 一覧が出ないだけ */ }
  }, [therapistId]);

  useEffect(() => { void load(); }, [load, reloadKey]);

  const empty = !current.title.trim() && !current.body.trim() && !current.image;

  const handleSave = async () => {
    if (empty) { notify('画像・タイトル・本文のどれかを入れてから保存してください'); return; }
    setSaving(true);
    try {
      const r = await saveDiaryDraft({
        id: draftId, therapistId, title: current.title, content: current.body, images: current.image ? [current.image] : [],
      });
      if (!r.ok) { notify(r.error); return; }
      onDraftIdChange(r.draft.id);
      notify('下書きを保存しました（まだ投稿されていません）');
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
    notify('下書きを開きました。続きを書いて「投稿する」か「下書き保存」を押してください');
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
      <button
        type="button"
        onClick={handleSave}
        disabled={disabled || saving}
        className={`w-full py-2 rounded-xl border-2 bg-white text-sm font-bold disabled:opacity-50 ${btn}`}
      >
        {saving ? '保存中...' : draftId ? '下書きを上書き保存' : '下書き保存'}
      </button>
      {draftId && (
        <p className="text-[11px] text-slate-500">
          下書きを編集中です。「投稿する」を押すと投稿され、この下書きは一覧から消えます。
          <button type="button" className="ml-1 underline text-slate-600" onClick={() => onDraftIdChange(null)}>新しく書く</button>
        </p>
      )}
      {drafts.length > 0 && (
        <div className={`rounded-xl border ${pink ? 'border-pink-100 bg-pink-50/40' : 'border-slate-200 bg-slate-50'} p-2.5`}>
          <p className="text-[12px] font-bold text-slate-600 mb-1.5">下書き（{drafts.length}件）</p>
          <ul className="space-y-1.5">
            {drafts.map((d) => (
              <li key={d.id} className={`flex items-center gap-2 rounded-lg bg-white px-2 py-1.5 ${draftId === d.id ? 'ring-2 ring-pink-300' : ''}`}>
                {d.images[0] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={d.images[0]} alt="" className="w-9 h-9 rounded object-cover flex-none" />
                ) : (
                  <span className="w-9 h-9 rounded bg-slate-100 flex-none" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-bold text-slate-800">{label(d)}</span>
                  <span className="block text-[11px] text-slate-400">{fmt(d.updatedAt)} 保存</span>
                </span>
                <button type="button" onClick={() => handleLoad(d)} disabled={disabled}
                  className={`flex-none px-2 py-1 rounded-lg border text-[12px] font-bold disabled:opacity-50 ${btn}`}>
                  {draftId === d.id ? '編集中' : '続きを書く'}
                </button>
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
