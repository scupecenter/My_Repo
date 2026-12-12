import { useRef, useState, type PointerEvent } from 'react';

/**
 * C5-12 (0.15.10551): pointer drag for a vertical list — mouse, touch and pen through one
 * pointer-events path (HTML5 drag-and-drop does not fire on touch). The handle takes the pointer;
 * moving it past half an item swaps the live order; releasing commits it. Up/down buttons stay the
 * keyboard alternative (the panel renders them next to every row).
 */
export function dragTargetIndex(startIndex: number, deltaY: number, itemHeight: number, count: number): number {
  if (count <= 0 || itemHeight <= 0) return startIndex;
  return Math.min(count - 1, Math.max(0, startIndex + Math.round(deltaY / itemHeight)));
}

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return [...items];
  const next = [...items];
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
}

/** Live reorder state for one list; the caller commits the final order (a mutation). */
export function usePointerReorder<T>(items: readonly T[], onCommit: (next: T[]) => void) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [live, setLive] = useState<readonly T[] | null>(null);
  const drag = useRef<{ startIndex: number; at: number; startY: number; height: number; current: T[] } | null>(null);
  const shown = live ?? items;

  const handleProps = (index: number) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      const el = e.currentTarget.closest('[data-reorder-row]') as HTMLElement | null;
      const height = el?.getBoundingClientRect().height ?? 0;
      if (height <= 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { startIndex: index, at: index, startY: e.clientY, height, current: [...items] };
      setDragIndex(index);
      setLive([...items]);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d) return;
      const target = dragTargetIndex(d.startIndex, e.clientY - d.startY, d.height, d.current.length);
      if (target !== d.at) {
        d.current = moveItem(d.current, d.at, target);
        d.at = target;
        setLive(d.current);
        setDragIndex(target);
      }
    },
    onPointerUp: () => {
      const d = drag.current;
      drag.current = null;
      setDragIndex(null);
      setLive(null);
      if (d && JSON.stringify(d.current) !== JSON.stringify(items)) onCommit(d.current);
    },
    onPointerCancel: () => {
      drag.current = null;
      setDragIndex(null);
      setLive(null);
    },
  });

  return { shown, dragIndex, handleProps };
}
