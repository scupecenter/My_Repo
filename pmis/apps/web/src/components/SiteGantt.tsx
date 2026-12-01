import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { components } from '@/api/schema';
import { useSiteTaskEdges, useSiteTasks } from '@/api/sites';
import { criticalPath, criticalStages, rollUpStageEdges, type CpNode } from '@/lib/criticalPath';
import { buildGantt, pos, rowDay, type GanttDep, type GanttModel } from '@/lib/gantt';
import { SiteNetwork } from './SiteNetwork';
import { SiteRecordLines } from './SiteRecordLines';
import { SiteTaskGantt } from './SiteTaskGantt';

type SiteDetail = components['schemas']['SiteDetail'];

/** Read-only timeline of the stages: baseline (hollow), planned (outline) and actual (filled) dates, the dependency between each stage and the one it waits for, and a line for today. No editing: a date changes only through the existing change and approval flow. */
interface Rolled { edges: { from: string; to: string }[]; crit: Set<string> }

export function SiteGantt(props: { site: SiteDetail; today?: string; tasks?: { critical: boolean }; recordLines?: boolean }) {
  // The task queries need the app query client, so they run only in the child, only when the task Gantt is on.
  return props.tasks ? <SiteGanttWithTasks {...props} tasks={props.tasks} /> : <SiteGanttBody {...props} rolled={null} />;
}

/** Item 28: with the task Gantt on, the stage graph is the task graph rolled up to stages (not "each stage waits for the one before
 * it"), so the Timeline and the Network layouts agree with the Tasks layout; the critical stages come from the same critical path. */
function SiteGanttWithTasks({ site, today, tasks, recordLines }: { site: SiteDetail; today?: string; tasks: { critical: boolean }; recordLines?: boolean }) {
  const edgesQ = useSiteTaskEdges(site.id, true);
  const grid = useSiteTasks(site.id, null, true);
  const rolled: Rolled | null = useMemo(() => {
    if (!grid.data || !edgesQ.data) return null;
    const stageOf = new Map<string, string>();
    const nodes: CpNode[] = [];
    for (const st of grid.data.stages ?? []) {
      for (const x of st.tasks) {
        stageOf.set(x.task_code, st.code);
        nodes.push({ code: x.task_code, start: x.sla?.start_date ?? null, end: x.actual_date ?? x.planned_date ?? x.sla?.due_date ?? null });
      }
    }
    const of = (c: string) => stageOf.get(c) ?? null;
    return { edges: rollUpStageEdges(edgesQ.data.edges, of), crit: criticalStages(edgesQ.data.edges, of, criticalPath(nodes, edgesQ.data.edges)) };
  }, [grid.data, edgesQ.data]);
  return <SiteGanttBody site={site} today={today} tasks={tasks} rolled={rolled} recordLines={recordLines} />;
}

function SiteGanttBody({ site, today, tasks, rolled, recordLines }: { site: SiteDetail; today?: string; tasks?: { critical: boolean }; rolled: Rolled | null; recordLines?: boolean }) {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<'timeline' | 'network' | 'tasks'>('timeline'); // C-092: the layout choice of the card
  const built = buildGantt(site.pipeline, today ?? new Date().toISOString().slice(0, 10));
  const m: GanttModel | null = useMemo(() => {
    if (!built) return null;
    if (!rolled) return built;
    const byCode = new Map(built.rows.map((r) => [r.code, r]));
    const deps = rolled.edges.map((e): GanttDep | null => {
      const a = byCode.get(e.from); const b = byCode.get(e.to);
      const fa = a ? rowDay(a) : null; const fb = b ? rowDay(b) : null;
      return fa !== null && fb !== null ? { from: e.from, to: e.to, fromDay: fa, toDay: fb, conflict: fb < fa } : null;
    }).filter((d): d is GanttDep => d !== null);
    return { ...built, deps };
  }, [built, rolled]);
  if (!m) return null;
  const nm = (n: { name_en: string; name_ar?: string | null }) => (i18n.language === 'ar' && n.name_ar) || n.name_en;
  const dot = (d: number | null, cls: string, label: string) => d === null ? null : (
    <span key={label} title={label} className={`absolute top-1/2 z-10 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ${cls}`} style={{ left: `${pos(m, d)}%` }} />
  );
  const conflicts = m.deps.filter((d) => d.conflict).length;
  const depOf = (code: string) => m.deps.find((d) => d.to === code);
  return (
    <details className="card my-3 p-3" data-testid="site-gantt">
      <summary className="cursor-pointer text-sm font-semibold">
        {t('gantt.title')}
        {conflicts > 0 && <span className="ms-2 rounded bg-late/10 px-1.5 py-0.5 text-xs font-normal text-late" data-testid="gantt-conflicts">{t('gantt.conflicts', { count: conflicts })}</span>}
      </summary>
      <div className="my-2 flex gap-2" role="group" aria-label={t('gantt.view')}>
        {((tasks ? ['timeline', 'network', 'tasks'] : ['timeline', 'network']) as ('timeline' | 'network' | 'tasks')[]).map((v) => (
          <button key={v} type="button" className="btn" aria-pressed={view === v} data-testid={`gantt-view-${v}`} onClick={() => setView(v)}>{t(`gantt.view_${v}`)}</button>
        ))}
      </div>
      {view === 'network' && <SiteNetwork model={m} critical={rolled?.crit} />}
      {view === 'tasks' && tasks && <SiteTaskGantt siteId={site.id} canCritical={tasks.critical} today={today ?? new Date().toISOString().slice(0, 10)} />}
      {view !== 'tasks' && <p className="mb-2 mt-1 text-xs text-mute">{view === 'network' ? t('gantt.network_legend') : t('gantt.legend')}</p>}
      {view === 'timeline' && (
      <div className="relative">
        <ul className="space-y-1">
          {m.rows.map((r) => {
            const dep = depOf(r.code);
            const lo = dep ? Math.min(pos(m, dep.fromDay), pos(m, dep.toDay)) : 0;
            const hi = dep ? Math.max(pos(m, dep.fromDay), pos(m, dep.toDay)) : 0;
            return (
              <li key={r.code} data-ctx data-ctx-value={nm(r.node)} className="flex items-center gap-2 text-sm" data-testid={`gantt-row-${r.code}`}>
                <span className="w-40 shrink-0 truncate">{nm(r.node)}</span>
                <span className="relative h-5 flex-1 rounded bg-card2" dir="ltr">
                  {dep && (
                    <span
                      data-testid={`gantt-dep-${r.code}`}
                      data-conflict={dep.conflict ? 'true' : 'false'}
                      title={dep.conflict ? t('gantt.dep_conflict') : t('gantt.dep_ok')}
                      className={`absolute top-1/2 h-0.5 -translate-y-1/2 ${dep.conflict ? 'bg-late' : 'bg-accent/40'}`}
                      style={{ left: `${lo}%`, width: `${hi - lo}%` }}
                    />
                  )}
                  {dot(r.baseline, 'border-2 border-mute bg-card', t('gantt.baseline'))}
                  {dot(r.planned, 'border-2 border-accent bg-card', t('gantt.planned'))}
                  {dot(r.actual, 'bg-accent', t('gantt.actual'))}
                </span>
              </li>
            );
          })}
        </ul>
        {m.today !== null && (
          <div className="pointer-events-none absolute inset-y-0 end-0 start-[10.5rem]" aria-hidden="true">
            <span data-testid="gantt-today" title={t('gantt.today')} className="absolute inset-y-0 w-px bg-late" style={{ left: `${pos(m, m.today)}%` }}>
              <span className="absolute -top-4 -translate-x-1/2 rounded bg-late px-1 text-[10px] leading-4 text-white">{t('gantt.today')}</span>
            </span>
          </div>
        )}
      </div>
      )}
      {recordLines && view !== 'network' && <SiteRecordLines siteId={site.id} />}
    </details>
  );
}
