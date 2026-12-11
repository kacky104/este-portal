'use client';

import { useEffect, useRef, useState } from 'react';

// ★ 担当を「打ち込んで絞って選ぶ」欄（オイルクエスト様の要望・2026-12-12）
//   ・欄を押すと全員が出る。打つと名前に含まれる人だけに絞る（ひらがな/カタカナ・全角/半角・大小文字の違いは見ない）。
//   ・↑↓ で動かして Enter で決める（日本語の変換中の Enter は無視）。Esc で閉じる。
//   ・何も選ばずに離れたら、前の担当のまま。
export type PickerOption = { value: string; label: string; note?: string };

function norm(s: string): string {
  return s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\s+/g, '');
}

export function TherapistPicker({ value, options, onChange, placeholder, className, ariaLabel }: {
  value: string;
  options: PickerOption[];
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const cur = options.find((o) => o.value === value);
  const nq = norm(q);
  const shown = nq ? options.filter((o) => norm(o.label).includes(nq)) : options;

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.children[hi] as HTMLElement | undefined;
    el?.scrollIntoView({ block: 'nearest' });
  }, [hi, open]);

  const openList = () => {
    setQ('');
    const i = options.findIndex((o) => o.value === value);
    setHi(i >= 0 ? i : 0);
    setOpen(true);
  };
  const pick = (o: PickerOption | undefined) => {
    if (!o) return;
    onChange(o.value);
    setOpen(false);
    setQ('');
    inputRef.current?.blur();
  };

  return (
    <div className="relative min-w-0 flex-1">
      <input
        ref={inputRef}
        className={`${className ?? ''} pr-8`}
        aria-label={ariaLabel}
        role="combobox"
        aria-expanded={open}
        autoComplete="off"
        value={open ? q : cur ? `${cur.label}${cur.note ?? ''}` : ''}
        placeholder={open ? (cur ? `${cur.label}（名前を打つと絞れます）` : '名前を打つと絞れます') : (placeholder ?? '')}
        onFocus={openList}
        onClick={() => { if (!open) openList(); }}
        onBlur={() => { setOpen(false); setQ(''); }}
        onChange={(e) => { setQ(e.target.value); setHi(0); if (!open) setOpen(true); }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) openList(); else setHi((h) => Math.min(h + 1, shown.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          else if (e.key === 'Enter') { if (open) { e.preventDefault(); pick(shown[hi]); } }
          else if (e.key === 'Escape') { if (open) { e.preventDefault(); e.stopPropagation(); setOpen(false); setQ(''); } }
        }}
      />
      <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-slate-500">▼</span>
      {open && (
        <ul ref={listRef} role="listbox" className="absolute left-0 right-0 top-full z-[60] max-h-[260px] overflow-y-auto border border-slate-300 bg-white shadow-lg">
          {shown.length === 0 && <li className="px-2.5 py-2 text-[13px] text-slate-400">「{q}」に合う人がいません</li>}
          {shown.map((o, i) => (
            <li
              key={o.value}
              role="option"
              aria-selected={o.value === value}
              onMouseDown={(e) => { e.preventDefault(); pick(o); }}
              onMouseEnter={() => setHi(i)}
              className={`cursor-pointer px-2.5 py-1.5 text-[14px] ${i === hi ? 'bg-indigo-600 text-white' : o.value === value ? 'bg-indigo-50 font-bold' : ''}`}
            >
              {o.label}{o.note && <span className={i === hi ? 'text-rose-100' : 'text-rose-600'}>{o.note}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
