import { ExternalLink, Pencil } from 'lucide-react';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import { useProposeSiteChange } from '@/api/qc';
import { errText } from '@/components/FormDialog';
import { validCoords } from '@/lib/libya';
import type { RegisterRecord } from '@/api/types';
import type { SiteMasterMenuItem } from '@/api/siteMaster';
import type { SiteMasterCellTarget } from '@/components/SiteMasterGrid';
import { bareHeader } from '@/components/TableStandard';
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

/** The open Change Control states (same set as the site page's pending changes). */
const OPEN_CC = new Set(['entry', 'in_review', 'in_approval']);
/** The Change Control `field_item` of a site's identity field, mapped to the header of the wide column that shows it. */
const CC_COLUMN: Record<string, string> = { name: 'Site Name', name_ar: 'Site Name AR', coordinates: 'Coordinates', region: 'Region', cluster: 'Cluster ID' };

/**
 * The open Change Control drafts of the sites of the table (name, Arabic name, coordinates, region, cluster), one fetch for the whole table: the
 * existing change_control register list read without a site filter, grouped by site and field. Read only, no new endpoint. A table without the
 * change_control right gets an empty map (the fetch fails quiet).
 */
function useWidePendingChanges() {
  return useQuery({
    queryKey: ['wide-pending-changes'],
    staleTime: 30_000,
    queryFn: () => api.get<{ items: RegisterRecord[] }>('/registers/change_control/records', { query: { limit: 200 } }).catch(() => ({ items: [] as RegisterRecord[] })),
    select: (p) => {
      const bySite = new Map<string, Map<string, RegisterRecord>>();
      for (const r of p.items) {
        const item = String(r.data?.field_item ?? '');
        // Open versions only: a draft is never `is_current` (that is the approved version in force), and only one open version exists per record.
        if (!r.site_id || !item || !OPEN_CC.has(r.state)) continue;
        const m = bySite.get(r.site_id) ?? new Map<string, RegisterRecord>();
        if (!m.has(item)) m.set(item, r);
        bySite.set(r.site_id, m);
      }
      return bySite;
    },
  });
}

/**
 * The coordinates cell of the wide table: the value with a pencil that opens an inline editor (latitude and longitude together, validated as a pair
 * against the map's bounds, the same rule as `has_coordinates`). The save is never direct: it proposes the identity change through the existing
 * change-proposals endpoint, so the draft waits for L2 like every coordinates change; the reason (3 characters or more) goes with it.
 */
function CoordsCell({ siteId, siteCode, value }: { siteId: string; siteCode: string; value: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const propose = useProposeSiteChange(siteId);
  const [ed, setEd] = useState(false);
  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const open = () => {
    const [a, b] = value.split(',').map((x) => x.trim());
    setLat(a ?? '');
    setLon(b ?? '');
    setReason('');
    setErr(null);
    setEd(true);
  };
  const save = () => {
    const la = Number(lat), lo = Number(lon);
    if (!lat.trim() || !lon.trim() || Number.isNaN(la) || Number.isNaN(lo)) { setErr(t('sitesWide.coords_invalid')); return; }
    if (!validCoords(la, lo)) { setErr(t('sitesWide.coords_outside')); return; }
    if (reason.trim().length < 3) { setErr(t('common.reason_required')); return; }
    propose.mutate({ identity: { latitude: la, longitude: lo }, reason: reason.trim() }, {
      onSuccess: () => { setEd(false); void qc.invalidateQueries({ queryKey: ['wide-pending-changes'] }); },
      onError: (e) => setErr(errText(e, t)),
    });
  };
  if (!ed) {
    return (
      <span className="inline-flex items-center gap-1">
        {value}
        <button type="button" className="btn btn-ghost p-1" data-testid={`sites-coords-edit-${siteCode}`} aria-label={t('sitesWide.coords_edit')} title={t('sitesWide.coords_edit')}
          onClick={(e) => { e.stopPropagation(); open(); }}>
          <Pencil size={12} />
        </button>
      </span>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1" onClick={(e) => e.stopPropagation()}>
      <input className="input w-24" dir="ltr" data-testid={`sites-coords-lat-${siteCode}`} aria-label={t('sitesWide.coords_lat')} placeholder={t('sitesWide.coords_lat')} value={lat} onChange={(e) => setLat(e.target.value)} />
      <input className="input w-24" dir="ltr" data-testid={`sites-coords-lon-${siteCode}`} aria-label={t('sitesWide.coords_lon')} placeholder={t('sitesWide.coords_lon')} value={lon} onChange={(e) => setLon(e.target.value)} />
      <input className="input w-36" data-testid={`sites-coords-reason-${siteCode}`} aria-label={t('common.reason')} placeholder={t('common.reason')} value={reason} onChange={(e) => setReason(e.target.value)} />
      <button type="button" className="btn btn-primary px-2 py-1 text-xs" data-testid={`sites-coords-save-${siteCode}`} disabled={propose.isPending} onClick={save}>{t('common.save')}</button>
      <button type="button" className="btn btn-ghost px-2 py-1 text-xs" data-testid={`sites-coords-cancel-${siteCode}`} onClick={() => setEd(false)}>{t('common.cancel')}</button>
      {err && <span role="alert" className="text-xs text-lateInk" data-testid={`sites-coords-error-${siteCode}`}>{err}</span>}
    </span>
  );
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
  const ccQ = useWidePendingChanges();
  /** The open Change Control draft of one cell: the field_item of the column's identity field, for this site. */
  const ccFor = (r: WideRow, ord: number): RegisterRecord | undefined => {
    const items = ccQ.data?.get(r.site_id);
    const header = menu.columns.find((x) => x.ord === ord)?.header;
    const item = Object.entries(CC_COLUMN).find(([, h]) => h === header)?.[0];
    return items && item ? items.get(`site.${item}`) : undefined;
  };
  const ccChip = (r: WideRow, ord: number, shown: string) => {
    const cc = ccFor(r, ord);
    if (!cc) return undefined;
    const returned = cc.state === 'entry' && !!cc.last_return_note;
    const label = returned ? t('pendingChanges.returned') : cc.state === 'entry' ? t('pendingChanges.draft') : t('pendingChanges.waiting');
    return (
      <span data-testid={`sites-cc-${r.site_code}-${ord}`}>
        {shown}
        <span className="chip ms-1 bg-waitBg text-waitInk" {...(returned ? { title: t('pendingChanges.note', { note: cc.last_return_note }) } : {})}>
          {label}: {String(cc.data.new_value ?? '')}
        </span>
      </span>
    );
  };
  // # (ord 1) and Site ID (ord 2) are the two frozen columns; every other column of the menu follows in Master order
  const cols: WideColumn[] = [...menu.columns].filter((c) => c.ord !== 1 && c.ord !== 2).sort((a, b) => a.ord - b.ord)
    .map((c) => ({ key: String(c.ord), header: bareHeader(c), top: c.group_top, mid: c.group_mid, title: [c.group_top, c.group_mid].filter(Boolean).join(' / ') || undefined, minWidth: c.ord === 4 ? 220 : 150 }));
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
    if (!target?.editable) {
      const chip = ccFor(r, ord) ? ccChip(r, ord, shown) : undefined;
      // The coordinates cell of a site-source column offers the proposal editor; an open Change Control draft on it shows the chip instead.
      const coordsNode = !chip && menu.columns.find((x) => x.ord === ord)?.header === 'Coordinates'
        ? <CoordsCell siteId={r.site_id} siteCode={r.site_code} value={shown} />
        : undefined;
      const node = chip ?? coordsNode;
      return { text: shown, reason, target: !!target, ...(node ? { node } : {}) };
    }
    // the draft starts from the stored value, not the displayed text: a date is YYYY-MM-DD, a list is its code, a yes or no is true or false
    const kind = inputOf(target, x);
    const opts = optionsOf(target, r.values);
    const noParent = kind === 'list' && target.parent_ord !== undefined && !opts.length;
    return {
      text: shown, target: true,
      ...(wait ? { node: <span data-testid={`sites-pending-${r.site_code}-${c.key}`}>{shown}<span className="chip ms-1 bg-waitBg text-waitInk">{t('batchedit.pending_chip')}</span></span> } : ccFor(r, ord) ? { node: ccChip(r, ord, shown) } : {}),
      edit: { input: kind, initial: kind === 'boolean' ? (/^(true|yes|1)$/i.test(x) ? 'true' : 'false') : x, options: opts.map((o) => ({ value: o.value, label: label(o) })), hint: noParent ? t('sites.wide_pick_parent') : undefined },
    };
  };
  const wide: Row[] = rows.map((r) => ({ ...r, id: r.site_id, code: r.site_code, rowNo: r.row_no }));
  const idCol = menu.columns.find((x) => x.ord === 2);
  return (
    <WideTable<Row> testid="sites-wide" tableTestid="sites-wide-table" scrollTestid="sites-wide-scroll" label={t('sites.wide_label')} dataMenu={menu.key} depth={3}
      idHeader={idCol ? bareHeader(idCol) : t('sites.code')}
      idCell={(r) => <Link to={`/sites/${r.site_id}`} className="rounded p-0.5 text-link hover:bg-hover" aria-label={t('sites.wide_open', { code: r.site_code })} title={t('sites.wide_open', { code: r.site_code })} data-testid={`site-row-${r.site_code}`}><ExternalLink size={14} /></Link>}
      columns={cols} rows={wide} cell={cell} display={display} busy={busy} height={height} sel={sel}
      onSave={(r, c, value) => onEdit({ row: r, ord: Number(c.key), target: r.cells![c.key]!, value })}
      picked={picked} onPick={onPick} onPickAll={onPickAll} hasMore={hasMore} loadingMore={loadingMore} onMore={onMore} moreTestid="site-master-more"
      loaded={loaded} filtered={filtered} onClear={onClear} emptyTestid="sites-empty" emptyTitle={t('sites.empty')} />
  );
}
