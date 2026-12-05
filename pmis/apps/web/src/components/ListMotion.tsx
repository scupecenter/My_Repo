import { QueryClientContext } from '@tanstack/react-query';
import { createElement, useContext, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { useListMotionSettings } from '@/api/listMotion';
import { motionReduced } from '@/lib/motion';

/** MO-5: lists with more rows than this are not animated (the cost of measuring every row grows with the list). */
export const FLIP_MAX_ROWS = 120;
const DURATION = 200;

function fieldPwa() {
  return typeof location !== 'undefined' && location.pathname.startsWith('/field');
}

/**
 * MO-5: a list whose rows or cards (children with `data-flip-key`) glide to their new place when one is added, removed, moved, filtered or sorted, and a new one
 * rises in. Settings > Screens > Interface > List motion, "Animate rows and cards" (off by default). It is off by itself when the person chose reduced motion (the
 * Settings choice or the system one, as MO-1), in the Field app, and on a list of more than FLIP_MAX_ROWS rows. Positions are the offsets inside the list, so
 * scrolling never counts as a move, and in Arabic the same offsets mirror. Rows removed simply close up: the others glide into the gap.
 */
export function FlipList(p: FlipProps) {
  // outside the app providers (an isolated component) the list is plain
  return useContext(QueryClientContext) ? <FlipInner {...p} /> : createElement(p.as ?? 'ul', { ...omitAs(p) }, p.children);
}
type FlipProps = { as?: 'ul' | 'ol' | 'div' | 'tbody'; children: ReactNode } & Omit<HTMLAttributes<HTMLElement>, 'children'>;
function omitAs({ as: _a, children: _c, ...rest }: FlipProps) { return rest; }

function FlipInner({ as = 'ul', children, ...rest }: FlipProps) {
  const { rows } = useListMotionSettings();
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const seen = useRef<Map<string, { x: number; y: number }> | null>(null);
  useLayoutEffect(() => {
    if (!root) return;
    const items = (Array.from(root.children) as HTMLElement[]).filter((el) => el.hasAttribute('data-flip-key'));
    if (!rows || items.length > FLIP_MAX_ROWS || fieldPwa() || motionReduced() || typeof items[0]?.animate !== 'function') { seen.current = null; return; }
    const now = new Map<string, { x: number; y: number }>();
    for (const el of items) now.set(el.dataset.flipKey as string, { x: el.offsetLeft, y: el.offsetTop });
    const before = seen.current;
    seen.current = now;
    if (!before) return;
    for (const el of items) {
      const k = el.dataset.flipKey as string, was = before.get(k), at = now.get(k);
      if (!at) continue;
      if (!was) { el.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: DURATION, easing: 'cubic-bezier(0.2, 0, 0, 1)' }); continue; }
      const dx = was.x - at.x, dy = was.y - at.y;
      if (dx || dy) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: DURATION, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
    }
  });
  return createElement(as, { ...rest, ref: setRoot }, children);
}

const PLAIN = /^-?\d{1,3}(,\d{3})*(\.\d+)?$|^-?\d+(\.\d+)?$/;
const NUM = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

/**
 * MO-5: a counter that counts from the old figure to the new one (about 0.4 s) when the figure changes. Only a plain number or a plain formatted figure
 * ("1,234") is animated; anything else (a percent, a date, an element) is shown as it is. Off by default (Settings > Screens > Interface > List motion,
 * "Count figures up and down"), and off with reduced motion. The final text is always the exact figure.
 */
export function AnimatedValue({ value }: { value: ReactNode }) {
  return useContext(QueryClientContext) ? <CountInner value={value} /> : <>{value}</>;
}

function CountInner({ value }: { value: ReactNode }) {
  const { counters } = useListMotionSettings();
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : null;
  const target = text !== null && PLAIN.test(text) ? Number(text.replace(/,/g, '')) : null;
  const [shown, setShown] = useState<number | null>(target);
  const from = useRef<number | null>(target);
  useLayoutEffect(() => {
    if (target === null || !counters || motionReduced() || fieldPwa() || from.current === null || from.current === target) { from.current = target; setShown(target); return; }
    const a = from.current, t0 = performance.now();
    let id = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / 400);
      setShown(p >= 1 ? target : a + (target - a) * (1 - Math.pow(1 - p, 3)));
      if (p < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    from.current = target;
    return () => cancelAnimationFrame(id);
  }, [target, counters]);
  if (target === null || text === null || shown === null || shown === target) return <>{value}</>;
  const frac = text.includes('.') || Math.abs(shown) < 1e9 && !Number.isInteger(target) ? 1 : 0;
  return <>{frac ? NUM.format(shown) : NUM.format(Math.round(shown))}</>;
}
