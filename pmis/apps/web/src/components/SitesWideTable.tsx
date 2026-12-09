import { ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { SiteMasterMenuItem } from '@/api/siteMaster';
import type { SiteMasterCellTarget } from '@/components/SiteMasterGrid';
import { bareHeader } from '@/components/TableStandard';
import { useFrozenExtra } from '@/lib/frozenColsPref';
import { WideTable, type WideCell, type WideColumn, type WideInput } from '@/components/WideTable';
import type { Display } from '@/lib/tablePrefs';
import { optionsOf } from '@/lib/siteBulkEdit';
import { fmtDate } from '@/lib/time';
import { useFixedListCodes } from '@/api/lists';

export type { WideInput } from '@/components/WideTable';
export interface WideRow { site_id: string; site_code: string; row_no?: number | null; values: Record<string, string | null>; cells?: Record<string, SiteMasterCellTarget> }

/**
 * One typed edit of one cell of one site: the same target and value the grid sends to the same save path (PATCH /tasks/{task_id}, If-Match the version).
 * The value has the type of the editor: a date or text as a string, a number as a number, a yes or no as a boolean; an empty string clears the value.
 */
export interface WideEdit { row: WideRow; ord: number; target: SiteMasterCellTarget; value: string | number | boolean }

/** The editor of a cell: the API's `input_type`; an older answer without it falls back to a date for a date key or a date-shaped value, else text. */
export function inputOf(target: SiteMasterCellTarget, raw: string): WideInput {
  if (target.input_type) return target.input_type;
  return target.field || /^\d{4}-\d{2}-\d{2}$/.test(raw) ? 'date' : 'text';
}

// 0.15.849 (B-025): the statuses come from the fixed-code list SiteStatus (Settings > Registers > Lists); this row is the fallback until it loads.
const STATUSES_FALLBACK = ['not_started', 'in_progress', 'on_hold', 'completed', 'cancelled'];
type Row = WideRow & { id: string; code: string; rowNo?: number | null };

/**
 * The wide table of Site Master and its sub-menus (owner request 2026-11-22): the shared WideTable (components/WideTable.tsx) with the Master
 * columns of the menu in Master order (# and Site ID frozen, the open icon of the Site ID cell opens the site page) and this adapter for its cells.
 * Editing (owner decision 2026-11-22): a task-backed cell the API marks editable opens a typed inline editor; one edit changes only that site's cell,
 * through the same save path as the grid (the same rights, locks, gate rules and errors). Other cells stay plain, with the reason in a tooltip.
 */
export function SitesWideTable({ pending, display, menu, rows, hasMore, loadingMore, onMore, loaded, filtered, onClear, sel, onEdit, busy, height, picked, onPick, onPickAll }: {
  /** Batch edit: the value waiting in the draft, by task id and column order; shown in the cell with a Pending chip. */
  pending?: Record<string, Record<string, { to: unknown }>>;
  /** W8 item 4: the Display options of the screen (text size, alignment, density, wrap, zebra) */
  display?: Display;
  menu: SiteMasterMenuItem; rows: WideRow[]; hasMore: boolean; loadingMore: boolean; onMore: () => void; loaded: boolean; filtered: boolean; onClear: () => void;
  sel: string; onEdit: (e: WideEdit) => Promise<unknown>; busy?: boolean; height: number;
  /** the selected sites (Site IDs) for the bulk bar: a checkbox in the frozen # cell of each row and a select-all in its header */
  picked: Set<string>; onPick: (code: string) => void; onPickAll: () => void;
}) {
  const STATUSES = useFixedListCodes('SiteStatus', STATUSES_FALLBACK);
  const { t, i18n } = useTranslation();
  // # (ord 1) and Site ID (ord 2) are the two frozen columns; every other column of the menu follows in Master order
  // AGR-FROZEN-COLS-SITEHUB: the person's extra frozen columns (Settings > Screens > Tables) come first, in the order picked, and have no group header
  // (a frozen column cannot sit under a group that scrolls away). A picked column the menu does not show is skipped, so the choice holds across scopes.
  const [extra] = useFrozenExtra();
  const base = [...menu.columns].filter((c) => c.ord !== 1 && c.ord !== 2).sort((a, b) => a.ord - b.ord);
  const frozen = extra.map((o) => base.find((c) => c.ord === o)).filter((c): c is NonNullable<typeof c> => !!c);
  const cols: WideColumn[] = [...frozen, ...base.filter((c) => !frozen.includes(c))]
    .map((c) => ({ key: String(c.ord), header: bareHeader(c), top: frozen.includes(c) ? null : c.group_top, mid: frozen.includes(c) ? null : c.group_mid, title: [c.group_top, c.group_mid].filter(Boolean).join(' / ') || undefined, minWidth: c.ord === 4 ? 220 : 150 }));
  const derived = new Set(menu.columns.filter((c) => c.source_kind === 'derived').map((c) => String(c.ord)));
  const text = (ord: number, r: WideRow): string => {
    const raw = r.values[String(ord)] ?? '';
    if (!raw) return '';
    if (ord === 182 && STATUSES.includes(raw)) return t(`status.${raw}`);
    if (raw.startsWith('[') && raw.endsWith(']')) { try { const a: unknown = JSON.parse(raw); if (Array.isArray(a)) return a.map((x) => fmtDate(String(x), i18n.language)).join(', '); } catch { /* plain text */ } }
    return fmtDate(raw, i18n.language);
  };
  const label = (o: { value: string; label_en: string; label_ar: string | null }) => (i18n.language === 'ar' && o.label_ar) || o.label_en;
  const cell = (r: Row, c: WideColumn): WideCell => {
    const ord = Number(c.key);
    const target = r.cells?.[c.key];
    const wait = r.cells?.[c.key]?.task_id ? pending?.[r.cells[c.key]!.task_id]?.[c.key] : undefined;
    const x = wait ? String(wait.to ?? '') : (r.values[c.key] ?? '');
    let shown = wait ? x : text(ord, r);
    if (target && x) {
      const kind = inputOf(target, x);
      if (kind === 'list') { const o = target.options?.find((e) => e.value === x); if (o) shown = label(o); }
      if (kind === 'boolean') shown = /^(true|yes|1)$/i.test(x) ? t('common.yes') : t('common.no');
    }
    const reason = target && !target.editable ? t('sites.wide_locked') : !target && derived.has(c.key) ? t('sites.wide_computed') : undefined;
    if (!target?.editable) return { text: shown, reason, target: !!target };
    // the draft starts from the stored value, not the displayed text: a date is YYYY-MM-DD, a list is its code, a yes or no is true or false
    const kind = inputOf(target, x);
    const opts = optionsOf(target, r.values);
    const noParent = kind === 'list' && target.parent_ord !== undefined && !opts.length;
    return {
      text: shown, target: true,
      ...(wait ? { node: <span data-testid={`sites-pending-${r.site_code}-${c.key}`}>{shown}<span className="chip ms-1 bg-waitBg text-waitInk">{t('batchedit.pending_chip')}</span></span> } : {}),
      edit: { input: kind, initial: kind === 'boolean' ? (/^(true|yes|1)$/i.test(x) ? 'true' : 'false') : x, options: opts.map((o) => ({ value: o.value, label: label(o) })), hint: noParent ? t('sites.wide_pick_parent') : undefined },
    };
  };
  const wide: Row[] = rows.map((r) => ({ ...r, id: r.site_id, code: r.site_code, rowNo: r.row_no }));
  const idCol = menu.columns.find((x) => x.ord === 2);
  return (
    <WideTable<Row> testid="sites-wide" tableTestid="sites-wide-table" scrollTestid="sites-wide-scroll" label={t('sites.wide_label')} dataMenu={menu.key} depth={3}
      idHeader={idCol ? bareHeader(idCol) : t('sites.code')}
      idCell={(r) => <Link to={`/sites/${r.site_id}`} className="rounded p-0.5 text-link hover:bg-hover" aria-label={t('sites.wide_open', { code: r.site_code })} title={t('sites.wide_open', { code: r.site_code })} data-testid={`site-row-${r.site_code}`}><ExternalLink size={14} /></Link>}
      columns={cols} frozenKeys={frozen.map((c) => String(c.ord))} rows={wide} cell={cell} display={display} busy={busy} height={height} sel={sel}
      onSave={(r, c, value) => onEdit({ row: r, ord: Number(c.key), target: r.cells![c.key]!, value })}
      picked={picked} onPick={onPick} onPickAll={onPickAll} hasMore={hasMore} loadingMore={loadingMore} onMore={onMore} moreTestid="site-master-more"
      loaded={loaded} filtered={filtered} onClear={onClear} emptyTestid="sites-empty" emptyTitle={t('sites.empty')} />
  );
}
