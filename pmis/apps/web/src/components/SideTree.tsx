import { ChevronDown, ChevronRight, PanelLeftClose, PanelLeftOpen, Search, X } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import * as Dialog from '@radix-ui/react-dialog';
import { Tip } from './Tip';

/** The side-tree "File Explorer" panel (spec docs/plans/specs/library-tree-view.md): a collapsible, resizable tree on the left of a list.
 *  Selecting a node filters the list; the tree is built from data the page already has. Open state and width are remembered per user
 *  (storageKey). Keyboard: arrows move and expand/collapse, Enter selects, typing in the box filters and jumps. Mobile: a drawer. */

export interface SideTreeNode { id: string; label: string; mono?: boolean; count?: number; children?: SideTreeNode[] }

const store = {
  get: (k: string) => { try { return localStorage.getItem(`sidetree.${k}`); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(`sidetree.${k}`, v); } catch { /* private mode */ } },
};

type Flat = { node: SideTreeNode; depth: number; parent: string | null; hasKids: boolean };

function flatten(nodes: SideTreeNode[], open: Set<string>, depth = 0, parent: string | null = null, out: Flat[] = []): Flat[] {
  for (const n of nodes) {
    const hasKids = !!n.children?.length;
    out.push({ node: n, depth, parent, hasKids });
    if (hasKids && open.has(n.id)) flatten(n.children!, open, depth + 1, n.id, out);
  }
  return out;
}

/** Nodes whose label (or a descendant's) matches the search; matching keeps its ancestors so the path stays visible. */
function filterNodes(nodes: SideTreeNode[], q: string): SideTreeNode[] {
  const go = (ns: SideTreeNode[]): SideTreeNode[] => {
    const out: SideTreeNode[] = [];
    for (const n of ns) {
      const kids = n.children ? go(n.children) : [];
      if (n.label.toLowerCase().includes(q) || kids.length) out.push(kids.length ? { ...n, children: kids } : n);
    }
    return out;
  };
  return go(nodes);
}

function openIds(ns: SideTreeNode[], out: string[] = []): string[] {
  for (const n of ns) {
    if (n.children?.length) {
      out.push(n.id);
      openIds(n.children, out);
    }
  }
  return out;
}

export function SideTree({ testid, nodes, selected, onSelect, storageKey, toolbar, defaultExpanded }: {
  testid: string; nodes: SideTreeNode[]; selected: string | null; onSelect: (id: string | null) => void; storageKey: string; toolbar?: ReactNode; defaultExpanded?: string[];
}) {
  const { t } = useTranslation();
  const [openPanel, setOpenPanel] = useState(() => store.get(`${storageKey}.open`) !== '0');
  const [width, setWidth] = useState(() => Number(store.get(`${storageKey}.w`)) || 260);
  const [expanded, setExpanded] = useState<Set<string>>(() => { const s = store.get(`${storageKey}.x`); return s === null ? new Set(defaultExpanded ?? []) : new Set(s.split('|').filter(Boolean)); });
  const [q, setQ] = useState('');
  const [drawer, setDrawer] = useState(false);
  const [focus, setFocus] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const widthRef = useRef(width);
  const searching = !!q.trim();
  const shown = useMemo(() => (searching ? filterNodes(nodes, q.trim().toLowerCase()) : nodes), [nodes, q, searching]);
  // a search opens every branch on a matching path so the matches are visible
  const openSet = useMemo(() => (searching ? new Set(openIds(shown)) : expanded), [searching, shown, expanded]);
  const flat = useMemo(() => flatten(shown, openSet), [shown, openSet]);

  const persist = (x: Set<string>) => { setExpanded(x); store.set(`${storageKey}.x`, [...x].join('|')); };
  const toggleKids = (id: string) => { const n = new Set(expanded); if (!n.delete(id)) n.add(id); persist(n); };
  const pick = (id: string | null) => { onSelect(id); setDrawer(false); };
  const togglePanel = () => { const v = !openPanel; setOpenPanel(v); store.set(`${storageKey}.open`, v ? '1' : '0'); };

  const onKey = (e: React.KeyboardEvent) => {
    if (!flat.length) return;
    const jump = (ix: number) => { const n = Math.max(0, Math.min(ix, flat.length - 1)); setFocus(n); requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-ix="${n}"]`)?.focus()); };
    if (e.key === 'ArrowDown') { e.preventDefault(); jump(focus + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); jump(focus - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); const f = flat[focus]; if (f?.hasKids && !openSet.has(f.node.id)) toggleKids(f.node.id); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); const f = flat[focus]; if (f?.hasKids && openSet.has(f.node.id)) toggleKids(f.node.id); }
    else if (e.key === 'Enter') { e.preventDefault(); if (focus < 0) { pick(null); return; } const f = flat[focus]; if (f) pick(f.node.id === selected ? null : f.node.id); }
    // typing a character opens the tree search (spec: "typing opens the tree search")
    else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== ' ') { e.preventDefault(); setQ((v) => v + e.key); setFocus(0); searchRef.current?.focus(); }
    else return;
  };

  const tree = (
    <div className="flex h-full min-h-0 flex-col" onKeyDown={onKey}>
      <div className="relative p-2">
        <Search size={14} className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-mute" aria-hidden />
        <input ref={searchRef} className="input w-full ps-8" data-testid={`${testid}-search`} placeholder={t('tree.search_ph')} aria-label={t('tree.search_ph')}
          value={q} onChange={(e) => { setQ(e.target.value); setFocus(0); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && flat[0]) { e.preventDefault(); pick(flat[0].node.id); } e.stopPropagation(); }} />
      </div>
      <ul ref={listRef} role="tree" aria-label={t('tree.title')} data-testid={`${testid}-tree`} className="min-h-0 flex-1 overflow-y-auto px-1 pb-2 text-sm">
        <li role="treeitem" aria-selected={selected === null} data-ix="-1" tabIndex={0}
          className={`cursor-pointer rounded px-2 py-1 font-semibold ${selected === null ? 'bg-openBg text-openInk' : 'hover:bg-hover'}`}
          data-testid={`${testid}-all`} onClick={() => pick(null)} onFocus={() => setFocus(-1)}>{t('tree.all')}</li>
        {flat.map((f, ix) => (
          <li key={f.node.id} role="treeitem" aria-expanded={f.hasKids ? openSet.has(f.node.id) : undefined} aria-selected={selected === f.node.id}
            data-ix={ix} tabIndex={ix === Math.min(focus, flat.length - 1) ? 0 : -1} style={{ paddingInlineStart: `${8 + f.depth * 16}px` }}
            className={`flex cursor-pointer items-center gap-1 rounded py-1 pe-2 ${selected === f.node.id ? 'bg-openBg font-semibold text-openInk' : 'hover:bg-hover'}`}
            data-testid={`${testid}-node-${f.node.id}`} data-depth={f.depth}
            onClick={() => (f.hasKids && !searching ? toggleKids(f.node.id) : null, pick(f.node.id === selected ? null : f.node.id))}
            onFocus={() => setFocus(ix)}>
            {f.hasKids
              ? (openSet.has(f.node.id) ? <ChevronDown size={14} className="shrink-0 text-mute" aria-hidden /> : <ChevronRight size={14} className="shrink-0 text-mute rtl:-scale-x-100" aria-hidden />)
              : <span className="w-3.5 shrink-0" />}
            <span className={`min-w-0 flex-1 truncate ${f.node.mono ? 'mono' : ''}`}>{f.node.label}</span>
            {f.node.count !== undefined && <span className="text-xs text-mute" data-testid={`${testid}-count-${f.node.id}`}>{f.node.count}</span>}
          </li>
        ))}
        {!flat.length && <li className="px-2 py-1 text-mute" data-testid={`${testid}-none`}>{t('tree.no_match')}</li>}
      </ul>
    </div>
  );

  return (
    <>
      {/* mobile: a drawer over the content */}
      <Dialog.Root open={drawer} onOpenChange={setDrawer}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[65] bg-scrim/60 md:hidden" />
          <Dialog.Content className="fixed inset-y-0 start-0 z-[66] w-[300px] bg-card shadow-lg md:hidden" aria-label={t('tree.title')} data-testid={`${testid}-drawer`}>
            <div className="flex items-center justify-between border-b border-line p-2">
              <b className="text-sm">{t('tree.title')}</b>
              <Dialog.Close className="btn px-2 py-1" aria-label={t('common.close')}><X size={16} /></Dialog.Close>
            </div>
            {tree}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <div className="mb-2 md:hidden">{toolbar}
        <button type="button" className="btn" data-testid={`${testid}-open-drawer`} onClick={() => setDrawer(true)}><PanelLeftOpen size={16} />{t('tree.title')}</button>
      </div>
      {/* desktop: the panel */}
      {openPanel ? (
        <aside className="relative me-3 hidden shrink-0 rounded border border-line bg-card md:block" style={{ width }} data-testid={testid} aria-label={t('tree.title')}>
          <div className="flex items-center justify-between border-b border-line px-2 py-1">
            <span className="text-xs font-semibold text-mute">{t('tree.title')}</span>
            <Tip text={t('tree.collapse')}><button type="button" className="btn px-1 py-0.5" aria-label={t('tree.collapse')} data-testid={`${testid}-collapse`} onClick={togglePanel}><PanelLeftClose size={14} /></button></Tip>
          </div>
          {tree}
          <div role="separator" aria-orientation="vertical" aria-label={t('tree.resize')} data-testid={`${testid}-resize`}
            tabIndex={0} aria-valuenow={width} aria-valuemin={180} aria-valuemax={480}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
              e.preventDefault(); e.stopPropagation();
              const step = (e.key === 'ArrowRight' ? 16 : -16) * (document.dir === 'rtl' ? -1 : 1);
              const nw = Math.min(480, Math.max(180, width + step));
              widthRef.current = nw; setWidth(nw); store.set(`${storageKey}.w`, String(nw));
            }}
            className="absolute inset-y-0 end-0 w-1.5 cursor-col-resize hover:bg-accentSoft"
            onPointerDown={(e) => {
              const x0 = e.clientX, w0 = width;
              const move = (ev: PointerEvent) => { const nw = Math.min(480, Math.max(180, w0 + (ev.clientX - x0) * (document.dir === 'rtl' ? -1 : 1))); widthRef.current = nw; setWidth(nw); };
              const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); store.set(`${storageKey}.w`, String(widthRef.current)); };
              addEventListener('pointermove', move); addEventListener('pointerup', up);
              e.preventDefault();
            }} />
        </aside>
      ) : (
        <Tip text={t('tree.expand')}><button type="button" className="btn mb-2 hidden md:flex" aria-label={t('tree.expand')} data-testid={`${testid}-expand`} onClick={togglePanel}><PanelLeftOpen size={16} />{t('tree.title')}</button></Tip>
      )}
    </>
  );
}
