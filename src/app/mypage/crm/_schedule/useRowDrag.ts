'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

// 第2205便（2026-12-30・アロマメイ様）: スケジュールの左の名前のところを【長押し】して、行を上下に動かす（スマホ・PC とも）。
// ★ 動かしているあいだは DOM の順を変えない（指でさわっている行を差し替えると、スマホで動きが途切れるため）。見た目だけ transform でずらす。
// ★ 長押しになる前に指が動いたら、ふつうの縦横スクロール。長押しのあとだけスクロールを止める。
// ★ 表は zoom（スマホ 0.72）で縮んでいるので、画面の上の動きを zoom で割って行の高さと比べる。
// ★ 保存は離したときに1回だけ（onDrop）。途中で取り消された（電話の着信・Esc など）ときは元の場所に戻す。
const LONG_PRESS_MS = 350;
const MOVE_TOLERANCE_PX = 8;
const EDGE_PX = 56;

export type RowDrag = { id: number; ids: number[]; from: number; to: number; dy: number };
type Live = RowDrag & { startY: number; startScroll: number; lastY: number };

export function useRowDrag({ scrollRef, zoom, rowH, onDrop }: {
  scrollRef: RefObject<HTMLDivElement | null>;
  zoom: number;
  rowH: number;
  /** 並びが変わったときだけ呼ぶ（next … 同じ組の方の id を、新しい順に上から） */
  onDrop: (next: number[]) => void;
}) {
  const [drag, setDrag] = useState<RowDrag | null>(null);
  const live = useRef<Live | null>(null);
  const press = useRef<{ x: number; y: number; pointerId: number; timer: number } | null>(null);
  const edge = useRef<number | null>(null);
  const eatClickUntil = useRef(0);
  const opt = useRef({ zoom, rowH, onDrop });
  useEffect(() => { opt.current = { zoom, rowH, onDrop }; });

  useEffect(() => {
    const update = () => {
      const d = live.current;
      const el = scrollRef.current;
      if (!d || !el) return;
      const { zoom: z, rowH: h } = opt.current;
      const raw = (d.lastY - d.startY + (el.scrollTop - d.startScroll)) / z;
      const dy = Math.max(-d.from * h, Math.min(raw, (d.ids.length - 1 - d.from) * h)); // 同じ組の外へは出さない
      d.dy = dy;
      d.to = d.from + Math.round(dy / h);
      setDrag({ id: d.id, ids: d.ids, from: d.from, to: d.to, dy: d.dy });
    };
    const clearPress = () => { if (press.current) { window.clearTimeout(press.current.timer); press.current = null; } };
    const finish = (save: boolean) => {
      clearPress();
      if (edge.current != null) { window.clearInterval(edge.current); edge.current = null; }
      const d = live.current;
      if (!d) return;
      live.current = null;
      setDrag(null);
      eatClickUntil.current = Date.now() + 300; // 離したときの「押した」で、出勤情報や女子メモの小窓を開かない
      if (save && d.to !== d.from) {
        const next = d.ids.filter((x) => x !== d.id);
        next.splice(d.to, 0, d.id);
        opt.current.onDrop(next);
      }
    };
    const onMove = (e: PointerEvent) => {
      const p = press.current;
      if (p && !live.current && e.pointerId === p.pointerId && Math.hypot(e.clientX - p.x, e.clientY - p.y) > MOVE_TOLERANCE_PX) clearPress();
      if (!live.current) return;
      if (p && e.pointerId !== p.pointerId) return;
      live.current.lastY = e.clientY;
      update();
      if (edge.current == null) {
        // ★ 表の上下の端に近づけたら、表を送る
        edge.current = window.setInterval(() => {
          const el = scrollRef.current;
          const d = live.current;
          if (!el || !d) return;
          const r = el.getBoundingClientRect();
          const before = el.scrollTop;
          if (d.lastY < r.top + EDGE_PX) el.scrollTop -= 10;
          else if (d.lastY > r.bottom - EDGE_PX) el.scrollTop += 10;
          if (el.scrollTop !== before) update();
        }, 24);
      }
    };
    const onUp = (e: PointerEvent) => { if (!press.current || e.pointerId === press.current.pointerId) finish(true); };
    const onCancel = () => finish(false);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && live.current) { e.stopPropagation(); finish(false); } };
    const onTouchMove = (e: TouchEvent) => { if (live.current && e.cancelable) e.preventDefault(); };
    const onClick = (e: MouseEvent) => {
      if (Date.now() < eatClickUntil.current) { eatClickUntil.current = 0; e.preventDefault(); e.stopPropagation(); }
    };
    const onMenu = (e: Event) => { if (live.current) e.preventDefault(); }; // Android の長押しメニュー
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onCancel);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('click', onClick, true);
    window.addEventListener('contextmenu', onMenu);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onCancel);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('contextmenu', onMenu);
      clearPress();
      if (edge.current != null) { window.clearInterval(edge.current); edge.current = null; }
      live.current = null;
    };
  }, [scrollRef]);

  /** 名前のところの onPointerDown。▲▼（data-no-row-drag）と LINE のリンクの上では始めない */
  const onPressStart = useCallback((e: ReactPointerEvent, id: number, ids: number[]) => {
    if (live.current || ids.length < 2 || !e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as Element).closest('a, [data-no-row-drag]')) return;
    const from = ids.indexOf(id);
    if (from < 0) return;
    if (press.current) window.clearTimeout(press.current.timer);
    const x = e.clientX, y = e.clientY;
    const timer = window.setTimeout(() => {
      const el = scrollRef.current;
      if (!el) return;
      live.current = { id, ids, from, to: from, dy: 0, startY: y, startScroll: el.scrollTop, lastY: y };
      setDrag({ id, ids, from, to: from, dy: 0 });
      try { navigator.vibrate?.(15); } catch { /* 無くてよい */ }
    }, LONG_PRESS_MS);
    press.current = { x, y, pointerId: e.pointerId, timer };
  }, [scrollRef]);

  /** その行を今どれだけずらすか（行の高さの単位は zoom の内側の px）。関係ない行は 0 */
  const offsetOf = (id: number): number => {
    if (!drag) return 0;
    if (id === drag.id) return drag.dy;
    const i = drag.ids.indexOf(id);
    if (i < 0) return 0;
    if (i > drag.from && i <= drag.to) return -rowH;
    if (i < drag.from && i >= drag.to) return rowH;
    return 0;
  };

  return { drag, onPressStart, offsetOf };
}
