import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { encodeFilter, type FilterTree } from '@/api/views';
import {
  useDeleteDrillQuery, useDrillOpen, useDrillQueries, useRecordSummary, useRegisterRelated,
  useRunDrillQuery, useSaveDrillQuery, useSaveViewState, useViewState,
  type RelatedGroups, type SavedDrillQuery,
} from '@/api/drillDown';
import { useCalculatedFields } from '@/api/calculatedFields';
import {
  addCrossFilter, drillBreadcrumb, removeCrossFilter, validateDrillQuery,
  DRILL_ROW_LIMIT_DEFAULT, type DrillFilter, type DrillQuery,
} from '@/reports/drill-query';
import { RecordSummary } from '@/components/RecordSummary';

/** A drill filter as a condition of the report's filter tree (F3): register fields are f:<code>, custom fields c:<code>, fixed columns bare. */
export function drillFilterToCondition(f: DrillFilter): { field: string; operator: string; value?: unknown } | null {
  if (f.field.startsWith('calc:')) return null;
  const field = f.field.startsWith('cf:') ? `c:${f.field.slice(3)}`
    : ['site_code', 'region', 'record_type', 'state'].includes(f.field) ? f.field : `f:${f.field}`;
  const operator =
    f.op === '=' ? 'is' : f.op === '!=' ? 'is_not' : f.op === '<' ? 'lt' : f.op === '<=' ? 'lte'
    : f.op === '>' ? 'gt' : f.op === '>=' ? 'gte' : f.op === 'contains' ? 'contains'
    : f.op === 'in' ? 'in' : f.op === 'is_empty' ? 'empty' : 'not_empty';
  if (f.op === 'is_empty' || f.op === 'is_not_empty') return { field, operator };
  return { field, operator, value: f.value };
}

/** The report's tree AND the query's conditions (as one subgroup, so the 20-items-per-group cap never breaks). */
export function mergeFilterTree(base: FilterTree | null | undefined, conditions: { field: string; operator: string; value?: unknown }[]): FilterTree | null {
  const items: FilterTree['items'] = [];
  if (base && base.items.length) items.push(base as never);
  if (conditions.length) items.push({ op: 'and', items: conditions } as never);
  if (!items.length) return null;
  return { op: 'and', items };
}

const parseValue = (raw: string): unknown => {
  const s = raw.trim();
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?[0-9]+(\.[0-9]+)?$/.test(s)) return Number(s);
  return s;
};

interface NavEntry { label: string; kind: string; id: string; registerKey?: string | null }

/**
 * C1-4 (migration 10263): advanced drill-down in a report. The visual query editor (columns,
 * filters, sort, limit — no SQL) runs over the report's own register; results are clickable rows
 * whose values cross-filter the report; opening a row shows its summary and its linked records
 * (level 2, depth cap 2, breadcrumb + back per level, grants re-checked at every open); the
 * cross-filter bar holds the active filters with a remove button per filter, named sets saved per
 * user, and per-column opt-out. The active filters live in the URL (shareable); the named sets
 * and the opt-outs live in the per-user view state.
 */
export function DrillDown({ reportId, reportName, columns, cols, filterTree, crossFilters, onCrossFiltersChange }: {
  reportId: string | null;
  reportName: string;
  /** The report's columns with the labels the builder shows (calculated fields included, by name). */
  columns: { code: string; label: string }[];
  /** The builder's selected columns (the editor's default selection). */
  cols: string[];
  /** The report's current filter tree (merged with the query's filters at run). */
  filterTree: FilterTree;
  crossFilters: DrillFilter[];
  onCrossFiltersChange: (filters: DrillFilter[]) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [err, setErr] = useState<string | null>(null);
  const [selCols, setSelCols] = useState<string[]>(cols);
  const [filters, setFilters] = useState<DrillFilter[]>([]);
  const [sortField, setSortField] = useState('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [limit, setLimit] = useState(DRILL_ROW_LIMIT_DEFAULT);
  const [queryName, setQueryName] = useState('');
  const [setName, setSetName] = useState('');
  const [trail, setTrail] = useState<NavEntry[]>([]);
  const [entityGroups, setEntityGroups] = useState<RelatedGroups | null>(null);
  const [hover, setHover] = useState<{ kind: string; id: string; registerKey?: string | null } | null>(null);
  const [off, setOff] = useState<string[]>([]);
  const restored = useRef(false);

  const state = useViewState(reportId);
  const saveState = useSaveViewState();
  const queries = useDrillQueries(reportId);
  const saveQuery = useSaveDrillQuery();
  const deleteQuery = useDeleteDrillQuery();
  const run = useRunDrillQuery();
  const open = useDrillOpen();
  // Calculated fields (C1-3) join the editor's columns by name: they are display columns only
  // (never a filter or a sort — the validator refuses them there).
  const calcFields = useCalculatedFields(reportId);
  const allColumns = useMemo(() => {
    const seen = new Set(columns.map((c) => c.code));
    return [...columns, ...(calcFields.data ?? []).filter((f) => !seen.has(f.code)).map((f) => ({ code: f.code, label: f.name }))];
  }, [columns, calcFields.data]);

  const codes = allColumns.map((c) => c.code);
  const calcSlugs = allColumns.filter((c) => c.code.startsWith('calc:')).map((c) => c.code.slice(5));
  const labelOf = (code: string) => allColumns.find((c) => c.code === code)?.label ?? code;
  const filterable = allColumns.filter((c) => !c.code.startsWith('calc:'));
  const current = trail.length ? trail[trail.length - 1]! : null;
  const openSummary = useRecordSummary(current?.kind ?? null, current?.id ?? null, current?.registerKey ?? null);
  const registerLinks = useRegisterRelated(
    current?.kind === 'register' ? (current.registerKey ?? null) : null,
    current?.kind === 'register' ? current.id : null,
  );
  const crumbs = drillBreadcrumb(reportName, reportId ?? '', trail.map((e) => ({ label: e.label, kind: e.kind, id: e.id })));

  // Restore the saved active filters once, when the URL carries none (the URL wins when it has them).
  useEffect(() => {
    if (restored.current || !state.data || crossFilters.length) return;
    restored.current = true;
    if (state.data.cross_filters.length) onCrossFiltersChange(state.data.cross_filters);
    setOff(state.data.cross_filter_off ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.data]);

  const fail = (e: unknown) => setErr(errText(e, t));
  const persist = (next: { cross_filters?: DrillFilter[]; saved_filter_sets?: { name: string; filters: DrillFilter[] }[]; cross_filter_off?: string[] }) => {
    if (!reportId) return;
    saveState.mutate({
      report_id: reportId,
      cross_filters: next.cross_filters ?? crossFilters,
      saved_filter_sets: next.saved_filter_sets ?? state.data?.saved_filter_sets ?? [],
      cross_filter_off: next.cross_filter_off ?? off,
    }, { onError: fail });
  };

  const buildQuery = (): DrillQuery => ({
    columns: selCols,
    ...(filters.length ? { filters } : {}),
    ...(sortField ? { sort: { field: sortField, dir: sortDir } } : {}),
    limit,
  });

  const doRun = () => {
    setErr(null);
    if (!reportId) return;
    const query = buildQuery();
    const checked = validateDrillQuery(query, codes, calcSlugs);
    if (!checked.valid) { setErr(checked.errors.join(' ')); return; }
    const conditions = filters.map(drillFilterToCondition).filter((c): c is NonNullable<typeof c> => c !== null);
    const merged = mergeFilterTree(filterTree, conditions);
    run.mutate(
      { report_id: reportId, query, ...(merged ? { filter: encodeFilter(merged) } : {}) },
      { onError: fail },
    );
  };

  const doSaveQuery = () => {
    setErr(null);
    if (!reportId || !queryName.trim()) return;
    const query = buildQuery();
    const checked = validateDrillQuery(query, codes, calcSlugs);
    if (!checked.valid) { setErr(checked.errors.join(' ')); return; }
    saveQuery.mutate({ report_id: reportId, name: queryName.trim(), query }, {
      onSuccess: () => { setQueryName(''); toast(t('reports.drill_down.saved')); },
      onError: fail,
    });
  };

  const loadQuery = (q: SavedDrillQuery) => {
    setSelCols(q.query.columns);
    setFilters(q.query.filters ?? []);
    setSortField(q.query.sort?.field ?? '');
    setSortDir(q.query.sort?.dir ?? 'asc');
    setLimit(q.query.limit ?? DRILL_ROW_LIMIT_DEFAULT);
  };

  const goTo = (level: number) => {
    setTrail((tr) => tr.slice(0, level));
    if (level === 0) setEntityGroups(null);
    setHover(null);
  };

  const openRegister = (entityId: string, registerKey: string, label: string) => {
    if (trail.length >= 2) return;
    setEntityGroups(null);
    setHover(null);
    setTrail((tr) => [...tr, { label, kind: 'register', id: entityId, registerKey }]);
  };

  const openEntity = (kind: string, id: string, label: string) => {
    if (!reportId || trail.length >= 2) return;
    open.mutate({ report_id: reportId, kind, id, depth: trail.length + 1 }, {
      onSuccess: (g) => { setEntityGroups(g); setHover(null); setTrail((tr) => [...tr, { label, kind, id }]); },
      onError: fail,
    });
  };

  const clickValue = (code: string, value: unknown) => {
    if (off.includes(code) || code.startsWith('calc:') || value === null || value === undefined) return;
    onCrossFiltersChange(addCrossFilter(crossFilters, { field: code, op: '=', value }));
  };

  const toggleCol = (code: string) => setSelCols((c) => (c.includes(code) ? c.filter((x) => x !== code) : [...c, code]));
  const setFilter = (i: number, patch: Partial<DrillFilter>) =>
    setFilters((fs) => fs.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const rowLabel = (values: Record<string, unknown>) =>
    String(values.record_code ?? values.title ?? values.name ?? '') || t('reports.drill_down.record');

  if (!reportId) {
    return (
      <div className="space-y-3 border-t border-line pt-3" data-testid="reports-drill-down">
        <h2 className="text-sm font-bold">{t('reports.drill_down.title')}</h2>
        <p className="text-sm text-mute">{t('reports.drill_down.save_first')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3 border-t border-line pt-3" data-testid="reports-drill-down">
      <h2 className="text-sm font-bold">{t('reports.drill_down.title')}</h2>

      {/* Breadcrumb: report -> record -> linked record, with a back button per level. */}
      <nav aria-label={t('reports.drill_down.breadcrumb')} className="flex flex-wrap items-center gap-1 text-sm" data-testid="reports-drill-crumbs">
        {crumbs.map((c, i) => (
          <span key={c.level} className="flex items-center gap-1">
            {i > 0 && <span aria-hidden>/</span>}
            <button type="button" className={`rounded px-1 ${i === crumbs.length - 1 ? 'font-bold' : 'text-link'}`} onClick={() => goTo(c.level)} data-testid={`reports-drill-crumb-${c.level}`}>{c.label}</button>
          </span>
        ))}
      </nav>

      {/* Active cross-filters, with a remove button per filter. */}
      <div className="space-y-2" data-testid="reports-drill-cross">
        <h3 className="text-sm font-bold">{t('reports.drill_down.active_filters')}</h3>
        {crossFilters.length ? (
          <ul className="flex flex-wrap gap-1">
            {crossFilters.map((f, i) => (
              <li key={`${f.field}:${f.op}:${i}`} className="flex items-center gap-1 rounded border border-line px-2 py-0.5 text-sm">
                <span>{labelOf(f.field)} {f.op} {String(f.value ?? '')}</span>
                <button type="button" className="btn px-1" aria-label={t('reports.drill_down.remove')} onClick={() => onCrossFiltersChange(removeCrossFilter(crossFilters, f.field, f.op))} data-testid={`reports-drill-cross-remove-${i}`}>×</button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-mute">{t('reports.drill_down.no_filters')}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <input className="input" value={setName} onChange={(e) => setSetName(e.target.value)} placeholder={t('reports.drill_down.set_name')} data-testid="reports-drill-set-name" />
          <button type="button" className="btn" disabled={!setName.trim() || !crossFilters.length} onClick={() => {
            const sets = [...(state.data?.saved_filter_sets ?? []), { name: setName.trim(), filters: crossFilters }];
            persist({ saved_filter_sets: sets });
            setSetName('');
            toast(t('reports.drill_down.saved'));
          }} data-testid="reports-drill-set-save">{t('reports.drill_down.save_set')}</button>
          {(state.data?.saved_filter_sets ?? []).map((s) => (
            <span key={s.name} className="flex items-center gap-1 rounded border border-line px-2 py-0.5 text-sm">
              <button type="button" className="text-link" onClick={() => onCrossFiltersChange(s.filters)} data-testid={`reports-drill-set-${s.name}`}>{s.name}</button>
              <button type="button" className="btn px-1" aria-label={t('reports.drill_down.remove')} onClick={() => persist({ saved_filter_sets: (state.data?.saved_filter_sets ?? []).filter((x) => x.name !== s.name) })} data-testid={`reports-drill-set-delete-${s.name}`}>×</button>
            </span>
          ))}
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer">{t('reports.drill_down.filterable')}</summary>
          <ul className="mt-1 space-y-0.5">
            {filterable.map((c) => (
              <li key={c.code}><label className="flex items-center gap-2">
                <input type="checkbox" checked={!off.includes(c.code)} onChange={() => {
                  const next = off.includes(c.code) ? off.filter((x) => x !== c.code) : [...off, c.code];
                  setOff(next);
                  persist({ cross_filter_off: next });
                }} data-testid={`reports-drill-off-${c.code}`} />{labelOf(c.code)}
              </label></li>
            ))}
          </ul>
        </details>
      </div>

      {current ? (
        <div className="space-y-3" data-testid="reports-drill-record">
          <RecordSummary kind={current.kind} id={current.id} registerKey={current.registerKey ?? null} />
          {openSummary.data?.site_id && trail.length < 2 && (
            <button type="button" className="btn" onClick={() => openEntity('site', openSummary.data!.site_id!, openSummary.data!.site_id!)} data-testid="reports-drill-open-site">{t('reports.drill_down.open_site')}</button>
          )}
          {openSummary.data?.task_id && trail.length < 2 && (
            <button type="button" className="btn" onClick={() => openEntity('task', openSummary.data!.task_id!, openSummary.data!.task_id!)} data-testid="reports-drill-open-task">{t('reports.drill_down.open_task')}</button>
          )}
          <h3 className="text-sm font-bold">{t('reports.drill_down.linked')}</h3>
          {current.kind === 'register' ? (
            registerLinks.data?.groups.length ? (
              <ul className="space-y-2 text-sm">
                {registerLinks.data.groups.map((g) => (
                  <li key={`${g.direction}:${g.register_key}:${g.field}`}>
                    <p className="font-semibold">{g.register_key} · {g.field} ({g.total})</p>
                    <ul className="space-y-0.5">
                      {g.items.map((it) => (
                        <li key={it.entity_id} className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate">{it.title} <span className="text-mute">({it.state})</span></span>
                          {trail.length < 2 && (
                            <button type="button" className="btn px-2" onClick={() => openRegister(it.entity_id, g.register_key, it.title)} data-testid={`reports-drill-open-${it.entity_id}`}>{t('reports.drill_down.open')}</button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-mute">{t('reports.drill_down.no_linked')}</p>
          ) : entityGroups ? (
            entityGroups.groups.length ? (
              <ul className="space-y-2 text-sm">
                {entityGroups.groups.map((g) => (
                  <li key={g.group}>
                    <p className="font-semibold">{g.group} ({g.count})</p>
                    <ul className="space-y-0.5">
                      {g.items.map((it) => <li key={it.id} className="truncate">{it.title} <span className="text-mute">({it.state})</span></li>)}
                    </ul>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-mute">{t('reports.drill_down.no_linked')}</p>
          ) : <p className="text-sm text-mute">{t('reports.drill_down.loading')}</p>}
          {trail.length >= 2 && <p className="text-xs text-mute">{t('reports.drill_down.depth_limit')}</p>}
        </div>
      ) : (
        <div className="space-y-3" data-testid="reports-drill-editor">
          <h3 className="text-sm font-bold">{t('reports.drill_down.query')}</h3>
          <div>
            <h4 className="mb-1 text-sm font-bold">{t('reports.drill_down.columns')}</h4>
            <ul className="flex max-h-40 flex-wrap gap-1 overflow-auto rounded border border-line p-2 text-sm">
              {allColumns.map((c) => (
                <li key={c.code}><label className="flex items-center gap-1 rounded border border-line px-2 py-0.5">
                  <input type="checkbox" checked={selCols.includes(c.code)} onChange={() => toggleCol(c.code)} data-testid={`reports-drill-col-${c.code}`} />{c.label}
                </label></li>
              ))}
            </ul>
          </div>
          <div className="space-y-1">
            <h4 className="text-sm font-bold">{t('reports.drill_down.filters')}</h4>
            {filters.map((f, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <select className="input" value={f.field} onChange={(e) => setFilter(i, { field: e.target.value })} aria-label={t('reports.drill_down.field')} data-testid={`reports-drill-filter-field-${i}`}>
                  {filterable.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
                </select>
                <select className="input" value={f.op} onChange={(e) => setFilter(i, { op: e.target.value as DrillFilter['op'] })} aria-label={t('reports.drill_down.operator')} data-testid={`reports-drill-filter-op-${i}`}>
                  {(['=', '!=', '<', '<=', '>', '>=', 'contains', 'in', 'is_empty', 'is_not_empty'] as const).map((op) => <option key={op} value={op}>{op}</option>)}
                </select>
                {f.op !== 'is_empty' && f.op !== 'is_not_empty' && (
                  <input className="input" value={typeof f.value === 'string' ? f.value : f.value === undefined ? '' : String(f.value)} onChange={(e) => setFilter(i, { value: f.op === 'in' ? e.target.value.split(',').map((x) => parseValue(x)).filter((x) => x !== '') : parseValue(e.target.value) })} placeholder={f.op === 'in' ? t('reports.drill_down.in_hint') : t('reports.drill_down.value')} data-testid={`reports-drill-filter-value-${i}`} />
                )}
                <button type="button" className="btn px-2" aria-label={t('reports.drill_down.remove')} onClick={() => setFilters((fs) => fs.filter((_, j) => j !== i))} data-testid={`reports-drill-filter-remove-${i}`}>×</button>
              </div>
            ))}
            <button type="button" className="btn" disabled={!filterable.length} onClick={() => setFilters((fs) => [...fs, { field: filterable[0]!.code, op: '=', value: '' }])} data-testid="reports-drill-filter-add">{t('reports.drill_down.add_filter')}</button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1 text-sm">{t('reports.drill_down.sort')}
              <select className="input" value={sortField} onChange={(e) => setSortField(e.target.value)} data-testid="reports-drill-sort">
                <option value="">{t('reports.drill_down.no_sort')}</option>
                {selCols.filter((c) => !c.startsWith('calc:')).map((c) => <option key={c} value={c}>{labelOf(c)}</option>)}
              </select>
            </label>
            <select className="input" value={sortDir} onChange={(e) => setSortDir(e.target.value as 'asc' | 'desc')} aria-label={t('reports.drill_down.sort_dir')} data-testid="reports-drill-sort-dir">
              <option value="asc">{t('reports.drill_down.asc')}</option>
              <option value="desc">{t('reports.drill_down.desc')}</option>
            </select>
            <label className="flex items-center gap-1 text-sm">{t('reports.drill_down.limit')}
              <input className="input w-20" type="number" min={1} max={500} value={limit} onChange={(e) => setLimit(Number(e.target.value) || DRILL_ROW_LIMIT_DEFAULT)} data-testid="reports-drill-limit" />
            </label>
          </div>
          <p className="text-xs text-mute">{t('reports.drill_down.preview_note')}</p>
          {err && <p className="text-sm text-bad" role="alert" data-testid="reports-drill-error">{err}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" disabled={!selCols.length || run.isPending} onClick={doRun} data-testid="reports-drill-run">{t('reports.drill_down.run')}</button>
            <input className="input" value={queryName} onChange={(e) => setQueryName(e.target.value)} placeholder={t('reports.drill_down.query_name')} data-testid="reports-drill-query-name" />
            <button type="button" className="btn" disabled={!queryName.trim() || !selCols.length} onClick={doSaveQuery} data-testid="reports-drill-query-save">{t('reports.drill_down.save_query')}</button>
          </div>
          {(queries.data?.length ?? 0) > 0 && (
            <ul className="space-y-1 text-sm" data-testid="reports-drill-queries">
              {queries.data!.map((q) => (
                <li key={q.id} className="flex items-center gap-2">
                  <button type="button" className="text-link" onClick={() => loadQuery(q)} data-testid={`reports-drill-query-${q.id}`}>{q.name}</button>
                  <button type="button" className="btn px-2" onClick={() => deleteQuery.mutate({ id: q.id, report_id: reportId }, { onError: fail })} data-testid={`reports-drill-query-delete-${q.id}`}>{t('reports.drill_down.delete')}</button>
                </li>
              ))}
            </ul>
          )}
          {run.data && (
            <div className="space-y-2" data-testid="reports-drill-results">
              <h4 className="text-sm font-bold">{t('reports.drill_down.results')} ({run.data.count}{run.data.truncated ? '+' : ''})</h4>
              {run.data.truncated && <p className="text-xs text-mute">{t('reports.drill_down.truncated')}</p>}
              {run.data.rows.length ? (
                <div className="overflow-auto rounded border border-line">
                  <table className="w-full text-sm">
                    <thead><tr>{run.data.columns.map((c) => <th key={c} className="px-2 py-1 text-start">{labelOf(c)}</th>)}<th><span className="sr-only">{t('reports.drill_down.open')}</span></th></tr></thead>
                    <tbody>
                      {run.data.rows.map((row) => (
                        <tr key={row.entity_id} className="border-t border-line" onMouseEnter={() => setHover({ kind: 'register', id: row.entity_id, registerKey: run.data.register_key })} onContextMenu={(e) => { e.preventDefault(); setHover({ kind: 'register', id: row.entity_id, registerKey: run.data.register_key }); }}>
                          {run.data.columns.map((c) => (
                            <td key={c} className="px-2 py-1">
                              {c.startsWith('calc:') || off.includes(c) ? String(row.values[c] ?? '') : (
                                <button type="button" className="text-link" title={t('reports.drill_down.click_value')} onClick={() => clickValue(c, row.values[c])} data-testid={`reports-drill-value-${row.entity_id}-${c}`}>{String(row.values[c] ?? '')}</button>
                              )}
                            </td>
                          ))}
                          <td className="px-2 py-1"><button type="button" className="btn px-2" onClick={() => openRegister(row.entity_id, run.data.register_key, rowLabel(row.values))} data-testid={`reports-drill-row-${row.entity_id}`}>{t('reports.drill_down.open')}</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : <p className="text-sm text-mute">{t('reports.drill_down.no_results')}</p>}
              {hover && (
                <div className="relative" data-testid="reports-drill-hover">
                  <button type="button" className="btn absolute end-0 top-0 px-2" onClick={() => setHover(null)} aria-label={t('reports.drill_down.remove')}>×</button>
                  <RecordSummary kind={hover.kind} id={hover.id} registerKey={hover.registerKey ?? null} />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
