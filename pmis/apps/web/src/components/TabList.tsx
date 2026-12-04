import { useCallback, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';

type Ind = { left: number; width: number; top: number; animate: boolean };

/**
 * MO-3: the tab strip with one underline that slides from the old tab to the new one (the motion roles of motion.css: `panel` time, `standard` curve).
 * It wraps the existing tabs unchanged: the tabs keep their own role="tab" and aria-selected, so the keyboard, the router links and the tests behave as before.
 * The indicator is measured from the selected tab; until it is measured (and under reduced motion) the tab's own underline shows, so nothing is ever missing.
 * Only for underline-style tabs. Pill-style tabs (a filled button) have no underline to slide and keep their colour change.
 */
export function TabList({ as: Tag = 'div', className = '', children, ...rest }: { as?: 'div' | 'nav'; className?: string; children: ReactNode } & Omit<HTMLAttributes<HTMLElement>, 'className' | 'children' | 'role'>) {
  const ref = useRef<HTMLElement | null>(null);
  const [ind, setInd] = useState<Ind | null>(null);
  const measure = useCallback(() => {
    const root = ref.current;
    const on = root?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!root || !on || on.offsetWidth === 0) { setInd((p) => (p === null ? p : null)); return; }
    const top = on.offsetTop + on.offsetHeight - 2; // the 2 px underline sits on the bottom edge of the selected tab
    setInd((p) => (p && p.left === on.offsetLeft && p.width === on.offsetWidth && p.top === top ? p : { left: on.offsetLeft, width: on.offsetWidth, top, animate: p !== null }));
  }, []);
  // after every render (a tab was selected, a label changed) and whenever the strip changes size (window, fonts, language)
  useLayoutEffect(measure);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    return () => ro.disconnect();
  }, [measure]);
  const Comp = Tag as 'div';
  return (
    <Comp {...rest} role="tablist" ref={ref as React.RefObject<HTMLDivElement>} className={`mo-tabs relative ${className}`} data-ind={ind ? '1' : undefined}>
      {children}
      {ind && <span aria-hidden data-testid="tab-indicator" className="mo-tab-ind" data-animate={ind.animate ? '1' : undefined} style={{ left: ind.left, width: ind.width, top: ind.top }} />}
    </Comp>
  );
}
