/** ENG-11: critical path and slack of a site's tasks, from the dates the task grid already returns (calendar days, read-only). Pure, no I/O. */
export interface CpNode { code: string; start?: string | null; end?: string | null }
export interface CpEdge { from: string; to: string }
export interface CpTask { code: string; start: number; end: number; slack: number; critical: boolean }
export interface CpConflict { from: string; to: string }
export interface CpResult { tasks: Record<string, CpTask>; conflicts: CpConflict[]; projectEnd: number | null; criticalCodes: string[]; hasCycle: boolean }

/** The working days from day `a` (excluded) to day `b` (included); the weekend is Friday and Saturday. Both are UTC day numbers. */
export const workingDaysBetween = (a: number, b: number): number => {
  if (b <= a) return 0;
  let n = 0;
  for (let d = a + 1; d <= b; d++) {
    const wd = new Date(d * 86_400_000).getUTCDay();
    if (wd !== 5 && wd !== 6) n++;
  }
  return n;
};

export const isoDay = (d?: string | null): number | null => {
  if (!d) return null;
  const t = Date.parse(`${d.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(t) ? null : Math.floor(t / 86_400_000);
};

export function criticalPath(nodes: CpNode[], edges: CpEdge[]): CpResult {
  // a task with no end date has no bar and takes no part in a path; its edges are ignored
  const ends = new Map<string, number>();
  const given = new Map<string, number | null>();
  for (const n of nodes) { const e = isoDay(n.end); if (e !== null) { ends.set(n.code, e); given.set(n.code, isoDay(n.start)); } }
  const es = edges.filter((e) => e.from !== e.to && ends.has(e.from) && ends.has(e.to));
  const preds = new Map<string, string[]>(); const succs = new Map<string, string[]>();
  for (const c of ends.keys()) { preds.set(c, []); succs.set(c, []); }
  for (const e of es) { preds.get(e.to)!.push(e.from); succs.get(e.from)!.push(e.to); }

  // topological order (Kahn); anything left is on a cycle and gets no analysis
  const indeg = new Map([...preds].map(([c, p]) => [c, p.length] as const));
  const order: string[] = [];
  const queue = [...indeg].filter(([, d]) => d === 0).map(([c]) => c).sort();
  while (queue.length) {
    const c = queue.shift()!; order.push(c);
    for (const s of succs.get(c)!) { const d = indeg.get(s)! - 1; indeg.set(s, d); if (d === 0) queue.push(s); }
  }
  const hasCycle = order.length < ends.size;
  if (hasCycle) return { tasks: {}, conflicts: [], projectEnd: null, criticalCodes: [], hasCycle: true };

  // bar start: its own start, else the latest end of its predecessors, else its end; never after its end
  const start = new Map<string, number>(); const conflicts: CpConflict[] = []; const ok = new Set<string>();
  for (const c of order) {
    const end = ends.get(c)!; const ps = preds.get(c)!;
    const latest = ps.length ? Math.max(...ps.map((p) => ends.get(p)!)) : null;
    const s = Math.min(given.get(c) ?? latest ?? end, end);
    start.set(c, s);
    for (const p of ps) { if (ends.get(p)! > s) conflicts.push({ from: p, to: c }); else ok.add(`${p}>${c}`); }
  }
  const projectEnd = ends.size ? Math.max(...ends.values()) : null;
  // backward pass over the edges without a date conflict
  const lf = new Map<string, number>();
  for (const c of [...order].reverse()) {
    const next = succs.get(c)!.filter((s) => ok.has(`${c}>${s}`));
    lf.set(c, next.length ? Math.min(...next.map((s) => lf.get(s)! - (ends.get(s)! - start.get(s)!))) : projectEnd!);
  }
  const tasks: Record<string, CpTask> = {};
  for (const c of order) {
    // item 28: slack is counted in working days (the weekend is Friday and Saturday), like the SLA clocks
    const slack = workingDaysBetween(ends.get(c)!, Math.max(lf.get(c)!, ends.get(c)!));
    tasks[c] = { code: c, start: start.get(c)!, end: ends.get(c)!, slack, critical: slack === 0 };
  }
  return { tasks, conflicts, projectEnd, criticalCodes: order.filter((c) => tasks[c]!.critical), hasCycle: false };
}

/**
 * Item 28 (2026-12-01): roll the task graph up to stages, so the Timeline and the Network layouts read the real dependencies instead of
 * "every stage waits for the one before it". An edge between two tasks of different stages becomes one stage edge; duplicates and
 * self-loops drop out. The original order of first appearance is kept, so the drawing is stable.
 */
export function rollUpStageEdges(taskEdges: CpEdge[], stageOf: (task: string) => string | null): CpEdge[] {
  const seen = new Set<string>();
  const out: CpEdge[] = [];
  for (const e of taskEdges) {
    const a = stageOf(e.from); const b = stageOf(e.to);
    if (a === null || b === null || a === b) continue;
    const k = `${a}>${b}`;
    if (!seen.has(k)) { seen.add(k); out.push({ from: a, to: b }); }
  }
  return out;
}

/**
 * The critical stages of the rolled-up graph: a stage is critical when two critical tasks of different stages follow each other on the
 * critical path and the edge between them survives the roll-up — both its stages are then on the longest chain. Pure, no I/O.
 */
export function criticalStages(taskEdges: CpEdge[], stageOf: (task: string) => string | null, cp: CpResult): Set<string> {
  const crit = new Set<string>();
  if (cp.hasCycle) return crit;
  const isCrit = (c: string) => cp.tasks[c]?.critical === true;
  for (const e of taskEdges) {
    if (!isCrit(e.from) || !isCrit(e.to)) continue;
    const a = stageOf(e.from); const b = stageOf(e.to);
    if (a === null || b === null || a === b) continue;
    if (cp.tasks[e.from]!.end > cp.tasks[e.to]!.end) continue;
    crit.add(a); crit.add(b);
  }
  return crit;
}

export interface TaskGridTask {
  task_code: string;
  name_en: string;
  name_ar?: string | null;
  state: string;
  planned_date?: string | null;
  actual_date?: string | null;
  sla?: { start_date?: string | null; due_date?: string | null } | null;
}
export interface TaskGridStage { code: string; name_en: string; name_ar?: string | null; tasks: TaskGridTask[] }
export interface TaskGraph {
  stageOf: (task: string) => string | null;
  nodes: CpNode[];
  cp: CpResult;
  stageEdges: CpEdge[];
  criticalStageSet: Set<string>;
}

/**
 * Item 28, the grouping consolidation: the ONE grouping mechanism of the site timeline. Every layout (Timeline, Network, Tasks) groups
 * and orders by the task grid's stages and reads the same graph - nodes from the tasks, edges from the workflow's task_predecessors,
 * the stage graph rolled up from them, the critical path and the critical stages. Pure, no I/O.
 */
export function taskGraph(stages: TaskGridStage[], edges: CpEdge[]): TaskGraph {
  const map = new Map<string, string>();
  const nodes: CpNode[] = [];
  for (const st of stages) {
    for (const x of st.tasks) {
      if (x.state === 'na' || x.state === 'skipped') continue; // the graph reads the live tasks, like the task-edges endpoint
      map.set(x.task_code, st.code);
      nodes.push({ code: x.task_code, start: x.sla?.start_date ?? null, end: x.actual_date ?? x.planned_date ?? x.sla?.due_date ?? null });
    }
  }
  const stageOf = (c: string) => map.get(c) ?? null;
  const cp = criticalPath(nodes, edges);
  return { stageOf, nodes, cp, stageEdges: rollUpStageEdges(edges, stageOf), criticalStageSet: criticalStages(edges, stageOf, cp) };
}
