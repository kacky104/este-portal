import type { ReactNode } from 'react';

// ★★ 第2123便（2026-12-15・カッキーさん）: /admin の説明文を短くする共通の形。
//   上に要点（lead）だけを出し、細かい決まり（items）は「くわしく」を押すと開く（中身は前の説明文を箇条書きにしたもの＝情報は減らさない）。
export function AdminHelp({ lead, items, className = '' }: { lead: ReactNode; items?: ReactNode[]; className?: string }) {
  return (
    <div className={`text-xs text-slate-500 leading-relaxed ${className}`}>
      <p>{lead}</p>
      {items && items.length > 0 && (
        <details className="mt-1 group">
          <summary className="inline-flex cursor-pointer select-none items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-pink-600">
            <span className="group-open:hidden">▶ くわしく</span>
            <span className="hidden group-open:inline">▼ 閉じる</span>
          </summary>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {items.map((x, i) => <li key={i}>{x}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}
