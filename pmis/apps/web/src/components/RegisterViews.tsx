import { hasRiskMatrix } from '@/components/RegisterRiskMatrix';
import { Lock, PanelRightOpen, CalendarRange, Link2 } from 'lucide-react';
import { Fragment, useMemo, useState, type DragEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import type { RegisterDefinition, RegisterField, RegisterRecord } from '@/api/types';
import { BoardGrid, type BoardColumn } from '@/components/Board';
import { CalendarGrid } from '@/components/CalendarGrid';
import { INLINE_TYPES } from '@/components/GridCellEditor';
import { Holders } from '@/components/HolderChip';
import { fieldLabel, showValue } from '@/components/RegisterFields';
import { STATE_TONE } from '@/components/RegisterDrawer';
import { SiteMap } from '@/components/SiteMap';
import { ChartView, type ChartKind } from '@/components/ChartView';
import { useChartTones } from '@/lib/chartTones';
import { FieldValue } from '@/components/FieldValue';
import { buildTimeline, groupTimelineByPerson, posPct } from '@/lib/timeline';
import { buildRecordDeps, type DepRow } from '@/lib/timelineDeps';
import { useRegisterLinks } from '@/api/p4c';
import { fmtDate } from '@/lib/time';
import { StateChip, StatusChip } from '@/components/TableKit';
import { EmptyState } from '@/components/States';
import { WideTable, type WideCell, type WideColumn, type WideInput, type WideTableRow } from '@/components/WideTable';
import { isHidden, sectionIdOf, typeHides } from '@/lib/registerForms';
import { measureBreakdown } from '@/lib/viewAnalytics';
import { buildPivot, cellKey, PIVOT_NONE, type PivotAxisValue } from '@/lib/pivot';
import { GroupSummary, type SummarySegment } from '@/components/GroupSummary';
import type { FilterTree } from '@/api/views';
import type { Display, CardSize } from '@/lib/tablePrefs';

/**
 * W2 of plan 2026-11-23-next-ui-cleanup: the view options of Site Master on every register and log. The list stays the default; the wide table,
 * the board and the map are the same shared components as Site Master (WideTable, BoardGrid, SiteMap), fed by the register's own list
 * (GET /registers/{key}/records with the same filters, so every layout shows the same records, with the caller's rights and field rules).
 */
export type RegisterLayout = 'list' | 'wide' | 'board' | 'gallery' | 'feed' | 'map' | 'calendar' | 'timeline' | 'chart' | 'pivot' | 'matrix';

/** The board's grouping on the approval state of the records (entry, in review, in approval, approved, voided), which every register has. */
export const BY_STATE = 'state';
const RECORD_STATES = ['entry', 'in_review', 'in_approval', 'approved', 'voided'] as const;
/** At most this many records are loaded for the board and the map (the list pages on); above it the screen says so. */
export const ALL_CAP = 2000;
/** Cards drawn per board cell before "N more". */
const CELL_CARDS = 25;

/**
 * The status fields of a register (owner decision W2: the board's columns use the register's status field): its own single-value fields named
 * `status`, `..._status` or `stage` (Procurement Order Status, Permit Status, Issue Status, HLC Fiber Status, Quality Stage and so on), in the order
 * of the register's fields. The catalogue lists only the fields the caller may see, so a hidden field is never a board column.
 */
export function statusFields(def: RegisterDefinition): RegisterField[] {
  return def.fields.filter((f) => (f.type === 'list' || f.type === 'text') && (f.code === 'status' || f.code === 'stage' || f.code.endsWith('_status')));
}

/** The default grouping of the board: the register's first status field shown in the list, else its first status field, else the approval state. */
export function defaultBoardBy(def: RegisterDefinition): string {
  const s = statusFields(def);
  return (s.find((f) => f.in_list) ?? s[0])?.code ?? BY_STATE;
}

/** The chart's axes (decision V4): the approval state, plus every list or yes/no field the caller may see; the measure is a count or the sum of a number field. */
export const axisFields = (def: RegisterDefinition): RegisterField[] => def.fields.filter((f) => f.type === 'list' || f.type === 'yes_no');
export const numericFields = (def: RegisterDefinition): RegisterField[] => def.fields.filter((f) => f.type === 'number');

/** The date fields a register has: a date-typed field of the definition. */
export const dateFields = (def: RegisterDefinition): RegisterField[] => def.fields.filter((f) => f.type === 'date');

/** The layouts a register offers: list, wide table, board, gallery (V9) and chart on every register; the map only where the records carry a site (and its coordinates);
    the calendar (decision V2) and the timeline (decision V3) where the definition has at least one date field. */
export const layoutsOf = (def: RegisterDefinition): RegisterLayout[] => [
  'list', 'wide', 'board', 'gallery', 'feed',
  ...(def.site_scoped ? (['map'] as const) : []),
  ...(dateFields(def).length ? (['calendar', 'timeline'] as const) : []),
  'chart', 'pivot',
  ...(hasRiskMatrix(def) ? (['matrix'] as const) : []),
];

/** A key that is safe in a test id and an id attribute, unique among the keys already given. */
function keyOf(v: string, used: Set<string>): string {
  const base = v ? v.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+/, '').replace(/([^_])_+$/, '$1') || 'v' : '_none';
  let k = base, n = 2;
  while (used.has(k)) k = `${base}_${n++}`;
  used.add(k);
  return k;
}

/** What one record shows of one field: the field's own display, or nothing when it is empty. */
function valueText(f: RegisterField, v: unknown, lang: string, t: ReturnType<typeof useTranslation>['t']): string {
  if (v === undefined || v === null || v === '') return '';
  return showValue(f, v, lang, t);
}

/** The editor of a field in the wide table, by the types the register grid already edits inline (F16); null = edited in the record only. */
function inputOf(f: RegisterField): WideInput | null {
  if (!INLINE_TYPES.includes(f.type)) return null;
  if (f.type === 'list') return f.options?.length && !f.list?.allow_other ? 'list' : 'text';
  return f.type as WideInput;
}

type WRow = WideTableRow & { rec: RegisterRecord };

/**
 * The wide table of a register: one row per record, every field of the register the caller may see left to right in the register's order,
 * grouped under its form section (header row 1), with # and Site ID frozen. Inline edit only where the register already allows it (the same
 * rule as its grid: an inline field type, not read-only for the caller, the column and the record not locked unless a System Admin, and `edit` in
 * the record's own actions), saved through the register's own save path (`onSave`: PATCH with If-Match the record version).
 */
export function RegisterWide({ pending, def, records, admin, regionName, onOpen, onSave, errorText, display, height, current, picked, onPick, onPickAll, hasMore, loadingMore, onMore, loaded, filtered, onClear }: {
  /** Batch edit: the value waiting in the draft for a record and a field, shown in the cell with a Pending chip. */
  pending?: Record<string, Record<string, { to: unknown }>>;
  def: RegisterDefinition; records: RegisterRecord[]; admin: boolean; regionName: (id: number | null | undefined) => string;
  onOpen: (id: string) => void; onSave: (r: RegisterRecord, code: string, value: unknown) => Promise<unknown>; errorText: (e: unknown) => string;
  display: Display; height: number; current: string | null;
  picked: Set<string>; onPick: (id: string) => void; onPickAll: () => void;
  hasMore: boolean; loadingMore: boolean; onMore: () => void; loaded: boolean; filtered: boolean; onClear: () => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const key = def.register_key;
  const record = t('regviews.group_record'), flow = t('regviews.group_workflow');
  const section = (f: RegisterField) => t(`regSections.${sectionIdOf(f.section)}`, { defaultValue: (lang === 'ar' && f.section_ar) || f.section || t('regSections.details') });
  const fields = def.fields;
  const cols: WideColumn[] = [
    { key: 'region', header: t('sites.region'), top: record, minWidth: 120 },
    ...(def.record_types?.length ? [{ key: 'type', header: t('registers.record_type'), top: record, minWidth: 90 }] : []),
    ...fields.map((f) => ({ key: `f:${f.code}`, header: fieldLabel(f, lang), top: section(f), minWidth: 150 })),
    { key: 'state', header: t('registers.state'), top: flow, minWidth: 130 },
    { key: 'ball', header: t('grid.ball'), top: flow, minWidth: 180 },
  ];
  const byCode = new Map(fields.map((f) => [`f:${f.code}`, f]));
  const cell = (row: WRow, c: WideColumn): WideCell => {
    const r = row.rec;
    if (c.key === 'region') return { text: r.region_id ? regionName(r.region_id as number) : '' };
    if (c.key === 'type') return { text: r.record_type ? r.record_type.toUpperCase() : '' };
    if (c.key === 'state') { const s = t(`regState.${r.state}`); return { text: s, node: <StatusChip tone={STATE_TONE[r.state]} text={s}>{s}</StatusChip>, reason: t('regviews.why_flow') }; }
    if (c.key === 'ball') {
      const at = r.ball_in_court && (r.state === 'in_review' || r.state === 'in_approval') ? r.ball_in_court.holders : [];
      return { text: at.map((h) => h.label).join(', '), node: <Holders holders={at} />, reason: t('regviews.why_flow') };
    }
    const f = byCode.get(c.key);
    if (!f) return { text: '' };
    const wait = pending?.[r.id]?.[f.code];
    const v = wait ? wait.to : r.data[f.code];
    const text = valueText(f, v, lang, t);
    if (isHidden(key, f.code, r.data, def) || typeHides(key, r.record_type ?? '', f)) return { text, reason: t('regviews.why_not_applies') };
    const input = inputOf(f);
    const reason = f.read_only ? t('regviews.why_read_only')
      : !admin && f.locked ? t('regviews.why_column_locked')
      : !admin && r.locked ? t('regviews.why_record_locked')
      : !r.allowed_actions?.includes('edit') ? t('regviews.why_state', { state: t(`regState.${r.state}`) })
      : !input ? t('regviews.why_in_record') : undefined;
    if (reason || !input) return { text, reason, target: true };
    const initial = v === undefined || v === null ? '' : String(v);
    return { text, ...(wait ? { node: <span data-testid={`wide-pending-${r.id}-${f.code}`}>{text}<span className="chip ms-1 bg-waitBg text-waitInk">{t('batchedit.pending_chip')}</span></span> } : {}), target: true, edit: { input, initial, options: (f.options ?? []).map((o) => ({ value: o.value, label: (lang === 'ar' && o.label_ar) || o.label_en })) } };
  };
  const rows: WRow[] = records.map((r, i) => ({ id: r.id, key: r.id, code: r.site_code ?? '-', rowNo: i + 1, rec: r }));
  return (
    <WideTable<WRow> testid="register-wide" tableTestid="register-wide-table" scrollTestid="register-wide-scroll" label={t('regviews.wide_label', { name: (lang === 'ar' && def.name_ar) || def.name_en })}
      dataMenu={key} depth={2} idHeader={def.site_scoped ? t('sites.code') : t('regviews.record')} columns={cols} rows={rows} cell={cell} display={display} height={height}
      sel={current ?? undefined} errorText={errorText}
      idCell={(row) => (
        <>
          {row.rec.locked && <Lock size={12} className="text-mute" aria-label={t('registers.locked_badge')} data-testid={`reg-wide-locked-${row.id}`} />}
          <button type="button" className="rounded p-0.5 text-link hover:bg-hover" aria-label={t('regviews.open', { code: row.code })} title={t('regviews.open', { code: row.code })} data-testid={`reg-wide-open-${row.id}`} onClick={() => onOpen(row.id)}><PanelRightOpen size={14} /></button>
        </>
      )}
      onSave={(row, c, value) => {
        const f = byCode.get(c.key)!;
        // an empty editor clears the field (null), as the record form does; the server checks every rule again
        return onSave(row.rec, f.code, value === '' ? null : value);
      }}
      picked={picked} onPick={onPick} onPickAll={onPickAll} hasMore={hasMore} loadingMore={loadingMore} onMore={onMore} moreTestid="register-wide-more"
      loaded={loaded} filtered={filtered} onClear={onClear} emptyTestid="register-empty" emptyTitle={t('registers.empty')}
      totals={{ numeric: (k) => byCode.get(k)?.type === 'number', value: (k, row) => { const f = byCode.get(k); const v = f ? row.rec.data[f.code] : undefined; return typeof v === 'number' && Number.isFinite(v) ? v : null; }, storeKey: `reg.${def.register_key}` }} />
  );
}

export type RegisterLane = 'none' | 'region' | 'type';

/**
 * The board of a register (owner decision W2: its columns are the register's status field): one column per value of the chosen status field in
 * the order of its list (values outside the list and "Not set" after them), or one per approval state. Swimlanes by region or by record type.
 * Read only, as the Site Master board: a card opens the record, and a record moves only through its own form and actions.
 */
export function RegisterBoard({ def, records, by, lane, regionName, onOpen, partial, admin, onMove, onRefused, onPreview, size = 'md' }: {
  def: RegisterDefinition; records: RegisterRecord[]; by: string; lane: RegisterLane;
  regionName: (id: number | null | undefined) => string; onOpen: (id: string) => void;
  /** the board holds only the first records of a larger filtered set */
  partial: { shown: number; total: number } | null;
  /** a System Admin may edit a locked field or row (the database exempts admins too) */
  admin?: boolean;
  /** drag a card to another column: the page saves the status field through the normal edit path (If-Match). Without it the board stays read only. */
  onMove?: (r: RegisterRecord, code: string, value: string | null) => void;
  onRefused?: (reason: string) => void;
  /** Space on a focused card */
  onPreview?: (id: string) => void;
  /** V6 (0.15.574): the card size (Display option of the screen) */
  size?: CardSize;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [dragId, setDragId] = useState<string | null>(null);
  const choices = statusFields(def);
  const field = by === BY_STATE ? undefined : choices.find((f) => f.code === by);
  const groupBy = field ? field.code : BY_STATE;
  const raw = (r: RegisterRecord): string => (field ? (r.data[field.code] === undefined || r.data[field.code] === null ? '' : String(r.data[field.code])) : r.state);
  // the columns: the values of the list in its order, then values found outside the list, then "Not set"
  const used = new Set<string>();
  const values: { v: string; name: string }[] = field
    ? [
      ...(field.options ?? []).map((o) => ({ v: o.value, name: (lang === 'ar' && o.label_ar) || o.label_en })),
      ...[...new Set(records.map(raw).filter((v) => v && !(field.options ?? []).some((o) => o.value === v)))].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).map((v) => ({ v, name: v })),
      ...(records.some((r) => !raw(r)) ? [{ v: '', name: t('regviews.not_set') }] : []),
    ]
    : RECORD_STATES.map((s) => ({ v: s, name: t(`regState.${s}`) }));
  const keys = new Map(values.map((x) => [x.v, keyOf(x.v, used)]));
  const laneOf = (r: RegisterRecord): string => (lane === 'region' ? String(r.region_id ?? '') : lane === 'type' ? r.record_type ?? '' : 'all');
  const laneKeys = new Set<string>();
  const laneIds = lane === 'none' ? ['all'] : [...new Set(records.map(laneOf))].sort((a, b) => (lane === 'region' ? regionName(Number(a)).localeCompare(regionName(Number(b))) : a.localeCompare(b)));
  const laneKey = new Map(laneIds.map((l) => [l, keyOf(l || 'none', laneKeys)]));
  const laneName = (l: string) => (lane === 'region' ? (l ? regionName(Number(l)) : t('regviews.no_region')) : lane === 'type' ? (l ? t(`regTypes.${def.register_key}.${l}`, { defaultValue: l.toUpperCase() }) : t('regviews.not_set')) : t('regviews.all_records'));
  const cells = new Map<string, RegisterRecord[]>();
  for (const r of records) { const k = `${keys.get(raw(r)) ?? ''}|${laneKey.get(laneOf(r))}`; const a = cells.get(k); if (a) a.push(r); else cells.set(k, [r]); }
  const columns: BoardColumn[] = values.map((x) => ({ key: keys.get(x.v)!, name: x.name, count: records.filter((r) => raw(r) === x.v).length }));
  const valueOfKey = (k: string): string | undefined => values.find((x) => keys.get(x.v) === k)?.v;
  /** why a card may not go to this column (null = it may); the server still has the last word */
  const refusal = (r: RegisterRecord, k: string): string | null => {
    if (!field) return t('regviews.drag_state');
    const to = valueOfKey(k);
    if (to === undefined) return t('regviews.drag_state');
    if (raw(r) === to) return t('regviews.drag_same');
    if (r.locked && !admin) return t('regviews.drag_locked');
    if (field.read_only || (field.locked && !admin)) return t('regviews.drag_field_locked');
    if (!r.allowed_actions?.includes('edit')) return t('regviews.drag_no_edit');
    if (to === '' && field.required) return t('regviews.drag_required');
    return null;
  };
  const dragging = dragId ? records.find((x) => x.id === dragId) : undefined;
  const title = (r: RegisterRecord) => {
    const f = def.fields.find((y) => y.in_list && y.code !== groupBy && r.data[y.code] !== undefined && r.data[y.code] !== null && r.data[y.code] !== '');
    return f ? valueText(f, r.data[f.code], lang, t) : '';
  };
  return (
    <section className="space-y-2" data-testid="register-board" data-by={groupBy} aria-label={t('regviews.board_label', { name: (lang === 'ar' && def.name_ar) || def.name_en })}>
      <div className="flex flex-wrap items-center gap-2">
        {partial && <span className="chip bg-waitBg text-waitInk" role="note" data-testid="register-board-partial">{t('regviews.partial', { shown: partial.shown, total: partial.total })}</span>}
        <span className="ms-auto text-xs text-mute" data-testid="register-board-note">{onMove && field ? t('regviews.board_drag_note') : t('regviews.board_read_only')}</span>
      </div>
      <BoardGrid<RegisterRecord> size={size} testid="register-board-scroll" emptyTestid="register-board-empty" empty={t('registers.empty')} total={records.length} showLanes={lane !== 'none'}
        columns={columns} lanes={laneIds.map((l) => ({ key: laneKey.get(l)!, name: laneName(l), count: records.filter((r) => laneOf(r) === l).length }))}
        label={(c, l) => `${c.name} · ${l.name}`}
        {...(onMove ? {
          dropHint: (col: string) => { if (!dragging) return null; const why = refusal(dragging, col); return why ? { ok: false, reason: why } : { ok: true }; },
          onDropTo: (col: string, _ln: string, e: DragEvent) => {
            const r = records.find((x) => x.id === (e.dataTransfer.getData('text/plain') || dragId));
            setDragId(null);
            if (!r) return;
            const why = refusal(r, col);
            if (why) { if (raw(r) !== valueOfKey(col)) onRefused?.(why); return; }
            const to = valueOfKey(col);
            if (field && to !== undefined) onMove(r, field.code, to === '' ? null : to);
          },
        } : {})}
        cell={(col, ln) => {
          const all = cells.get(`${col}|${ln}`) ?? [];
          const k = `${col}|${ln}`;
          const shown = open.has(k) ? all : all.slice(0, CELL_CARDS);
          return { cards: shown, more: all.length > shown.length ? <button type="button" className="mt-1 block text-xs text-accentText underline" data-testid={`board-more-${col}-${ln}`} onClick={() => setOpen((p) => new Set(p).add(k))}>{t('board.more', { count: all.length - shown.length })}</button> : undefined };
        }}
        cardKey={(r) => r.id}
        card={(r) => {
          const tt = title(r);
          return (
            <button type="button" onClick={() => onOpen(r.id)} data-testid={`board-record-${r.id}`} data-state={r.state}
              {...(onMove && field ? { draggable: true, onDragStart: (e: DragEvent) => { e.dataTransfer.setData('text/plain', r.id); e.dataTransfer.effectAllowed = 'move'; setDragId(r.id); }, onDragEnd: () => setDragId(null) } : {})}
              {...(onPreview ? { onKeyDown: (e: KeyboardEvent) => { if (e.key === ' ') { e.preventDefault(); onPreview(r.id); } }, onKeyUp: (e: KeyboardEvent) => { if (e.key === ' ') e.preventDefault(); } } : {})}
              className={`block w-full rounded-md border border-line bg-card ${size === 'sm' ? 'p-1 text-xs' : size === 'lg' ? 'p-3 text-base' : 'p-2 text-sm'} text-start hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent`}
              aria-label={t('regviews.card', { code: r.site_code ?? '', title: tt })}>
              <div className="flex items-baseline gap-2">{r.site_code && <b className="mono" dir="ltr">{r.site_code}</b>}<span className="truncate">{tt}</span></div>
              <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-mute">
                {r.region_id ? <span>{regionName(r.region_id as number)}</span> : null}
                {r.record_type && <span className="chip border border-line">{r.record_type.toUpperCase()}</span>}
                {r.locked && <span className="chip bg-hover" data-testid={`board-record-locked-${r.id}`}>{t('registers.locked_badge')}</span>}
              </div>
              {groupBy !== BY_STATE && <div className="mt-1 text-xs"><StateChip tone={STATE_TONE[r.state]}>{t(`regState.${r.state}`)}</StateChip></div>}
            </button>
          );
        }} />
    </section>
  );
}

/**
 * The map of a register (W2 item 3, only on a register whose records carry a site): the Site Master map, narrowed to the sites of the records of
 * the current filters. The map reads the sites the caller may see (GET /dashboard/site-map), so a record's site outside them is never drawn.
 */
export function RegisterMap({ records, regionId, partial }: { records: RegisterRecord[]; regionId: string; partial: { shown: number; total: number } | null }) {
  const { t } = useTranslation();
  const codes = [...new Set(records.map((r) => r.site_code).filter((c): c is string => !!c))].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
  const noSite = records.filter((r) => !r.site_code).length;
  return (
    <div className="space-y-2" data-testid="register-map-wrap" data-sites={codes.length}>
      <div className="flex flex-wrap items-center gap-2 text-sm text-mute">
        <span data-testid="register-map-note">{t('regviews.map_note', { records: records.length, sites: codes.length })}</span>
        {noSite > 0 && <span className="chip bg-card2" data-testid="register-map-no-site">{t('regviews.map_no_site', { count: noSite })}</span>}
        {partial && <span className="chip bg-waitBg text-waitInk" role="note" data-testid="register-map-partial">{t('regviews.partial', { shown: partial.shown, total: partial.total })}</span>}
      </div>
      <SiteMap testid="register-map" height={560} outer={{ region_id: regionId || undefined, site_codes: codes }} />
    </div>
  );
}

/**
 * The chart of a register (decision V4): the rows the view already shows, sliced by an axis (the approval state or a list or yes/no field) and
 * measured by a count or the sum of a number field, as bars or a ring. It reads the records the screen has already loaded (the same for the
 * list, the wide table, the board and the map), so it adds no request and shows nothing the caller cannot already see; when the view has more
 * rows than are loaded the note says how many it counted.
 */
export function RegisterChart({ def, records, axis, measure, kind, partial }: {
  def: RegisterDefinition; records: RegisterRecord[]; axis: string; measure: string; kind: ChartKind; partial?: { shown: number; total: number } | null;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const af = axis === BY_STATE ? undefined : axisFields(def).find((f) => f.code === axis);
  const mf = numericFields(def).find((f) => f.code === measure);
  const slices = measureBreakdown(
    records,
    (r) => (af ? (r.data[af.code] === undefined || r.data[af.code] === null || r.data[af.code] === '' ? '' : showValue(af, r.data[af.code], lang, t)) : t(`regState.${r.state}`)),
    (r) => (mf ? r.data[mf.code] : 1),
    t('analytics.none'), t('analytics.other'),
  );
  const axisLabel = af ? fieldLabel(af, lang) : t('analytics.by_state');
  const measureLabel = mf ? t('chartv.sum_of', { field: fieldLabel(mf, lang) }) : t('chartv.count');
  return (
    <section className="card p-3" data-testid="register-chart-card" aria-label={t('chartv.title')}>
      <ChartView testid="register-chart" slices={slices} kind={kind} label={t('chartv.label', { axis: axisLabel, measure: measureLabel })}
        head={partial ? <span className="chip bg-waitBg text-waitInk" role="note" data-testid="register-chart-partial">{t('regviews.partial', { shown: partial.shown, total: partial.total })}</span> : undefined} />
    </section>
  );
}

/** Decision V2: the register's records on a month calendar, read only, on the date field chosen in the Layout panel. */
export function RegisterCalendar({ def, records, field, onOpen, partial, onMove, admin }: {
  def: RegisterDefinition; records: RegisterRecord[]; field: RegisterField | undefined; onOpen: (id: string) => void; partial?: { shown: number; total: number } | null;
  /** drag a record to another day: the page saves the date field through the normal edit path */
  onMove?: (r: RegisterRecord, date: string) => void; admin?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  if (!field) return <div className="card p-3 text-sm text-mute" data-testid="register-calendar-empty">{t('calview.no_columns')}</div>;
  const items = records.map((r) => {
    const titleField = def.fields.find((y) => y.in_list && y.code !== field.code && r.data[y.code] !== undefined && r.data[y.code] !== null && r.data[y.code] !== '');
    const label = [r.site_code, titleField ? valueText(titleField, r.data[titleField.code], lang, t) : ''].filter(Boolean).join(' ') || r.id;
    return { id: r.id, label, date: String(r.data[field.code] ?? '').slice(0, 10), late: false,
      movable: !!r.allowed_actions?.includes('edit') && !field.read_only && (!!admin || (!field.locked && !r.locked)) };
  });
  return (
    <section className="card p-3" data-testid="register-calendar-card" aria-label={t('calview.title')}>
      <CalendarGrid testid="register-calendar" items={items} onOpen={onOpen}
        onMove={onMove ? (id, date) => { const r = records.find((x) => x.id === id); if (r) onMove(r, date); } : undefined}
        head={partial ? <span className="chip bg-waitBg text-waitInk" role="note" data-testid="register-calendar-partial">{t('regviews.partial', { shown: partial.shown, total: partial.total })}</span> : undefined} />
    </section>
  );
}

/** Fields a gallery card lists under the title: the register's in_list fields after the title field, at most three, with a value. */
function galleryFields(def: RegisterDefinition, r: RegisterRecord, titleCode: string | undefined): RegisterField[] {
  const out: RegisterField[] = [];
  for (const f of def.fields) {
    if (!f.in_list || f.code === titleCode) continue;
    const v = r.data[f.code];
    if (v === undefined || v === null || v === '') continue;
    out.push(f);
    if (out.length >= 3) break;
  }
  return out;
}

/**
 * Decision V9 (2026-11-28, 0.15.576): the gallery, a flat grid of record cards on every register — no grouping, the records of the current
 * filters in the list's order (up to ALL_CAP, like the board and the map). A card shows the site code, the title (the first listed field with a
 * value), up to three more listed fields as label: value (their cells honour the V8 value-colours switch), the state, the region and the record
 * type. Read only: a card opens its record (drawer or page, per V5). The V6 card-size option extends here when both land (separate PRs).
 */
export function RegisterGallery({ def, records, regionName, onOpen, partial }: {
  def: RegisterDefinition; records: RegisterRecord[]; regionName: (id: number | null | undefined) => string;
  onOpen: (id: string) => void; partial?: { shown: number; total: number } | null;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const titleOf = (r: RegisterRecord) => {
    const f = def.fields.find((y) => y.in_list && r.data[y.code] !== undefined && r.data[y.code] !== null && r.data[y.code] !== '');
    return { code: f?.code, text: f ? valueText(f, r.data[f.code], lang, t) : '' };
  };
  return (
    <section className="space-y-2" data-testid="register-gallery" aria-label={t('view.gallery')}>
      <div className="flex flex-wrap items-center gap-2">
        {partial && <span className="chip bg-waitBg text-waitInk" role="note" data-testid="register-gallery-partial">{t('regviews.partial', { shown: partial.shown, total: partial.total })}</span>}
        <span className="ms-auto text-xs text-mute">{t('regviews.board_read_only')}</span>
      </div>
      {!records.length ? <EmptyState testid="register-gallery-empty" title={t('registers.empty')} /> : (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-testid="register-gallery-grid">
          {records.map((r) => {
            const tt = titleOf(r);
            return (
              <li key={r.id}>
                <button type="button" onClick={() => onOpen(r.id)} data-testid={`register-gallery-card-${r.id}`} data-state={r.state}
                  className="block h-full w-full rounded-md border border-line bg-card p-2 text-start text-sm hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                  aria-label={t('regviews.card', { code: r.site_code ?? '', title: tt.text })}>
                  <div className="flex items-baseline gap-2">{r.site_code && <b className="mono" dir="ltr">{r.site_code}</b>}<span className="truncate font-medium" data-testid={`register-gallery-title-${r.id}`}>{tt.text}</span></div>
                  <dl className="mt-1 space-y-0.5 text-xs text-mute">
                    {galleryFields(def, r, tt.code).map((f) => (
                      <div key={f.code} className="flex items-baseline gap-1" data-testid={`register-gallery-field-${r.id}-${f.code}`}>
                        <dt className="shrink-0">{fieldLabel(f, lang)}:</dt>
                        <dd className="truncate"><FieldValue f={f} v={r.data[f.code]} testid={`register-gallery-value-${r.id}-${f.code}`} /></dd>
                      </div>
                    ))}
                  </dl>
                  <div className="mt-1 flex flex-wrap items-center gap-1 text-xs text-mute">
                    <StateChip tone={STATE_TONE[r.state]} testid={`register-gallery-value-${r.id}-state`}>{t(`regState.${r.state}`)}</StateChip>
                    {r.region_id ? <span data-testid={`register-gallery-value-${r.id}-site`}>{regionName(r.region_id as number)}</span> : null}
                    {r.record_type && <span className="chip border border-line">{r.record_type.toUpperCase()}</span>}
                    {r.locked && <span className="chip bg-hover" data-testid={`register-gallery-locked-${r.id}`}>{t('registers.locked_badge')}</span>}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

const TL_MAX = 8;
const TL_ROW_PX = 29;
const TL_DEFAULT = 4;

/**
 * Decision V3 (0.15.575): the cross-site timeline generalized to every register with a date field — one row per record of the current filters
 * (the same records the list shows, up to ALL_CAP), one marker per chosen date field, a bar from the first to the last chosen date and a line for
 * today. Read only: a date changes through its record. The fields are chosen in the URL (`tl`, the date-field codes) as checkboxes, up to eight;
 * the picker stays inside the component (content like the filters, per V1), and `tl` rides the saved views like the other layout keys.
 * R2-7: where the register has a person field, "Group by" (`tlp`, the field code) puts the rows under each person with the number of records open today
 * and the peak overlap, so the load of a person reads at a glance. It uses the records the list already shows (the caller's rights and filters apply).
 */
export function RegisterTimeline({ def, records, onOpen, partial }: {
  def: RegisterDefinition; records: RegisterRecord[]; onOpen: (id: string) => void; partial?: { shown: number; total: number } | null;
}) {
  const { t, i18n } = useTranslation();
  const tones = useChartTones();
  const [sp, setSp] = useSearchParams();
  // Item 28 of decision 13 (DAY1-49): dependency lines between the records, off until the button is pressed
  const showDeps = sp.get('deps') === '1';
  const toggleDeps = () => setSp((p) => { const n = new URLSearchParams(p); if (showDeps) n.delete('deps'); else n.set('deps', '1'); return n; }, { replace: true });
  const { data: declaredLinks } = useRegisterLinks(def.register_key);
  const dates = dateFields(def);
  const chosen = useMemo(() => {
    const want = (sp.get('tl') ?? '').split(',').filter((c) => dates.some((f) => f.code === c));
    return (want.length ? want : dates.slice(0, TL_DEFAULT).map((f) => f.code)).slice(0, TL_MAX);
  }, [sp, dates]);
  const today = new Date().toISOString().slice(0, 10);
  const model = useMemo(() => buildTimeline(
    records.map((r) => ({ id: r.id, code: r.site_code ?? r.id.slice(0, 8), values: r.data as Record<string, string | null> })),
    chosen, today), [records, chosen, today]);
  const people = def.fields.filter((f) => f.type === 'user');
  const personCode = people.some((f) => f.code === sp.get('tlp')) ? (sp.get('tlp') as string) : '';
  const groups = useMemo(() => {
    if (!model || !personCode) return null;
    const byId = new Map(records.map((r) => [r.id, r]));
    return groupTimelineByPerson(model.rows, (id) => {
      const r = byId.get(id);
      const v = r?.data[personCode];
      const obj = v && typeof v === 'object' ? (v as { id?: unknown; display_name?: unknown }) : null;
      const uid = typeof v === 'string' ? v : obj?.id ? String(obj.id) : '';
      if (!uid) return null;
      return { key: uid, name: obj?.display_name ? String(obj.display_name) : (r?.refs?.users?.[uid]?.display_name ?? uid) };
    }, today);
  }, [model, personCode, records, today]);
  const displayedGroups = groups ?? (model ? [{ key: '__all', name: null as string | null, rows: model.rows, active: 0, peak: 0 }] : []);
  const depLayout = useMemo(() => {
    const visual: number[] = []; let offset = 0;
    for (const g of displayedGroups) { if (groups) offset += 1; for (const _r of g.rows) { visual.push(offset); offset += 1; } }
    return { visual, total: offset };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, model]);
  const depSegments = useMemo(() => {
    if (!showDeps || !model || !declaredLinks) return [];
    const byId = new Map(records.map((r) => [r.id, r]));
    const rows = displayedGroups.flatMap((g) => g.rows).map((m) => byId.get(m.id)).filter((r): r is RegisterRecord => !!r);
    return buildRecordDeps(rows as unknown as DepRow[], declaredLinks);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showDeps, model, records, declaredLinks, groups]);
  const setPerson = (code: string) => setSp((p) => { const n = new URLSearchParams(p); if (code) n.set('tlp', code); else n.delete('tlp'); return n; }, { replace: true });
  const name = (code: string) => { const f = dates.find((x) => x.code === code); return f ? fieldLabel(f, i18n.language) : code; };
  const toggle = (code: string) => setSp((p) => {
    const n = new URLSearchParams(p);
    const next = chosen.includes(code) ? chosen.filter((x) => x !== code) : [...chosen, code].slice(0, TL_MAX);
    if (next.length) n.set('tl', next.join(',')); else n.delete('tl');
    return n;
  }, { replace: true });

  return (
    <div className="card p-3" data-testid="register-timeline">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1 text-sm font-semibold"><CalendarRange size={16} aria-hidden />{t('timeline.title')}</span>
        <span className="text-xs text-mute">{t('timeline.hint_records', { max: TL_MAX })}</span>
        {partial && <span className="chip bg-waitBg text-waitInk" role="note" data-testid="register-timeline-partial">{t('regviews.partial', { shown: partial.shown, total: partial.total })}</span>}
        <button type="button" className="btn btn-sm" aria-pressed={showDeps} onClick={toggleDeps} title={t('timeline.deps_hint')} data-testid="register-timeline-deps">
          <Link2 size={12} aria-hidden className={showDeps ? 'fill-current text-accentText' : ''} />{t('timeline.deps')}
        </button>
        {showDeps && model && !depSegments.length && <span className="text-xs text-mute" data-testid="register-timeline-deps-empty">{t('timeline.deps_empty')}</span>}
      </div>
      <fieldset className="mb-3 flex max-h-28 flex-wrap gap-x-4 gap-y-1 overflow-auto border-0 p-0" data-testid="register-timeline-cols">
        <legend className="sr-only">{t('timeline.columns')}</legend>
        {dates.map((f) => {
          const on = chosen.includes(f.code);
          const i = chosen.indexOf(f.code);
          return (
            <label key={f.code} className="inline-flex items-center gap-1.5 text-xs">
              <input type="checkbox" checked={on} disabled={!on && chosen.length >= TL_MAX} onChange={() => toggle(f.code)} data-testid={`timeline-col-${f.code}`} className="accent-[var(--accent)]" />
              {on && <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: tones[i % tones.length] }} />}
              {fieldLabel(f, i18n.language)}
            </label>
          );
        })}
        {!dates.length && <span className="text-sm text-mute">{t('timeline.no_columns')}</span>}
      </fieldset>
      {people.length > 0 && (
        <label className="mb-3 flex items-center gap-2 text-xs">
          {t('timeline.group_by')}
          <select className="input w-auto py-1" value={personCode} onChange={(e) => setPerson(e.target.value)} data-testid="register-timeline-person">
            <option value="">{t('timeline.group_none')}</option>
            {people.map((f) => <option key={f.code} value={f.code}>{fieldLabel(f, i18n.language)}</option>)}
          </select>
        </label>
      )}
      {!model ? <EmptyState testid="register-timeline-empty" title={t('timeline.empty')} hint={t('timeline.empty_hint')} /> : (
        <div dir="ltr" className="overflow-x-auto">
          <div className="min-w-[640px]">
            <div className="relative ms-[12.5rem] me-2 h-6 border-b border-line text-xs text-mute" aria-hidden>
              {model.months.map((m) => <span key={m.day} className="absolute -translate-x-1/2" style={{ left: `${posPct(model, m.day)}%` }}>{m.label}</span>)}
            </div>
            <div className="relative">
            <span aria-hidden data-testid="register-timeline-today" title={t('timeline.today')} className="pointer-events-none absolute inset-y-0 z-10 w-px bg-late"
              style={{ left: `calc(12.5rem + (100% - 13rem) * ${posPct(model, Math.floor(Date.parse(`${today}T00:00:00Z`) / 86_400_000)) / 100})` }} />
            {showDeps && depSegments.length > 0 && (
              <svg aria-hidden={false} role="img" data-testid="register-timeline-deps-svg" className="pointer-events-none absolute inset-y-0" width="100%" height="100%"
                style={{ left: '12.5rem', width: 'calc(100% - 13rem)' }}
                viewBox={`0 0 100 ${depLayout.total * TL_ROW_PX}`} preserveAspectRatio="none">
                {depSegments.map((s) => {
                  const x1 = posPct(model, s.fromDay), x2 = posPct(model, s.toDay);
                  const y1 = (depLayout.visual[s.fromRow] ?? s.fromRow) * TL_ROW_PX + TL_ROW_PX / 2;
                  const y2 = (depLayout.visual[s.toRow] ?? s.toRow) * TL_ROW_PX + TL_ROW_PX / 2;
                  const bend = Math.min(Math.max(Math.abs(x2 - x1) / 2, 3), 10);
                  const flat = displayedGroups.flatMap((g) => g.rows);
                  const from = flat[s.fromRow]?.code ?? s.fromId, to = flat[s.toRow]?.code ?? s.toId;
                  return (
                    <path key={`${s.fromId}-${s.toId}`} data-testid={`register-timeline-dep-${s.fromId}-${s.toId}`} data-field={s.field} data-backwards={s.backwards ? 'true' : 'false'}
                      d={`M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`} fill="none" vectorEffect="non-scaling-stroke"
                      style={{ stroke: s.backwards ? 'var(--late)' : 'var(--accent)', strokeWidth: 1.5, strokeDasharray: s.backwards ? '4 3' : undefined, pointerEvents: 'stroke', opacity: 0.9 }}>
                      <title>{s.backwards ? t('timeline.dep_backwards', { from, to }) : t('timeline.dep_title', { from, to })}</title>
                    </path>
                  );
                })}
              </svg>
            )}
            <ul data-testid="register-timeline-rows">
              {displayedGroups.map((g) => (
                <Fragment key={g.key}>
                  {groups && (
                    <li className={`flex flex-wrap items-center gap-2 border-b border-line px-1 py-1 text-sm${showDeps ? ' h-[29px]' : ''}`} data-testid={`register-timeline-person-${g.key || 'none'}`}>
                      <b>{g.name ?? t('timeline.no_person')}</b>
                      <span className="chip">{t('timeline.person_records', { count: g.rows.length })}</span>
                      <span className="chip" data-testid={`register-timeline-person-active-${g.key || 'none'}`}>{t('timeline.person_active', { count: g.active })}</span>
                      <span className="chip">{t('timeline.person_peak', { count: g.peak })}</span>
                    </li>
                  )}
                  {g.rows.map((r) => (
                    <li key={r.id} className={`flex items-center border-b border-line/60 py-1${showDeps ? ' h-[29px]' : ''}`} data-testid={`register-timeline-row-${r.id}`}>
                      <button type="button" onClick={() => onOpen(r.id)} className="w-48 shrink-0 truncate pe-2 text-start text-sm text-ink hover:underline" data-testid={`register-timeline-open-${r.id}`}><b className="mono">{r.code}</b></button>
                      <div className="relative mx-2 h-5 flex-1">
                        <span className="absolute top-1/2 h-1 -translate-y-1/2 rounded bg-line" style={{ left: `${posPct(model, r.from)}%`, width: `${Math.max(posPct(model, r.to) - posPct(model, r.from), 0.4)}%` }} />
                        {r.points.map((p) => (
                          <span key={p.key} role="img" aria-label={`${name(p.key)}: ${fmtDate(p.iso, i18n.language)}`} title={`${name(p.key)}: ${fmtDate(p.iso, i18n.language)}`}
                            className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card" style={{ left: `${posPct(model, p.day)}%`, background: tones[chosen.indexOf(p.key) % tones.length] }} />
                        ))}
                      </div>
                    </li>
                  ))}
                </Fragment>
              ))}
            </ul>
            </div>
          </div>
        </div>
      )}
      <p className="mt-2 text-xs text-mute" data-testid="register-timeline-note">{t('timeline.note_records', { shown: model?.rows.length ?? 0, total: records.length })}</p>
    </div>
  );
}

/** The moment a feed entry carries: the last update, else the creation. */
function feedTime(r: RegisterRecord): string {
  return r.updated_at ?? r.created_at ?? '';
}

/** "3 hours ago" in the caller's language; empty when the record carries no time. */
function relTime(iso: string, lang: string): string {
  if (!iso) return '';
  const sec = Math.round((Date.parse(iso) - Date.now()) / 1000);
  if (Number.isNaN(sec)) return '';
  const abs = Math.abs(sec);
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
  if (abs < 60) return rtf.format(sec, 'second');
  if (abs < 3600) return rtf.format(Math.round(sec / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(sec / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(sec / 86400), 'day');
  if (abs < 86400 * 365) return rtf.format(Math.round(sec / (86400 * 30)), 'month');
  return rtf.format(Math.round(sec / (86400 * 365)), 'year');
}

/**
 * Decision V10 (2026-11-28, 0.15.577): the feed, the records of the current filters latest-first (by the last update, else the creation),
 * one line each, on every register, up to ALL_CAP like the board and the map. A line shows the title (the first listed field with a value),
 * the site code, the state, the region, the record type and the time in the caller's language. Read only: a line opens its record (drawer or
 * page, per V5).
 */
export function RegisterFeed({ def, records, regionName, onOpen, partial }: {
  def: RegisterDefinition; records: RegisterRecord[]; regionName: (id: number | null | undefined) => string;
  onOpen: (id: string) => void; partial?: { shown: number; total: number } | null;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const sorted = [...records].sort((a, b) => feedTime(b).localeCompare(feedTime(a)));
  const titleOf = (r: RegisterRecord) => {
    const f = def.fields.find((y) => y.in_list && r.data[y.code] !== undefined && r.data[y.code] !== null && r.data[y.code] !== '');
    return f ? valueText(f, r.data[f.code], lang, t) : '';
  };
  return (
    <section className="space-y-2" data-testid="register-feed" aria-label={t('view.feed')}>
      <div className="flex flex-wrap items-center gap-2">
        {partial && <span className="chip bg-waitBg text-waitInk" role="note" data-testid="register-feed-partial">{t('regviews.partial', { shown: partial.shown, total: partial.total })}</span>}
        <span className="ms-auto text-xs text-mute">{t('regviews.board_read_only')}</span>
      </div>
      {!sorted.length ? <EmptyState testid="register-feed-empty" title={t('registers.empty')} /> : (
        <ol className="divide-y divide-line rounded-md border border-line bg-card" data-testid="register-feed-list">
          {sorted.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => onOpen(r.id)} data-testid={`register-feed-item-${r.id}`} data-state={r.state}
                className="flex w-full flex-wrap items-baseline gap-x-2 gap-y-0.5 px-3 py-2 text-start text-sm hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
                aria-label={t('regviews.card', { code: r.site_code ?? '', title: titleOf(r) })}>
                {r.site_code && <b className="mono" dir="ltr">{r.site_code}</b>}
                <span className="font-medium" data-testid={`register-feed-title-${r.id}`}>{titleOf(r)}</span>
                <StateChip tone={STATE_TONE[r.state]} testid={`register-feed-value-${r.id}-state`}>{t(`regState.${r.state}`)}</StateChip>
                {r.region_id ? <span className="text-xs text-mute" data-testid={`register-feed-value-${r.id}-site`}>{regionName(r.region_id as number)}</span> : null}
                {r.record_type && <span className="chip border border-line">{r.record_type.toUpperCase()}</span>}
                {r.locked && <span className="chip bg-hover" data-testid={`register-feed-locked-${r.id}`}>{t('registers.locked_badge')}</span>}
                <span className="ms-auto text-xs text-mute" data-testid={`register-feed-time-${r.id}`}>{relTime(feedTime(r), lang)}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** The axes a pivot table can use: the approval state, the region (where records carry a site) and every list or yes/no field. */
export const BY_REGION = 'region';
export const pivotAxes = (def: RegisterDefinition): string[] => [BY_STATE, ...(def.site_scoped ? [BY_REGION] : []), ...axisFields(def).map((f) => f.code)];
const SEG_TONES = ['bg-accent', 'bg-doneInk', 'bg-waitInk', 'bg-lateInk', 'bg-openInk', 'bg-lockInk'];

/**
 * Pivot table of a register (decision 2026-11-28): the rows the view already shows, summarised by a row field and a column field (the approval
 * state, the region or any list or yes/no field), counted or summed by a number field. Like the chart it reads the records the screen has loaded,
 * so it adds no request and shows nothing the caller cannot already see; a note says how many it counted when the view has more. A cell is a button
 * that filters the list to its rows (the filter builder's own tree, so it can be saved in a view); the last column reuses the group summary bar
 * to show how a row splits across the columns.
 */
export function RegisterPivot({ def, records, rowAxis, colAxis, measure, regionName, onDrill, partial }: {
  def: RegisterDefinition; records: RegisterRecord[]; rowAxis: string; colAxis: string; measure: string;
  regionName: (id: number | null | undefined) => string;
  /** the conditions of the clicked cell, in the filter builder's keys; the page applies them and shows the list */
  onDrill: (conds: { field: string; value: unknown }[]) => void;
  partial?: { shown: number; total: number } | null;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const none = t('analytics.none');
  const mf = numericFields(def).find((f) => f.code === measure);
  const axisOf = (axis: string) => {
    if (axis === BY_STATE) return { field: 'state', label: t('analytics.by_state'), of: (r: RegisterRecord): PivotAxisValue => ({ key: r.state, label: t(`regState.${r.state}`), raw: r.state }) };
    if (axis === BY_REGION) return { field: 'region_id', label: t('regviews.pivot_region'), of: (r: RegisterRecord): PivotAxisValue => r.region_id ? ({ key: String(r.region_id), label: regionName(r.region_id as number), raw: r.region_id }) : ({ key: '', label: none, raw: null }) };
    const f = axisFields(def).find((x) => x.code === axis);
    if (!f) return null;
    return { field: `f:${f.code}`, label: fieldLabel(f, lang), of: (r: RegisterRecord): PivotAxisValue => {
      const v = r.data[f.code];
      return v === undefined || v === null || v === '' ? { key: '', label: none, raw: null } : { key: String(v), label: showValue(f, v, lang, t), raw: v };
    } };
  };
  const rA = axisOf(rowAxis) ?? axisOf(BY_STATE)!;
  const cA = colAxis === PIVOT_NONE ? null : axisOf(colAxis);
  const p = buildPivot(records, rA.of, cA ? cA.of : null, (r) => (mf ? (Number(r.data[mf.code]) || 0) : 1), t('analytics.other'));
  const measureLabel = mf ? t('chartv.sum_of', { field: fieldLabel(mf, lang) }) : t('chartv.count');
  const fmt = (n: number) => n.toLocaleString(lang);
  const max = Math.max(1, ...[...p.cells.values()].map(Math.abs));
  const drill = (rk: string | null, ck: string | null) => {
    const conds: { field: string; value: unknown }[] = [];
    const rh = rk === null ? null : p.rows.find((h) => h.key === rk), ch = ck === null || !cA ? null : p.cols.find((h) => h.key === ck);
    if (rh && rh.raw !== undefined) conds.push({ field: rA.field, value: rh.raw });
    if (ch && ch.raw !== undefined && cA) conds.push({ field: cA.field, value: ch.raw });
    if (conds.length) onDrill(conds);
  };
  const folded = (k: string) => k === '_other';
  if (!records.length) return <div className="card p-3 text-sm text-mute" data-testid="register-pivot-empty">{t('analytics.empty')}</div>;
  return (
    <section className="card overflow-x-auto p-3" data-testid="register-pivot-card" aria-label={t('regviews.pivot_title')}>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm text-mute">
        <span data-testid="register-pivot-note">{t('regviews.pivot_note', { measure: measureLabel, rows: rA.label, cols: cA ? cA.label : t('regviews.pivot_no_cols') })}</span>
        {partial && <span className="chip bg-waitBg text-waitInk" role="note" data-testid="register-pivot-partial">{t('regviews.partial', { shown: partial.shown, total: partial.total })}</span>}
      </div>
      <table className="w-full min-w-max border-collapse text-sm" data-testid="register-pivot" data-total={p.total}>
        <caption className="sr-only">{t('regviews.pivot_label', { measure: measureLabel, rows: rA.label, cols: cA ? cA.label : t('regviews.pivot_no_cols') })}</caption>
        <thead>
          <tr className="border-b border-line text-start text-xs text-mute">
            <th scope="col" className="px-2 py-1.5 text-start font-semibold">{rA.label}{cA ? ` / ${cA.label}` : ''}</th>
            {cA && p.cols.map((c) => <th key={c.key} scope="col" className="px-2 py-1.5 text-end font-semibold" data-testid={`register-pivot-col-${c.key}`}>{c.label}</th>)}
            <th scope="col" className="px-2 py-1.5 text-end font-semibold">{t('regviews.pivot_total')}</th>
            {cA && <th scope="col" className="px-2 py-1.5 text-start font-semibold"><span className="sr-only">{t('regviews.pivot_split')}</span></th>}
          </tr>
        </thead>
        <tbody>
          {p.rows.map((r) => {
            const segs: SummarySegment[] = cA ? p.cols.map((c, i) => ({ key: c.key, label: c.label, count: Math.abs(p.cells.get(cellKey(r.key, c.key)) ?? 0), tone: SEG_TONES[i % SEG_TONES.length]! })) : [];
            return (
              <tr key={r.key} className="border-b border-line" data-testid={`register-pivot-row-${r.key}`}>
                <th scope="row" className="px-2 py-1.5 text-start font-medium">{r.label}</th>
                {cA && p.cols.map((c) => {
                  const v = p.cells.get(cellKey(r.key, c.key));
                  if (!v) return <td key={c.key} className="px-2 py-1.5 text-end text-faint" data-testid={`register-pivot-cell-${r.key}-${c.key}`}>·</td>;
                  const off = folded(r.key) || folded(c.key);
                  return (
                    <td key={c.key} className="p-0 text-end" style={{ background: `color-mix(in srgb, var(--accent) ${Math.round((Math.abs(v) / max) * 40)}%, transparent)` }}>
                      <button type="button" disabled={off} data-testid={`register-pivot-cell-${r.key}-${c.key}`} data-value={v}
                        title={off ? t('regviews.pivot_other_hint') : t('regviews.pivot_cell_hint', { rows: r.label, cols: c.label, value: fmt(v) })}
                        aria-label={t('regviews.pivot_cell', { rows: r.label, cols: c.label, value: fmt(v) })}
                        className="block w-full px-2 py-1.5 text-end tabular-nums hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-default disabled:no-underline"
                        onClick={() => drill(r.key, c.key)}>{fmt(v)}</button>
                    </td>
                  );
                })}
                <td className="p-0 text-end font-semibold">
                  <button type="button" disabled={folded(r.key)} data-testid={`register-pivot-rowtotal-${r.key}`} data-value={p.rowTotals.get(r.key) ?? 0}
                    title={folded(r.key) ? t('regviews.pivot_other_hint') : t('regviews.pivot_row_hint', { rows: r.label })}
                    className="block w-full px-2 py-1.5 text-end tabular-nums hover:underline disabled:cursor-default disabled:no-underline" onClick={() => drill(r.key, null)}>{fmt(p.rowTotals.get(r.key) ?? 0)}</button>
                </td>
                {cA && (
                  <td className="px-2 py-1.5">
                    <GroupSummary testid={`register-pivot-split-${r.key}`} group={r.label} segments={segs} active={null} show
                      label={t('regviews.pivot_split_label', { rows: r.label, total: fmt(p.rowTotals.get(r.key) ?? 0) })}
                      onPick={(k) => { if (k && !folded(r.key) && !folded(k)) drill(r.key, k); }} />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <th scope="row" className="px-2 py-1.5 text-start">{t('regviews.pivot_total')}</th>
            {cA && p.cols.map((c) => <td key={c.key} className="px-2 py-1.5 text-end tabular-nums" data-testid={`register-pivot-coltotal-${c.key}`}>{fmt(p.colTotals.get(c.key) ?? 0)}</td>)}
            <td className="px-2 py-1.5 text-end tabular-nums" data-testid="register-pivot-grand">{fmt(p.total)}</td>
            {cA && <td />}
          </tr>
        </tfoot>
      </table>
    </section>
  );
}

/** The filter tree of a clicked pivot cell: every condition must hold (an existing top-level AND of conditions is kept, anything else is replaced). */
export function pivotDrillTree(conds: { field: string; value: unknown }[], current: FilterTree | null | undefined): FilterTree {
  const mine = conds.map((c) => ({ field: c.field, operator: 'is' as const, value: c.value as never }));
  const keep = current && current.op === 'and' ? current.items.filter((i) => 'field' in i && !conds.some((c) => c.field === (i as { field: string }).field)) : [];
  return { op: 'and', items: [...keep, ...mine] };
}
