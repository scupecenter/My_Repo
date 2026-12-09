import { Pencil } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { errText } from '@/components/FormDialog';
import { EmptyState, NoResults } from '@/components/States';
import { displayAttrs } from '@/components/TableStandard';
import { pin, rowPad, totalWidth, tracks } from '@/components/TableKit';
import { computeTotal, fmtTotal, TOTAL_FNS, type TotalFn } from '@/lib/columnTotals';
import { loadPref, savePref } from '@/lib/localPref';
import { useExtra } from '@/lib/uiExtras';
import type { Display } from '@/lib/tablePrefs';
import { DateInput } from '@/components/DateInput';

/** The editor of one cell of the wide table. */
export type WideInput = 'date' | 'number' | 'list' | 'text' | 'boolean';

/** A column of the wide table: its key, its name, and the section (header row 1) and group (header row 2) it sits under. */
export interface WideColumn { key: string; header: string; top?: string | null; mid?: string | null; title?: string; minWidth?: number }

/**
 * One row: its id, the code shown in the frozen second column, its number (1..n in the current sort and filter, across pages) and, when the code is
 * not unique (several records of one site), the key that names the row in the selection and the test ids (default: the code).
 */
export interface WideTableRow { id: string; code: string; rowNo?: number | null; key?: string }

/** Totals row (the display extra `totals_row`): which columns are numeric, and the number a row has in one. `storeKey` keeps each person's choice of
 * sum, average, count, min or max per column on the device. The row totals only the rows loaded in the table. */
export interface WideTotals<R> { numeric: (key: string) => boolean; value: (key: string, row: R) => number | null | undefined; storeKey: string }

/** One numeric column's figure at the foot of the table, with its function picker (remembered per table and column on the device). */
export function WideTotalCell<R>({ col, label, rows, totals }: { col: string; label: string; rows: readonly R[]; totals: WideTotals<R> }) {
  const { t, i18n } = useTranslation();
  const k = `sham.totals.${totals.storeKey}.${col}`;
  const [fn, setFn] = useState<TotalFn>(() => { const v = loadPref<string>(k, 'sum'); return (TOTAL_FNS as readonly string[]).includes(v) ? (v as TotalFn) : 'sum'; });
  const n = computeTotal(rows.map((r) => totals.value(col, r)), fn);
  return (
    <span className="flex items-center gap-1 whitespace-nowrap" data-testid={`wide-totals-cell-${col}`}>
      <select className="input w-auto px-1 py-0 text-xs" aria-label={t('totals.fn_for', { col: label })} data-testid={`wide-totals-fn-${col}`} value={fn}
        onChange={(e) => { const v = e.target.value as TotalFn; setFn(v); savePref(k, v); }}>
        {TOTAL_FNS.map((f) => <option key={f} value={f}>{t(`totals.${f}`)}</option>)}
      </select>
      <span className="font-semibold tabular-nums" data-testid={`wide-totals-value-${col}`} data-fn={fn}>{fmtTotal(n, i18n.language)}</span>
    </span>
  );
}

/**
 * What a cell shows and whether it can be edited inline. `edit` is set only when the screen's own rules allow editing that field of that row (the
 * same rights, locks and state as its other editors); the save then goes through the screen's own save path (`onSave`). `reason` says why a
 * cell is read-only (a tooltip). `target` marks a cell backed by a stored value (the cell gets its test id).
 */
export interface WideCell {
  text: string;
  /** what to draw instead of the plain text (a chip); `text` stays the value of the empty check */
  node?: ReactNode;
  edit?: { input: WideInput; initial: string; options?: { value: string; label: string }[]; hint?: string } | null;
  reason?: string;
  target?: boolean;
}

/** The wide table is LTR in both locales: the right-to-left marks the Arabic date and number formats carry would scramble 10/03/2026 into 102026/03/ there. */
const noMarks = (v: string) => v.replace(/[\u200e\u200f\u061c]/g, '');
const HEAD = 30; // px: height of one header row, so the second and third header rows stick right under the first
const NUM_W = 80, ID_W = 110;
// the two frozen identity columns (row number, site code) use TableKit's pin offsets, so they sit exactly as in every other grid
const FROZEN = [{ id: 'num', px: NUM_W, pinned: true }, { id: 'site', px: ID_W, pinned: true }];

/**
 * The shared wide table (owner request 2026-11-22; generalised for every register and log by W2 of plan 2026-11-23-next-ui-cleanup): one row per
 * record, the columns of the screen left to right, the section and group headers above the column names (adjacent equal headers merge; a column
 * without a group spans the group and name rows). Not a spreadsheet: no cell selection, no fill-down, no range or multi-cell paste. The table and
 * its scroller are LTR in both locales, so the columns read left to right; # and the first column (Site ID) are frozen.
 * Editing: a cell whose adapter gives an `edit` opens a typed inline editor (click or Enter), Save or Esc. One edit changes only that cell, through
 * `onSave`, the screen's existing save path (its rights, locks, version check and errors); a refusal keeps the editor open and says why.
 */
export function WideTable<R extends WideTableRow>({
  testid, tableTestid, scrollTestid, label, dataMenu, idHeader, idCell, columns, rows, cell, onSave, errorText, depth, display, busy, height, sel,
  picked, onPick, onPickAll, hasMore, loadingMore, onMore, moreTestid, loaded, filtered, onClear, emptyTestid, emptyTitle, frozenKeys, totals,
}: {
  testid: string; tableTestid: string; scrollTestid: string; label: string; dataMenu?: string;
  /** the header of the frozen second column (Site ID) */
  idHeader: string;
  /** what the frozen second cell shows after the bold code (a link to the site, or a button that opens the record) */
  idCell?: (row: R) => ReactNode;
  columns: WideColumn[]; rows: R[]; cell: (row: R, col: WideColumn) => WideCell;
  onSave: (row: R, col: WideColumn, value: string | number | boolean) => Promise<unknown>;
  /** the screen's own text for a refused save; the default reads the API's field errors */
  errorText?: (e: unknown) => string;
  /** header rows: 3 = section, group and name; 2 = section and name; 1 = name only. Default: what the columns carry. */
  depth?: 1 | 2 | 3;
  display?: Display; busy?: boolean; height: number; sel?: string;
  /** keys of extra frozen columns (AGR-FROZEN-COLS-SITEHUB): they must be the first of `columns`, in order; they stick after the Site ID column, each at its own width */
  frozenKeys?: string[];
  /** the selected rows (by key) for the bulk bar: a checkbox in the frozen # cell of each row and a select-all in its header */
  picked: Set<string>; onPick: (code: string) => void; onPickAll: () => void;
  hasMore: boolean; loadingMore: boolean; onMore: () => void; moreTestid: string;
  loaded: boolean; filtered: boolean; onClear: () => void; emptyTestid: string; emptyTitle: string;
  /** totals row at the foot (display extra `totals_row`); appears only when at least one column is numeric */
  totals?: WideTotals<R>;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<{ row: string; col: string; draft: string; error: string | null; pending: boolean } | null>(null);
  const cols = columns;
  const levels = depth ?? (cols.some((c) => c.mid?.trim()) ? 3 : cols.some((c) => c.top?.trim()) ? 2 : 1);
  // W8 item 2: up to three header rows: the section (row 1), the group (row 2), the column name only (row 3). Adjacent equal headers merge; a
  // column without a group spans rows 2 and 3; a group never crosses two sections.
  const groups: { top: string; n: number }[] = [];
  for (const c of cols) { const top = c.top ?? ''; const last = groups[groups.length - 1]; if (last && last.top === top) last.n += 1; else groups.push({ top, n: 1 }); }
  const mids: { top: string; mid: string | null; n: number; key: string }[] = [];
  for (const c of cols) {
    const top = c.top ?? '', mid = c.mid?.trim() ? c.mid : null, last = mids[mids.length - 1];
    if (last && mid !== null && last.mid === mid && last.top === top) last.n += 1; else mids.push({ top, mid, n: 1, key: c.key });
  }
  const noGroup = new Set(cols.filter((c) => !c.mid?.trim()).map((c) => c.key));
  const defaultError = (e: unknown) => {
    // a field problem of the API: its own translated text when the app has one for the code, else the API's message, else the general message of the error
    const fields = e instanceof ApiError ? e.problem.errors ?? [] : [];
    const known = fields.map((x) => t(`errors.${x.code}`)).find((x, i) => x !== `errors.${fields[i]!.code}`);
    const api = fields.find((x) => x.message)?.message;
    return known ?? api ?? errText(e, t as (k: string) => string);
  };
  // the edit keeps the editor open when the save path refuses it, and says why next to the cell (a version conflict, a lock, a rule, a bad value)
  const save = async (row: R, col: WideColumn, c: WideCell) => {
    if (!editing || editing.pending || !c.edit) return;
    const kind = c.edit.input;
    const d = editing.draft;
    if (d === c.edit.initial) { setEditing(null); return; }
    if (kind === 'number' && d !== '' && !Number.isFinite(Number(d))) { setEditing({ ...editing, error: t('sites.wide_bad_number') }); return; }
    const value: string | number | boolean = kind === 'number' && d !== '' ? Number(d) : kind === 'boolean' ? d === 'true' : d;
    setEditing({ ...editing, pending: true, error: null });
    try { await onSave(row, col, value); setEditing(null); } catch (e) {
      const m = (errorText ?? defaultError)(e);
      setEditing((cur) => (cur ? { ...cur, pending: false, error: m } : cur));
    }
  };
  const stick = (id: 'num' | 'site', z: number) => ({ position: 'sticky' as const, insetInlineStart: pin(FROZEN.find((c) => c.id === id)!, false, FROZEN).style?.insetInlineStart, zIndex: z });
  const th = 'border-b border-e border-line bg-card2 px-2 text-xs font-semibold whitespace-nowrap overflow-hidden text-ellipsis';
  const minW = (c: WideColumn) => c.minWidth ?? 150;
  // the extra frozen columns sit after # and Site ID: each one's start offset is the sum of the widths before it
  const fz = frozenKeys ?? [];
  const fzStart = (key: string): number | null => {
    const i = fz.indexOf(key);
    if (i < 0) return null;
    return NUM_W + ID_W + fz.slice(0, i).reduce((a, k) => a + minW(cols.find((c) => c.key === k) ?? { key: k, header: '' }), 0);
  };
  const fzStyle = (c: WideColumn, z: number) => { const at = fzStart(c.key); return at === null ? {} : { position: 'sticky' as const, insetInlineStart: at, zIndex: z }; };
  const fzAttr = (key: string) => (fzStart(key) !== null ? { 'data-frozen': 'true' } : {});
  // N-019: one column track per column (TableKit tracks): the # and Site ID columns pinned, then every data column. Header cells are placed by
  // grid line, so a section or group spans its columns (aria-colspan) and a column without a group spans the group and name rows (aria-rowspan).
  const trackCols = [...FROZEN, ...cols.map((c) => ({ id: c.key, px: minW(c) }))];
  const template = tracks(trackCols, false);
  const width = totalWidth(trackCols, false);
  const at = new Map(cols.map((c, i) => [c.key, i + 3]));
  // the totals row is the person's own device switch (Settings > Screens > Interface), like every display extra
  const showTotals = useExtra('totals_row');
  const numericCols = showTotals && totals ? cols.filter((c) => totals.numeric(c.key)) : [];
  const place = (col: number, span: number, row: number, rows = 1) => ({ gridColumn: `${col} / span ${span}`, gridRow: `${row} / span ${rows}` });
  const name = (c: WideColumn, row: number, extra = '', rows = 1) => (
    <div key={c.key} role="columnheader" title={c.title} className={`${th} flex items-center text-start ${extra}`} style={{ ...place(at.get(c.key)!, 1, row, rows), minWidth: 0, ...fzStyle(c, 40) }} data-testid={`wide-col-${c.key}`} {...fzAttr(c.key)} {...(rows > 1 ? { 'aria-rowspan': rows, 'data-span-rows': rows } : {})}>{c.header}</div>
  );
  let gstart = 3;
  const groupCells = groups.map((g, i) => { const col = gstart; gstart += g.n; return { g, i, col }; });
  let mstart = 3;
  const midCells = mids.map((g) => { const col = mstart; mstart += g.n; return { g, col }; });
  return (
    <div className="card overflow-hidden" data-testid={testid} {...(display ? displayAttrs(display) : {})}>
      {/* dir=ltr on the scroller too: in the Arabic UI an RTL scroller would open the LTR table at its right end (the last columns) */}
      <div dir="ltr" className="overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" style={{ maxHeight: height }} data-testid={scrollTestid} tabIndex={0} aria-label={label}>
        <div dir="ltr" role="table" aria-label={label} aria-colcount={cols.length + 2} className="text-sm" style={{ minWidth: width }} data-menu={dataMenu} data-depth={levels} data-testid={tableTestid}>
          <div role="rowgroup" className="sticky top-0 z-sticky-hi grid" style={{ gridTemplateColumns: template, gridTemplateRows: `repeat(${levels}, ${HEAD}px)` }}>
            <div role="row" style={{ display: 'contents' }}>
              <div role="columnheader" aria-rowspan={levels} className={`${th} text-center`} style={{ ...place(1, 1, 1, levels), ...stick('num', 40) }} data-testid="wide-col-num"><span className="flex h-full items-center justify-center gap-1"><input type="checkbox" className="h-4 w-4" aria-label={t('table.select_all')} data-testid="wide-select-all" checked={rows.length > 0 && rows.every((r) => picked.has(r.key ?? r.code))} onChange={onPickAll} />#</span></div>
              <div role="columnheader" aria-rowspan={levels} className={`${th} flex items-center text-start`} style={{ ...place(2, 1, 1, levels), ...stick('site', 40) }} data-testid="wide-col-site">{idHeader}</div>
              {levels === 1
                ? cols.map((c) => name(c, 1))
                : groupCells.map(({ g, i, col }) => <div key={i} role="columnheader" aria-colspan={g.n} className={`${th} flex items-center text-start text-mute`} style={place(col, g.n, 1)} data-testid="wide-group">{g.top}</div>)}
            </div>
            {levels === 2 && <div role="row" style={{ display: 'contents' }}>{cols.map((c) => name(c, 2, 'font-normal'))}</div>}
            {levels === 3 && (
              <>
                <div role="row" style={{ display: 'contents' }}>
                  {midCells.map(({ g, col }) => {
                    const c = cols.find((x) => x.key === g.key)!;
                    return g.mid === null
                      ? name(c, 2, '', 2)
                      : <div key={g.key} role="columnheader" aria-colspan={g.n} className={`${th} flex items-center text-start`} style={place(col, g.n, 2)} data-testid="wide-subgroup" data-span={g.n}>{g.mid}</div>;
                  })}
                </div>
                <div role="row" style={{ display: 'contents' }}>{cols.filter((c) => !noGroup.has(c.key)).map((c) => name(c, 3, 'font-normal'))}</div>
              </>
            )}
          </div>
          <div role="rowgroup">
            {rows.map((r, i) => {
              const k = r.key ?? r.code;
              const cur = !!sel && sel === k;
              const bg = cur ? 'bg-accentSoft' : i % 2 && display?.zebra !== false ? 'bg-card2' : 'bg-card';
              const n = r.rowNo ?? i + 1;
              return (
                <div role="row" key={r.id} style={{ gridTemplateColumns: template }} data-testid={`wide-row-${k}`} data-selected={cur || undefined} className={`grid hover:bg-hover ${bg}`}>
                  <div role="cell" className={`border-b border-e border-line px-2 text-center text-mute ${bg}`} style={stick('num', 20)}><span className="flex items-center justify-center gap-1"><input type="checkbox" className="h-4 w-4" aria-label={t('table.select_row', { code: r.code })} data-testid={`wide-select-${k}`} checked={picked.has(k)} onChange={() => onPick(k)} /><span data-wide-row-no={n}>{n}</span></span></div>
                  <div role="cell" className={`border-b border-e border-line px-2 ${bg}`} style={stick('site', 20)}><span className="flex items-center gap-1"><b className="mono">{r.code}</b>{idCell?.(r)}</span></div>
                  {cols.map((c) => {
                    const x = cell(r, c);
                    const shown = x.node && x.text ? x.node : <span className={x.text ? '' : 'text-mute'}>{noMarks(x.text) || t('sites.wide_not_entered')}</span>;
                    const isEditing = !!x.edit && editing?.row === r.id && editing.col === c.key;
                    return (
                      <div role="cell" key={c.key} data-col={c.key} data-editable={x.edit ? 'true' : undefined} title={x.reason ?? (x.text || undefined)} className={`min-w-0 ${isEditing ? 'overflow-visible' : 'overflow-hidden text-ellipsis'} border-b border-e border-line px-2 ${rowPad(display?.density ?? 'comfortable')} ${display?.wrap ? 'max-w-72 whitespace-normal' : 'whitespace-nowrap'} ${fzStart(c.key) !== null ? bg : ''}`} style={fzStyle(c, 20)} {...fzAttr(c.key)} data-testid={x.target ? `wide-cell-${k}-${c.key}` : undefined}>
                        {isEditing && x.edit && editing ? (
                          <span className="flex flex-col gap-0.5">
                          <span className="flex items-center gap-1">
                            {(() => {
                              const kind = x.edit.input;
                              const common = { autoFocus: true, 'aria-label': c.header, 'aria-invalid': editing.error ? true : undefined, disabled: editing.pending, 'data-testid': `wide-input-${k}-${c.key}`, 'data-input': kind } as const;
                              const keys = (e: React.KeyboardEvent) => { if (e.key === 'Enter') void save(r, c, x); if (e.key === 'Escape') setEditing(null); };
                              if (kind === 'list') {
                                const opts = x.edit.options ?? [];
                                return (
                                  <>
                                  <select {...common} className="input h-7 w-40 px-1 py-0 text-xs" value={editing.draft} onChange={(e) => setEditing({ ...editing, draft: e.target.value, error: null })} onKeyDown={keys}>
                                    <option value="">{t('sites.wide_none')}</option>
                                    {editing.draft && !opts.some((o) => o.value === editing.draft) && <option value={editing.draft}>{editing.draft}</option>}
                                    {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                                  </select>
                                  {x.edit.hint && <span className="text-xs text-mute" data-testid={`wide-parent-hint-${k}-${c.key}`}>{x.edit.hint}</span>}
                                  </>
                                );
                              }
                              if (kind === 'boolean') {
                                return <input {...common} type="checkbox" className="h-4 w-4" checked={editing.draft === 'true'} onChange={(e) => setEditing({ ...editing, draft: e.target.checked ? 'true' : 'false', error: null })} onKeyDown={keys} />;
                              }
                              return kind === 'date'
                                ? <DateInput {...common} picker={false} className="input h-7 w-36 px-1 py-0 text-xs" value={editing.draft} onChange={(e) => setEditing({ ...editing, draft: e.target.value, error: null })} onKeyDown={keys} />
                                : <input {...common} type={kind} step={kind === 'number' ? 'any' : undefined} className="input h-7 w-36 px-1 py-0 text-xs" value={editing.draft} onChange={(e) => setEditing({ ...editing, draft: e.target.value, error: null })} onKeyDown={keys} />;
                            })()}
                            <button type="button" disabled={editing.pending} className="btn px-2 py-0.5 text-xs" data-testid={`wide-save-${k}-${c.key}`} onClick={() => void save(r, c, x)}>{t('common.save')}</button>
                            <button type="button" disabled={editing.pending} className="btn px-2 py-0.5 text-xs" data-testid={`wide-cancel-${k}-${c.key}`} onClick={() => setEditing(null)}>{t('common.cancel')}</button>
                          </span>
                          {editing.error && <span role="alert" className="max-w-72 whitespace-normal text-xs text-red-600" data-testid={`wide-error-${k}-${c.key}`}>{editing.error}</span>}
                          </span>
                        ) : x.edit ? (
                          <button type="button" disabled={busy} className="group flex w-full items-center gap-1 text-start hover:text-accentText focus-visible:ring-2 focus-visible:ring-accent" aria-label={`${t('sites.wide_edit')}: ${c.header}`} data-testid={`wide-edit-${k}-${c.key}`}
                            onClick={() => setEditing({ row: r.id, col: c.key, draft: x.edit!.initial, error: null, pending: false })}>
                            {shown}<Pencil size={12} className="ms-auto text-mute opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
                          </button>
                        ) : shown}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
          {numericCols.length > 0 && totals && (
            <div role="rowgroup" className="sticky bottom-0 z-sticky-hi border-t-2 border-line bg-card" data-testid={`${tableTestid}-totals`}>
              <div role="row" className="grid" style={{ gridTemplateColumns: template }}>
                <div role="rowheader" className="bg-card px-2 py-1 text-end text-xs font-semibold text-mute" style={{ gridColumn: '1 / span 2', position: 'sticky', insetInlineStart: 0, zIndex: 30 }} title={t('totals.of_rows', { count: rows.length })}>{t('totals.label')}</div>
                {cols.map((c) => (
                  <div role="cell" key={c.key} data-col={c.key} className="min-w-0 overflow-hidden border-e border-line px-2 py-1" style={{ gridColumn: `${at.get(c.key)!} / span 1` }}>
                    {totals.numeric(c.key) ? <WideTotalCell col={c.key} label={c.header} rows={rows} totals={totals} /> : null}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        {loaded && !rows.length && (filtered ? <NoResults testid={emptyTestid} onClear={onClear} /> : <EmptyState testid={emptyTestid} title={emptyTitle} />)}
      </div>
      {hasMore && <button type="button" className="btn m-2" data-testid={moreTestid} disabled={loadingMore} onClick={onMore}>{t('siteMaster.more')}</button>}
    </div>
  );
}
