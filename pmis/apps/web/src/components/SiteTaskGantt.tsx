import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useSiteTaskEdges, useSiteTasks } from '@/api/sites';
import { criticalPath, isoDay, type CpNode } from '@/lib/criticalPath';

const ROW = 28; // px: every row (stage heading or task) has the same height so the dependency lines can be placed by row index

interface Row { kind: 'stage' | 'task'; key: string; label: string; code?: string; state?: string }

/**
 * ENG-11: the task layout of the site Gantt. One row per task grouped by stage, a bar from its start to its end, a dependency line from each
 * predecessor to the task that waits for it (red when the task starts before the predecessor ends), the today line, and, when the setting allows
 * it, a Critical path switch that marks the longest chain and shows the slack of every task. Read only: dates change through the normal change flow.
 */
export function SiteTaskGantt({ siteId, canCritical, today }: { siteId: string; canCritical: boolean; today: string }) {
  const { t, i18n } = useTranslation();
  const grid = useSiteTasks(siteId, null, true);
  const edgesQ = useSiteTaskEdges(siteId, true);
  const [crit, setCrit] = useState(false);
  const model = useMemo(() => {
    const rows: Row[] = []; const nodes: CpNode[] = []; const names = new Map<string, string>(); const slaDue = new Map<string, number>();
    for (const st of grid.data?.stages ?? []) {
      const live = st.tasks.filter((x) => x.state !== 'na' && x.state !== 'skipped');
      if (!live.length) continue;
      rows.push({ kind: 'stage', key: `s-${st.code}`, label: (i18n.language === 'ar' && st.name_ar) || st.name_en });
      for (const x of live) {
        const label = (i18n.language === 'ar' && x.name_ar) || x.name_en;
        rows.push({ kind: 'task', key: x.task_code, label: `${x.task_code} ${label}`, code: x.task_code, state: x.state });
        names.set(x.task_code, label);
        nodes.push({ code: x.task_code, start: x.sla?.start_date ?? null, end: x.actual_date ?? x.planned_date ?? x.sla?.due_date ?? null });
        const due = isoDay(x.sla?.due_date);
        if (due !== null) slaDue.set(x.task_code, due);
      }
    }
    // Item 28: a task bar links to the register record it reads from (register_fields[].source, contract 0.4.9), when that record exists.
    const links = new Map<string, string>();
    for (const st of grid.data?.stages ?? []) {
      for (const x of st.tasks) {
        const src = (x.register_fields ?? []).find((f) => f.source?.record_id)?.source;
        if (src?.record_id) links.set(x.task_code, `/registers/${src.register_key}?record=${src.record_id}`);
      }
    }
    const cp = criticalPath(nodes, edgesQ.data?.edges ?? []);
    const days = Object.values(cp.tasks).flatMap((x) => [x.start, x.end]);
    days.push(...slaDue.values());
    const td = isoDay(today);
    if (td !== null && days.length) days.push(td);
    const min = days.length ? Math.min(...days) : 0; const max = days.length ? Math.max(...days) : 1;
    return { rows, cp, min, max, today: td, links, slaDue };
  }, [grid.data, edgesQ.data, i18n.language, today]);
  if (grid.isError || edgesQ.isError) return <p role="alert" className="text-sm text-lateInk" data-testid="tgantt-error">{t('tgantt.error')}</p>;
  if (!grid.data || !edgesQ.data) return <p className="text-sm text-mute">{t('common.loading')}</p>;
  const { rows, cp, min, max, links, slaDue } = model;
  if (!Object.keys(cp.tasks).length) return <p className="text-sm text-mute" data-testid="tgantt-empty">{cp.hasCycle ? t('tgantt.cycle') : t('tgantt.empty')}</p>;
  const x = (d: number) => `${((d - min) / Math.max(max - min, 1)) * 100}%`;
  const rowOf = new Map(rows.map((r, i) => [r.code ?? '', i] as const));
  const bad = new Set(cp.conflicts.map((c) => `${c.from}>${c.to}`));
  const edges = (edgesQ.data.edges).filter((e) => cp.tasks[e.from] && cp.tasks[e.to]);
  const mid = (i: number) => i * ROW + ROW / 2;
  return (
    <div data-testid="site-task-gantt">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {canCritical && (
          <button type="button" className="btn" aria-pressed={crit} data-testid="tgantt-critical" title={t('tgantt.critical_hint')} onClick={() => setCrit((c) => !c)}>{t('tgantt.critical')}</button>
        )}
        {cp.conflicts.length > 0 && <span className="rounded bg-late/10 px-1.5 py-0.5 text-xs text-late" data-testid="tgantt-conflicts">{t('gantt.conflicts', { count: cp.conflicts.length })}</span>}
        {crit && <span className="text-xs text-mute" data-testid="tgantt-critical-note">{t('tgantt.critical_note', { count: cp.criticalCodes.length })}</span>}
      </div>
      <p className="mb-2 text-xs text-mute">{t('tgantt.legend')}</p>
      <div className="overflow-x-auto">
        <div className="relative min-w-[40rem]" style={{ height: rows.length * ROW }}>
          <ul>
            {rows.map((r) => {
              if (r.kind === 'stage') return <li key={r.key} className="flex items-center text-xs font-semibold text-mute" style={{ height: ROW }}><span className="sticky start-0 bg-card pe-2">{r.label}</span></li>;
              const c = cp.tasks[r.code!];
              const on = crit && c?.critical;
              return (
                <li key={r.key} data-ctx data-ctx-value={r.label} data-testid={`tgantt-row-${r.code}`} className="flex items-center gap-2 text-sm" style={{ height: ROW }}>
                  <span className="sticky start-0 z-20 w-40 shrink-0 truncate bg-card" title={r.label}>
                    {links.get(r.code!) ? <Link className="text-accentText underline" data-testid={`tgantt-src-${r.code}`} to={links.get(r.code!)!}>{r.label}</Link> : r.label}
                  </span>
                  <span className="relative h-5 flex-1 rounded bg-card2" dir="ltr">
                    {c && slaDue.get(r.code!) !== undefined && slaDue.get(r.code!)! > c.start && (
                      <span
                        data-testid={`tgantt-sla-${r.code}`} title={t('tgantt.sla_hint')} aria-hidden="true"
                        className="absolute top-1 h-3 rounded-sm border border-dashed border-mute"
                        style={{ left: x(c.start), width: `max(${((slaDue.get(r.code!)! - c.start) / Math.max(max - min, 1)) * 100}%, 6px)` }}
                      />
                    )}
                    {c && (
                      <span
                        data-testid={`tgantt-bar-${r.code}`} data-critical={c.critical ? 'true' : 'false'} data-slack={c.slack} data-state={r.state}
                        title={`${r.label}: ${new Date(c.start * 86_400_000).toISOString().slice(0, 10)} - ${new Date(c.end * 86_400_000).toISOString().slice(0, 10)}${crit ? `, ${t('tgantt.slack', { count: c.slack })}` : ''}`}
                        className={`absolute top-1 h-3 rounded-sm border ${on ? 'border-late bg-late' : r.state === 'approved' ? 'border-accent bg-accent' : 'border-accent bg-accent/30'}`}
                        style={{ left: x(c.start), width: `max(${((c.end - c.start) / Math.max(max - min, 1)) * 100}%, 6px)` }}
                      />
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          <svg className="pointer-events-none absolute inset-y-0 end-0 start-[10.5rem]" style={{ width: 'calc(100% - 10.5rem)', height: rows.length * ROW, direction: 'ltr' }} aria-hidden="true">
            {edges.map((e) => {
              const a = cp.tasks[e.from]!, b = cp.tasks[e.to]!;
              const conflict = bad.has(`${e.from}>${e.to}`);
              const crt = crit && a.critical && b.critical && a.end === b.start;
              return (
                <polyline key={`${e.from}-${e.to}`} data-testid={`tgantt-dep-${e.from}-${e.to}`} data-conflict={conflict ? 'true' : 'false'} fill="none" strokeWidth={crt ? 2 : 1}
                  className={conflict || crt ? 'stroke-late' : 'stroke-mute'}
                  points={`${x(a.end)},${mid(rowOf.get(e.from)!)} ${x(b.start)},${mid(rowOf.get(e.from)!)} ${x(b.start)},${mid(rowOf.get(e.to)!)}`} />
              );
            })}
          </svg>
          {model.today !== null && (
            <div className="pointer-events-none absolute inset-y-0 end-0 start-[10.5rem]" aria-hidden="true">
              <span data-testid="tgantt-today" title={t('gantt.today')} className="absolute inset-y-0 w-px bg-late" style={{ left: x(model.today) }} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
