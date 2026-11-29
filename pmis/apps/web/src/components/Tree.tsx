import { ChevronRight } from 'lucide-react';
import type { KeyboardEvent, ReactNode } from 'react';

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

/** A button that opens or closes a branch. `label` is the full accessible name ("Collapse: Registers"); `children` shows next to the arrow when the toggle carries text. */
export function TreeToggle({ open, label, onToggle, testid, className = 'rounded-md p-1', size, title, children }: {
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
