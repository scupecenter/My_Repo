import { useCallback, useLayoutEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { NavLink, useMatch, useResolvedPath, type NavLinkProps } from 'react-router-dom';
import { useTabListSettings } from '@/api/tabList';

type Ind = { left: number; width: number; top: number; animate: boolean };

/**
 * MO-3: the tab strip with one underline that slides from the old tab to the new one (the motion roles of motion.css: `panel` time, `standard` curve).
 * It wraps the existing tabs unchanged: the tabs keep their own role="tab" and aria-selected, so the keyboard, the router links and the tests behave as before.
 * The indicator is measured from the selected tab; until it is measured (and under reduced motion) the tab's own underline shows, so nothing is ever missing.
 * Pill-style tabs (a filled button) have no underline to slide: they pass `pill` and keep their colour change, but share the same strip (role, label, keys).
 * FINAL-U4b: every tab strip of the app is this component. Settings > Screens > Interface > Tab strips: arrow keys (Left, Right, Home, End; mirrored in Arabic) move
 * the focus from tab to tab (off by default; Enter or Space still activates). Nothing else changes.
 */
export function TabList({ as: Tag = 'div', className = '', children, pill = false, ...rest }: { as?: 'div' | 'nav'; className?: string; children: ReactNode; pill?: boolean } & Omit<HTMLAttributes<HTMLElement>, 'className' | 'children' | 'role'>) {
  const { arrow_keys: arrows } = useTabListSettings();
  const { onKeyDown, ...more } = rest;
  const ref = useRef<HTMLElement | null>(null);
  const [ind, setInd] = useState<Ind | null>(null);
  const measure = useCallback(() => {
    const root = ref.current;
    const on = root?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (pill || !root || !on || on.offsetWidth === 0) { setInd((p) => (p === null ? p : null)); return; }
    const top = on.offsetTop + on.offsetHeight - 2; // the 2 px underline sits on the bottom edge of the selected tab
    setInd((p) => (p && p.left === on.offsetLeft && p.width === on.offsetWidth && p.top === top ? p : { left: on.offsetLeft, width: on.offsetWidth, top, animate: p !== null }));
  }, [pill]);
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    onKeyDown?.(e);
    if (!arrows || e.defaultPrevented || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const root = ref.current;
    const tabs = root ? [...root.querySelectorAll<HTMLElement>('[role="tab"]')].filter((x) => !x.hasAttribute('disabled') && x.getAttribute('aria-disabled') !== 'true') : [];
    const at = tabs.indexOf(e.target as HTMLElement);
    if (at < 0) return;
    const rtl = getComputedStyle(root as HTMLElement).direction === 'rtl';
    const step = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (at + step + tabs.length) % tabs.length;
    e.preventDefault();
    tabs[to]?.focus();
  };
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
    <Comp {...more} onKeyDown={keys} role="tablist" ref={ref as React.RefObject<HTMLDivElement>} className={`mo-tabs relative ${className}`} data-ind={ind ? '1' : undefined}>
      {children}
      {ind && !pill && <span aria-hidden data-testid="tab-indicator" className="mo-tab-ind" data-animate={ind.animate ? '1' : undefined} style={{ left: ind.left, width: ind.width, top: ind.top }} />}
    </Comp>
  );
}

/** A tab that is a router link (library, settings): a NavLink with role="tab" and aria-selected following the route, for use inside a TabList. */
export function NavTab({ to, end, className, children, ...rest }: Omit<NavLinkProps, 'className'> & { className?: string | ((s: { isActive: boolean }) => string) }) {
  const path = useResolvedPath(to);
  const on = !!useMatch({ path: path.pathname, end: !!end });
  return <NavLink {...rest} to={to} end={end} role="tab" aria-selected={on} className={typeof className === 'function' ? className({ isActive: on }) : className}>{children}</NavLink>;
}
