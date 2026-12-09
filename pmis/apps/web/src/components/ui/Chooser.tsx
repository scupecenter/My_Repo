import * as Popover from '@radix-ui/react-popover';
import { Check, ChevronDown, Plus, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * DS-4 stage 2b (LI-2, LI-4): the one chooser. Type-ahead, recents on top, groups, a lead (colour dot, avatar or icon) before each option, single or multiple
 * choice (multiple shows chips and "+N" past `maxChips`), "create new" where the list allows it, and the full keyboard: arrows, Home, End, Enter, Escape.
 * Combobox and PeoplePicker are thin callers of this component. It only draws and reports a choice; what a choice may do stays with the caller.
 */
export type ChooserOption = { id: string; label: string; hint?: string; lead?: ReactNode; badge?: ReactNode; disabled?: boolean; search?: string; group?: string };

export interface ChooserProps {
  testid: string;
  label: string;
  placeholder: string;
  emptyText: string;
  options: ChooserOption[];
  /** The chosen options (zero or one in single mode). Objects, so a chip keeps its label when the list changes under a remote search. */
  selected: ChooserOption[];
  onPick: (o: ChooserOption) => void;
  /** Multiple mode: a chip gets a remove button and the list stays open after a pick. */
  multiple?: boolean;
  onRemove?: (o: ChooserOption) => void;
  /** The list comes from a remote search: no local filtering, `onQuery` receives the text. */
  remote?: boolean;
  onQuery?: (q: string) => void;
  /** Remote lists show nothing until this many characters are typed (0 shows the list at once). */
  minQuery?: number;
  /** Remember the last picks under this key (in this browser) and show them first, under "Recent", while nothing is typed. */
  recentsKey?: string;
  maxChips?: number;
  onCreate?: (text: string) => void;
  createLabel?: (text: string) => string;
  tip?: string;
  width?: string;
  autoFocus?: boolean;
  /** Draw the list in place instead of in a popover (a picker that is the main content of a dialog). */
  inline?: boolean;
  /** Content under the list, for example an "add all" button. */
  footer?: ReactNode;
  /** The whole field is disabled (a locked choice on an edit form). */
  disabled?: boolean;
  /** Pass an empty label only when an external <label htmlFor> names the input: its aria-label is then omitted so the label association wins. */
  inputId?: string;
  invalid?: boolean;
  describedBy?: string;
  rootTestId?: string;
  optionTestId?: (o: ChooserOption) => string;
  chipTestId?: (o: ChooserOption) => string;
  chipLabel?: (o: ChooserOption) => ReactNode;
}

const RECENT_MAX = 5;
const readRecents = (k?: string): string[] => { if (!k) return []; try { return JSON.parse(localStorage.getItem(`chooser.recent.${k}`) ?? '[]') as string[]; } catch { return []; } };
const writeRecent = (k: string | undefined, id: string) => { if (!k) return; try { localStorage.setItem(`chooser.recent.${k}`, JSON.stringify([id, ...readRecents(k).filter((x) => x !== id)].slice(0, RECENT_MAX))); } catch { /* storage may be blocked; recents are optional */ } };

export function Chooser(p: ChooserProps) {
  const { t } = useTranslation();
  const uid = useId();
  const { testid, options, selected, multiple, remote, minQuery = 0, maxChips = 5 } = p;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [rv, setRv] = useState(0);
  const [nav, setNav] = useState<{ k: string; i: number } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const chosen = useMemo(() => new Set(selected.map((s) => s.id)), [selected]);
  const needle = q.trim().toLowerCase();
  const typedEnough = !remote || needle.length >= minQuery;
  const rows = useMemo(() => {
    void rv; // recents live in storage: a pick bumps rv so they are read again
    if (!typedEnough) return [] as (ChooserOption & { section?: string })[];
    let list = remote || !needle ? options : options.filter((o) => `${o.label} ${o.search ?? ''} ${o.hint ?? ''}`.toLowerCase().includes(needle));
    const rec = !needle ? readRecents(p.recentsKey).map((id) => list.find((o) => o.id === id)).filter((o): o is ChooserOption => !!o) : [];
    if (rec.length) list = [...rec.map((o) => ({ ...o, group: t('ui.recent') })), ...list.filter((o) => !rec.some((r) => r.id === o.id))];
    return list.map((o) => ({ ...o, section: o.group }));
  }, [options, needle, remote, typedEnough, p.recentsKey, rv, t]);
  const canCreate = !!p.onCreate && needle.length > 0 && !options.some((o) => o.label.toLowerCase() === needle);
  const sig = `${open}|${selected.map((s) => s.id).join(',')}|${rows.map((o) => o.id).join(',')}`;
  const active = nav && nav.k === sig ? nav.i : Math.max(0, rows.findIndex((o) => chosen.has(o.id)));
  const setActive = (i: number) => setNav({ k: sig, i });
  useEffect(() => { if (p.autoFocus) input.current?.focus(); }, [p.autoFocus]);
  const listShown = p.inline ? typedEnough : open;
  const close = () => { setOpen(false); setQ(''); p.onQuery?.(''); };
  const pick = (o: ChooserOption | undefined) => {
    if (!o || o.disabled) return;
    writeRecent(p.recentsKey, o.id); setRv((n) => n + 1);
    p.onPick(o);
    if (multiple) { setQ(''); p.onQuery?.(''); } else close();
  };
  const move = (d: number) => { if (!rows.length) return; let i = active; for (let n = 0; n < rows.length; n++) { i = (i + d + rows.length) % rows.length; if (!rows[i]?.disabled) break; } setActive(i); };
  const onKey = (e: KeyboardEvent) => {
    const shown = p.inline ? true : open;
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!shown) setOpen(true); else move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (!shown) setOpen(true); else move(-1); }
    else if (e.key === 'Home' && shown) { e.preventDefault(); setActive(0); }
    else if (e.key === 'End' && shown) { e.preventDefault(); setActive(Math.max(0, rows.length - 1)); }
    else if (e.key === 'Enter' && shown && rows[active]) { e.preventDefault(); e.stopPropagation(); pick(rows[active]); }
    else if (e.key === 'Enter' && shown && canCreate) { e.preventDefault(); e.stopPropagation(); p.onCreate?.(q.trim()); close(); }
    else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Backspace' && multiple && !q && selected.length) p.onRemove?.(selected[selected.length - 1]!);
  };
  const listId = `${uid}-list`, optId = (i: number) => `${uid}-opt-${i}`;
  const current = !multiple ? selected[0] : undefined;
  const chips = multiple ? (expanded ? selected : selected.slice(0, maxChips)) : [];
  const list = (
    <div id={listId} role="listbox" aria-label={p.label} aria-multiselectable={multiple || undefined}>
      {rows.map((o, i) => (
        <div key={`${o.section ?? ''}|${o.id}`}>
          {o.section && o.section !== rows[i - 1]?.section && <div className="px-2 pb-0.5 pt-1.5 text-xs font-semibold text-mute" role="presentation">{o.section}</div>}
          <button type="button" id={optId(i)} role="option" disabled={o.disabled} aria-selected={chosen.has(o.id)} aria-disabled={o.disabled || undefined} data-testid={p.optionTestId?.(o) ?? `${testid}-opt-${o.id}`} data-active={i === active ? '' : undefined}
            onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o)}
            className={`flex w-full cursor-pointer items-start gap-2 rounded text-start px-2 py-1.5 text-sm ${i === active ? 'bg-hover' : ''} ${o.disabled ? 'cursor-not-allowed opacity-50' : ''}`}>
            {o.lead && <span className="mt-0.5 shrink-0">{o.lead}</span>}
            <span className="min-w-0 flex-1"><span className={`block truncate ${chosen.has(o.id) ? 'font-semibold' : ''}`}>{o.label}</span>{o.hint && <span className="block text-xs text-mute">{o.hint}</span>}</span>
            {o.badge}
            {chosen.has(o.id) && <Check size={14} aria-hidden className="mt-0.5 shrink-0" />}
          </button>
        </div>
      ))}
      {canCreate && (
        <div role="option" aria-selected={false} data-testid={`${testid}-create`} onMouseDown={(e) => e.preventDefault()} onClick={() => { p.onCreate?.(q.trim()); close(); }}
          className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm text-accentText hover:bg-hover"><Plus size={14} aria-hidden />{p.createLabel?.(q.trim()) ?? t('ui.create_new', { name: q.trim() })}</div>
      )}
      {!rows.length && !canCreate && typedEnough && <p className="px-2 py-2 text-sm text-mute" role="status" data-testid={`${testid}-empty`}>{p.emptyText}</p>}
      {p.footer}
    </div>
  );
  const field = (
    <div className="relative">
      <input
        ref={input} id={p.inputId} aria-invalid={p.invalid || undefined} aria-describedby={p.describedBy}
        role="combobox" aria-expanded={p.inline ? listShown : open} aria-controls={listId} aria-autocomplete="list" aria-label={p.label || undefined} title={p.tip ?? p.label}
        aria-activedescendant={listShown && rows[active] ? optId(active) : undefined} data-testid={testid} autoComplete="off" spellCheck={false}
        className="input w-full pe-8" placeholder={current ? current.label : p.placeholder}
        value={open || multiple || p.inline ? q : (current?.label ?? '')}
        disabled={p.disabled}
        onChange={(e) => { setQ(e.target.value); p.onQuery?.(e.target.value); if (!open) setOpen(true); }} onKeyDown={onKey}
        onClick={() => { if (!p.disabled) setOpen(true); }} onFocus={(e) => { if (!multiple && !p.inline) e.currentTarget.select(); }}
      />
      {!p.inline && <ChevronDown size={14} aria-hidden className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 text-mute" />}
    </div>
  );
  return (
    <div data-testid={p.rootTestId} className={p.width ?? 'w-full'}>
      {multiple && selected.length > 0 && (
        <div className="mb-1 flex flex-wrap gap-1">
          {chips.map((s) => (
            <span key={s.id} className="chip gap-1 bg-openBg text-openInk" data-testid={p.chipTestId?.(s)}>
              {s.lead}{p.chipLabel ? p.chipLabel(s) : s.label}
              <button type="button" aria-label={t('common.remove')} onClick={() => p.onRemove?.(s)}><X size={12} /></button>
            </span>
          ))}
          {selected.length > maxChips && <button type="button" className="chip border border-line" data-testid={`${testid}-more`} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? t('ui.fewer') : `+${selected.length - maxChips}`}</button>}
        </div>
      )}
      {p.inline ? (
        <>
          {field}
          {listShown && <div className="card mt-1 max-h-40 overflow-y-auto p-1">{list}</div>}
        </>
      ) : (
        <Popover.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setQ(''); p.onQuery?.(''); } }}>
          <Popover.Anchor asChild>{field}</Popover.Anchor>
          <Popover.Portal>
            <Popover.Content align="start" sideOffset={4} onOpenAutoFocus={(e) => e.preventDefault()} onInteractOutside={(e) => { if (e.target instanceof Node && input.current?.contains(e.target)) e.preventDefault(); }}
              className="card z-50 max-h-72 w-[var(--radix-popover-trigger-width)] min-w-56 overflow-auto p-1 shadow-lg" data-testid={`${testid}-panel`}>{list}</Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
    </div>
  );
}
