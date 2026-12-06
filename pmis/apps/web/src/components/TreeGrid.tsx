import { ChevronDown, ChevronRight } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

export type TreeNode = { id: string; label: string; meta?: ReactNode; href?: string; children?: TreeNode[]; /** true: it can open, its children are not loaded yet */ lazy?: boolean };
type Flat = { node: TreeNode; level: number; parent: string; open: boolean; can: boolean };

function flatten(nodes: TreeNode[], open: Set<string>, level = 1, parent = '', out: Flat[] = []): Flat[] {
  for (const n of nodes) {
    const can = !!n.children?.length || !!n.lazy, isOpen = can && open.has(n.id);
    out.push({ node: n, level, parent, open: isOpen, can });
    if (isOpen && n.children) flatten(n.children, open, level + 1, n.id, out);
  }
  return out;
}

/**
 * V-2: one reusable tree grid (ARIA treegrid). Down and Up move, Right opens or goes to the first child, Left closes or goes to the parent, Home and End jump.
 * Layout only: the screen supplies the nodes, so a person sees exactly what the list already lets them see. The open state is held by the screen.
 */
export function TreeGrid({ nodes, open, onToggle, label, testid }: { nodes: TreeNode[]; open: Set<string>; onToggle: (id: string, open: boolean) => void; label: string; testid: string }) {
  const { t } = useTranslation();
  const rows = useMemo(() => flatten(nodes, open), [nodes, open]);
  const [active, setActive] = useState('');
  const cur = Math.max(0, rows.findIndex((r) => r.node.id === active));
  const go = (i: number) => { const r = rows[Math.min(rows.length - 1, Math.max(0, i))]; if (r) setActive(r.node.id); };
  const key = (e: React.KeyboardEvent) => {
    const r = rows[cur]; if (!r || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); go(cur + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); go(cur - 1); }
    else if (e.key === 'Home') { e.preventDefault(); go(0); }
    else if (e.key === 'End') { e.preventDefault(); go(rows.length - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); if (r.can && !r.open) onToggle(r.node.id, true); else if (r.open) go(cur + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (r.open) onToggle(r.node.id, false); else if (r.parent) go(rows.findIndex((x) => x.node.id === r.parent)); }
    else if ((e.key === 'Enter' || e.key === ' ') && r.can) { e.preventDefault(); onToggle(r.node.id, !r.open); }
  };
  return (
    <div className="card overflow-hidden" data-testid={testid}>
      <div role="treegrid" aria-label={label} tabIndex={0} aria-activedescendant={rows[cur] ? `${testid}-${rows[cur].node.id}` : undefined} onKeyDown={key} className="max-h-[75vh] overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-accent" data-testid={`${testid}-grid`}>
        {rows.map((r, i) => (
          <div key={r.node.id} id={`${testid}-${r.node.id}`} role="row" aria-level={r.level} aria-expanded={r.can ? r.open : undefined} aria-selected={i === cur} data-testid={`${testid}-row-${r.node.id}`}
            className={`flex items-center gap-2 border-b border-line px-2 py-1.5 ${i === cur ? 'bg-accentSoft' : ''}`} style={{ paddingInlineStart: `${(r.level - 1) * 1.25 + 0.5}rem` }}>
            {r.can ? (
              <button type="button" tabIndex={-1} className="btn px-1 py-1" aria-label={r.open ? t('treeGrid.collapse') : t('treeGrid.expand')} data-testid={`${testid}-toggle-${r.node.id}`} onClick={() => { setActive(r.node.id); onToggle(r.node.id, !r.open); }}>
                {r.open ? <ChevronDown size={14} aria-hidden className="rtl:rotate-180" /> : <ChevronRight size={14} aria-hidden className="rtl:rotate-180" />}
              </button>
            ) : <span className="w-6" aria-hidden />}
            <span role="gridcell" className="min-w-0 flex-1 truncate">{r.node.href ? <Link to={r.node.href} className="font-semibold hover:underline" onClick={() => setActive(r.node.id)}>{r.node.label}</Link> : <span className={r.level === 1 ? 'font-bold' : ''}>{r.node.label}</span>}</span>
            {r.node.meta != null && <span role="gridcell" className="shrink-0 text-xs text-mute">{r.node.meta}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
