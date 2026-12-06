import { ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { loadPref, savePref } from '@/lib/localPref';

/**
 * LI-6: the one tree look and behaviour. Every screen that opens and closes a branch (the sidebar groups, the Studio tree, the task grid stages, the Site Master
 * bands, the dashboard progress rows) uses these three pieces, so the arrow, the indent, the keys and the RTL mirror are the same everywhere.
 */

/** The branch indent: children sit under their parent with a guide line on the start side (mirrors in RTL). */
export const TREE_INDENT = 'ms-6 border-s border-line ps-2';

/** The arrow: points to the end side when closed, down when open; mirrors in RTL; no motion when the person asked for less. */
export function TreeChevron({ open, size = 14, className = '' }: { open: boolean; size?: number; className?: string }) {
  return <ChevronRight size={size} aria-hidden className={`shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-90 rtl:-rotate-90' : 'rtl:rotate-180'} ${className}`} />;
}

/** Keys on a branch toggle: the arrow towards the end opens, the arrow towards the start closes (swapped in RTL). Enter and Space are the button's own. */
export function treeKey(e: KeyboardEvent, open: boolean, onToggle: () => void) {
  const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
  const openKey = rtl ? 'ArrowLeft' : 'ArrowRight';
  const closeKey = rtl ? 'ArrowRight' : 'ArrowLeft';
  if ((e.key === openKey && !open) || (e.key === closeKey && open)) { e.preventDefault(); onToggle(); }
}

/** A button that opens or closes a branch. The default hit area is 32 px square so the arrow is easy to hit with a finger or a mouse. `label` is the full accessible name ("Collapse: Registers"); `children` shows next to the arrow when the toggle carries text. */
export function TreeToggle({ open, label, onToggle, testid, className = 'inline-flex min-h-8 min-w-8 items-center justify-center rounded-md p-1', size, title, children }: {
  open: boolean; label: string; onToggle: () => void; testid?: string; className?: string; size?: number; title?: string; children?: ReactNode;
}) {
  return (
    <button type="button" aria-expanded={open} aria-label={label} title={title} data-testid={testid} className={className} onClick={onToggle} onKeyDown={(e) => treeKey(e, open, onToggle)}>
      <TreeChevron open={open} size={size} />{children}
    </button>
  );
}

/** The children of a branch. */
export function TreeGroup({ children, className = '', label, testid }: { children: ReactNode; className?: string; label?: string; testid?: string }) {
  return <div role="group" aria-label={label} data-testid={testid} className={`${TREE_INDENT} ${className}`}>{children}</div>;
}

/** The count of a branch ("12"), muted, numerals kept left to right. */
export function TreeCount({ n, testid }: { n: number; testid?: string }) {
  return <span className="mono shrink-0 rounded-full bg-card2 px-1.5 text-xs text-mute" dir="ltr" data-testid={testid}>{n}</span>;
}

/** Row actions that show on hover or keyboard focus of the row (the row carries `group`), and stay visible on touch screens. */
export function TreeActions({ children, testid }: { children: ReactNode; testid?: string }) {
  return <span data-testid={testid} className="flex shrink-0 items-center gap-1 opacity-100 transition-opacity focus-within:opacity-100 motion-reduce:transition-none [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100">{children}</span>;
}

/** The open branches of one tree, kept per person on this device. `defaults` are the ids open the first time. */
export function useTreeOpen(key: string, defaults: string[] = []) {
  const [open, setOpen] = useState<string[]>(() => { const v = loadPref<unknown>(key, defaults); return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : defaults; });
  const toggle = (id: string) => setOpen((o) => { const n = o.includes(id) ? o.filter((x) => x !== id) : [...o, id]; savePref(key, n); return n; });
  return { isOpen: (id: string) => open.includes(id), toggle, open };
}

/** Scrolls the active row into view once when the tree appears or the active row changes. Attach the ref to the row marked `aria-current`. */
export function useScrollToActive<T extends HTMLElement>(active: string | null | undefined) {
  const ref = useRef<T | null>(null);
  useEffect(() => { if (active && ref.current && typeof ref.current.scrollIntoView === 'function') ref.current.scrollIntoView({ block: 'nearest' }); }, [active]);
  return ref;
}

/** The tree container: role=tree, so a screen reader announces the structure. Branch toggles keep their arrow keys; `aria-label` names the tree. */
export function Tree({ children, label, testid, className = '' }: { children: ReactNode; label: string; testid?: string; className?: string }) {
  return <div role="tree" aria-label={label} data-testid={testid} className={className}>{children}</div>;
}
