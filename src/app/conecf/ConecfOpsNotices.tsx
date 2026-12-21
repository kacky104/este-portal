'use client';

import { useEffect, useState } from 'react';
import { listConecfOpsNotices } from '@/app/actions/conecfOpsNotices';
import { NoticeBody } from '@/app/mypage/OpsNoticeParts';
import { freshNotices, kindOf, loadReadIds, saveReadId, shortDate, type OpsNotice } from '@/lib/opsNotices';

// コネックエフのホームの「運営からのお知らせ」（第2167便・2026-12-21・カッキーさん「ベンリーのような、開いたときに分かるお知らせ」）。
// ★ PC（xl 以上）はホームの右の欄（side）、それより狭い画面（スマホ・タブレット）はホームのいちばん上に最新3件（top）。
//   ★ 中身を読むのは1回（useConecfOpsNotices）。page.tsx が両方に同じものを渡す。
// ★ NEW の札＝公開して14日以内で、この端末でまだ開いていないもの（フクエスのマイページと同じ物差し・lib/opsNotices.ts）。
//   ★ 開いた印はこのブラウザだけ（localStorage）。conecf.com と fukues.com は別に数える。
// ★ 1件も無いときは、欄ごと出さない。

export function useConecfOpsNotices(): { notices: OpsNotice[]; loaded: boolean } {
  const [notices, setNotices] = useState<OpsNotice[]>([]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let alive = true;
    listConecfOpsNotices()
      .then((r) => { if (alive && r.ok) setNotices(r.rows); })
      .catch(() => { /* 読めなくても画面は止めない */ })
      .finally(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, []);
  return { notices, loaded };
}

function KindTag({ kind }: { kind: OpsNotice['kind'] }) {
  const k = kindOf(kind);
  return <span className={`inline-block flex-none px-1.5 py-px text-[11px] font-bold leading-[18px] ${k.cls}`}>{k.label}</span>;
}

export function ConecfOpsNotices({ notices, variant }: { notices: OpsNotice[]; variant: 'side' | 'top' }) {
  const [readIds, setReadIds] = useState<Set<number>>(new Set());
  const [open, setOpen] = useState<OpsNotice | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => { setReadIds(new Set(loadReadIds())); }, []);

  if (notices.length === 0) return null;

  const freshIds = new Set(freshNotices(notices).map((n) => n.id));
  const isNew = (n: OpsNotice) => freshIds.has(n.id) && !readIds.has(n.id);
  const first = variant === 'top' ? 3 : 8;
  const shown = all ? notices : notices.slice(0, first);

  const openNotice = (n: OpsNotice) => {
    setOpen(n);
    saveReadId(n.id);
    setReadIds((s) => new Set(s).add(n.id));
  };

  return (
    <>
      <section className={`bg-white border border-slate-200 ${variant === 'side' ? 'xl:sticky xl:top-4' : ''}`}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
          <h2 className="text-[15px] font-black text-slate-800">運営からのお知らせ</h2>
          {notices.length > first && (
            <button type="button" onClick={() => setAll((v) => !v)} className="px-2.5 py-1 border border-slate-300 text-[12.5px] font-bold text-slate-600 bg-white">
              {all ? 'たたむ' : `もっと見る（${notices.length}）`}
            </button>
          )}
        </div>
        <ul className="divide-y divide-slate-100">
          {shown.map((n) => (
            <li key={n.id}>
              <button type="button" onClick={() => openNotice(n)} className="w-full text-left px-4 py-2.5 hover:bg-slate-50 active:bg-slate-100">
                <span className="flex items-center gap-2 text-[12px] text-slate-500">
                  <span className="tabular-nums">{shortDate(n.notice_date)}</span>
                  <KindTag kind={n.kind} />
                  {isNew(n) && <span className="text-[11px] font-black text-rose-600">NEW</span>}
                </span>
                <span className={`mt-0.5 block text-[14px] leading-snug text-slate-800 ${variant === 'top' ? 'truncate' : 'line-clamp-2'} ${isNew(n) ? 'font-bold' : ''}`}>
                  {n.title}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onClick={() => setOpen(null)} role="dialog" aria-modal="true">
          <div className="w-full sm:max-w-xl max-h-[85vh] overflow-y-auto bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start gap-3 px-5 pt-4 pb-3 border-b border-slate-100">
              <div className="flex-1 min-w-0">
                <p className="flex items-center gap-2 text-[12px] text-slate-500">
                  <span>運営からのお知らせ</span>
                  <span className="tabular-nums">{open.notice_date.replaceAll('-', '/')}</span>
                </p>
                <p className="mt-1.5 flex items-start gap-2">
                  <KindTag kind={open.kind} />
                  <span className="text-[16px] font-black text-slate-800 leading-snug">{open.title}</span>
                </p>
              </div>
              <button type="button" onClick={() => setOpen(null)} aria-label="閉じる" className="flex-none -mr-1 px-2 text-[22px] leading-none text-slate-500">×</button>
            </div>
            <div className="px-5 py-4">
              <NoticeBody text={open.body} />
            </div>
            <div className="px-5 pb-5 [padding-bottom:calc(1.25rem+env(safe-area-inset-bottom))] text-center">
              <button type="button" onClick={() => setOpen(null)} className="px-8 py-2 border border-slate-300 bg-slate-50 text-[14px] font-bold text-slate-700">閉じる</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
