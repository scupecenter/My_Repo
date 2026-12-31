// FEAT-24: schedule exchange and schedule quality check. Pure rules:
// MS Project XML (MSPDI) and Primavera XER import/export over the same
// task shape, quality checks (missing logic, open ends, negative float,
// long tasks, hard dates, late unfinished tasks) with a score, and a
// contractor-versus-internal plan comparison.

export interface ScheduleTask {
  externalId: string; name: string;
  start: string | null; finish: string | null;
  durationDays: number; predecessors: string[];
  constraintKind: string | null; isMilestone: boolean;
  percentComplete: number;
}

export interface QualityFinding {
  kind: 'missing_logic' | 'open_end' | 'negative_float' | 'long_task'
    | 'hard_date' | 'late_unfinished';
  externalId: string; detail: string;
}

function tag(block: string, name: string): string | null {
  const m = block.match(new RegExp(`<${name}>([^<]*)</${name}>`));
  return m ? m[1]!.trim() : null;
}

function isoDate(value: string | null): string | null {
  if (!value) return null;
  const m = value.match(/(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`)
    - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

export function parseMspdi(xml: string): ScheduleTask[] {
  const tasks: ScheduleTask[] = [];
  for (const block of xml.match(/<Task>[\s\S]*?<\/Task>/g) ?? []) {
    const uid = tag(block, 'UID');
    const name = tag(block, 'Name');
    if (!uid || uid === '0' || !name) continue;
    const start = isoDate(tag(block, 'Start'));
    const finish = isoDate(tag(block, 'Finish'));
    const duration = tag(block, 'Duration');
    const hours = duration?.match(/PT(\d+(?:\.\d+)?)H/);
    const durationDays = hours
      ? Math.max(0, Math.round(Number(hours[1]) / 8))
      : start && finish ? Math.max(0, daysBetween(start, finish)) : 0;
    const predecessors = [...block.matchAll(
      /<PredecessorUID>(\d+)<\/PredecessorUID>/g)].map((m) => m[1]!);
    const constraint = tag(block, 'ConstraintType');
    tasks.push({
      externalId: uid, name, start, finish, durationDays, predecessors,
      constraintKind: constraint && constraint !== '0' ? constraint : null,
      isMilestone: tag(block, 'Milestone') === '1' || durationDays === 0,
      percentComplete: Number(tag(block, 'PercentComplete') ?? 0),
    });
  }
  return tasks;
}

export function parseXer(text: string): ScheduleTask[] {
  const tables = new Map<string, Array<Record<string, string>>>();
  let table = '';
  let fields: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split('\t');
    if (cells[0] === '%T') { table = cells[1] ?? ''; fields = []; }
    else if (cells[0] === '%F') fields = cells.slice(1);
    else if (cells[0] === '%R' && table) {
      const row: Record<string, string> = {};
      fields.forEach((f, i) => { row[f] = cells[i + 1] ?? ''; });
      const rows = tables.get(table) ?? [];
      rows.push(row);
      tables.set(table, rows);
    }
  }
  const preds = new Map<string, string[]>();
  for (const row of tables.get('TASKPRED') ?? []) {
    const list = preds.get(row.task_id ?? '') ?? [];
    if (row.pred_task_id) list.push(row.pred_task_id);
    preds.set(row.task_id ?? '', list);
  }
  return (tables.get('TASK') ?? []).map((row) => {
    const start = isoDate(row.target_start_date || row.act_start_date || null);
    const finish = isoDate(row.target_end_date || row.act_end_date || null);
    const durationDays = row.target_drtn_hr_cnt
      ? Math.max(0, Math.round(Number(row.target_drtn_hr_cnt) / 8))
      : start && finish ? Math.max(0, daysBetween(start, finish)) : 0;
    return {
      externalId: row.task_id ?? '', name: row.task_name ?? '',
      start, finish, durationDays,
      predecessors: preds.get(row.task_id ?? '') ?? [],
      constraintKind: row.cstr_type && row.cstr_type !== '' ? row.cstr_type : null,
      isMilestone: (row.task_type ?? '').includes('Mile') || durationDays === 0,
      percentComplete: Number(row.phys_complete_pct ?? 0),
    };
  }).filter((t) => t.externalId !== '' && t.name !== '');
}

function esc(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function exportMspdi(tasks: ScheduleTask[]): string {
  const body = tasks.map((t) => [
    '  <Task>',
    `    <UID>${esc(t.externalId)}</UID>`,
    `    <Name>${esc(t.name)}</Name>`,
    t.start ? `    <Start>${t.start}T08:00:00</Start>` : '',
    t.finish ? `    <Finish>${t.finish}T17:00:00</Finish>` : '',
    `    <Duration>PT${t.durationDays * 8}H0M0S</Duration>`,
    `    <Milestone>${t.isMilestone ? 1 : 0}</Milestone>`,
    `    <PercentComplete>${t.percentComplete}</PercentComplete>`,
    t.constraintKind ? `    <ConstraintType>${esc(t.constraintKind)}</ConstraintType>` : '',
    ...t.predecessors.map((p) => [
      '    <PredecessorLink>',
      `      <PredecessorUID>${esc(p)}</PredecessorUID>`,
      '      <Type>1</Type>',
      '    </PredecessorLink>',
    ].join('\n')),
    '  </Task>',
  ].filter(Boolean).join('\n')).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Project>\n${body}\n</Project>\n`;
}

export function exportXer(tasks: ScheduleTask[]): string {
  const lines = [
    'ERMHDR\t19.12\t2026-12-31\tProject\tadmin',
    '%T\tTASK',
    ['%F', 'task_id', 'task_name', 'target_start_date', 'target_end_date',
      'target_drtn_hr_cnt', 'task_type', 'phys_complete_pct', 'cstr_type'].join('\t'),
    ...tasks.map((t) => ['%R', t.externalId, t.name.replace(/\t/g, ' '),
      t.start ? `${t.start} 08:00` : '', t.finish ? `${t.finish} 17:00` : '',
      String(t.durationDays * 8), t.isMilestone ? 'TT_Mile' : 'TT_Task',
      String(t.percentComplete), t.constraintKind ?? ''].join('\t')),
    '%T\tTASKPRED',
    ['%F', 'task_id', 'pred_task_id', 'pred_type'].join('\t'),
    ...tasks.flatMap((t) => t.predecessors.map(
      (p) => ['%R', t.externalId, p, 'PR_FS'].join('\t'))),
    '%E',
  ];
  return `${lines.join('\n')}\n`;
}

/** CPM float per task: latest finish minus earliest finish, in days. */
export function totalFloat(tasks: ScheduleTask[]): Map<string, number> {
  const byId = new Map(tasks.map((t) => [t.externalId, t]));
  const successors = new Map<string, string[]>();
  for (const t of tasks) {
    for (const p of t.predecessors) {
      const list = successors.get(p) ?? [];
      list.push(t.externalId);
      successors.set(p, list);
    }
  }
  const earliestFinish = new Map<string, number>();
  const visit = (id: string, seen: Set<string>): number => {
    if (earliestFinish.has(id)) return earliestFinish.get(id)!;
    if (seen.has(id)) return 0;
    seen.add(id);
    const task = byId.get(id);
    if (!task) return 0;
    const start = task.predecessors.length === 0 ? 0
      : Math.max(...task.predecessors.map((p) => visit(p, seen)));
    const finish = start + task.durationDays;
    earliestFinish.set(id, finish);
    return finish;
  };
  for (const t of tasks) visit(t.externalId, new Set());
  const projectFinish = Math.max(0, ...earliestFinish.values());
  const latestFinish = new Map<string, number>();
  const back = (id: string, seen: Set<string>): number => {
    if (latestFinish.has(id)) return latestFinish.get(id)!;
    if (seen.has(id)) return projectFinish;
    seen.add(id);
    const succ = successors.get(id) ?? [];
    const finish = succ.length === 0 ? projectFinish
      : Math.min(...succ.map((s) => back(s, seen) - (byId.get(s)?.durationDays ?? 0)));
    latestFinish.set(id, finish);
    return finish;
  };
  const floats = new Map<string, number>();
  for (const t of tasks) {
    floats.set(t.externalId, back(t.externalId, new Set())
      - (earliestFinish.get(t.externalId) ?? 0));
  }
  return floats;
}

export function scheduleQuality(
  tasks: ScheduleTask[], today: string, longTaskDays = 44,
): { score: number; findings: QualityFinding[] } {
  const findings: QualityFinding[] = [];
  const ids = new Set(tasks.map((t) => t.externalId));
  const hasSuccessor = new Set(tasks.flatMap((t) => t.predecessors));
  const floats = totalFloat(tasks);
  for (const t of tasks) {
    const validPreds = t.predecessors.filter((p) => ids.has(p));
    if (!t.isMilestone && validPreds.length === 0 && tasks.length > 1) {
      findings.push({ kind: 'missing_logic', externalId: t.externalId,
        detail: 'No predecessor link.' });
    }
    if (!t.isMilestone && !hasSuccessor.has(t.externalId) && tasks.length > 1) {
      findings.push({ kind: 'open_end', externalId: t.externalId,
        detail: 'No successor link (open end).' });
    }
    const projectStart = tasks.map((x) => x.start).filter(Boolean).sort()[0];
    const plannedFinish = projectStart && t.finish
      ? daysBetween(projectStart, t.finish) : null;
    const cpmFinish = t.predecessors.length === 0 ? t.durationDays : null;
    if ((floats.get(t.externalId) ?? 0) < 0
      || (plannedFinish !== null && cpmFinish === null
        && plannedFinish < Math.max(0, ...t.predecessors.map((p) => {
          const pred = tasks.find((x) => x.externalId === p);
          return pred?.finish && projectStart
            ? daysBetween(projectStart, pred.finish) + t.durationDays : 0;
        })))) {
      findings.push({ kind: 'negative_float', externalId: t.externalId,
        detail: 'Planned finish is earlier than the logic allows (negative float).' });
    }
    if (t.durationDays > longTaskDays) {
      findings.push({ kind: 'long_task', externalId: t.externalId,
        detail: `Duration ${t.durationDays} days over ${longTaskDays}.` });
    }
    if (t.constraintKind) {
      findings.push({ kind: 'hard_date', externalId: t.externalId,
        detail: `Hard constraint ${t.constraintKind}.` });
    }
    if (t.finish && t.finish < today && t.percentComplete < 100) {
      findings.push({ kind: 'late_unfinished', externalId: t.externalId,
        detail: `Finish ${t.finish} passed at ${t.percentComplete}%.` });
    }
  }
  const penalty = tasks.length === 0 ? 0
    : Math.min(100, Math.round((100 * findings.length) / (tasks.length * 2)));
  return { score: 100 - penalty, findings };
}

export function comparePlans(
  contractor: ScheduleTask[], internal: ScheduleTask[],
): Array<{ externalId: string; field: string; contractor: string; internal: string }> {
  const diffs: Array<{ externalId: string; field: string;
    contractor: string; internal: string }> = [];
  const mine = new Map(internal.map((t) => [t.externalId, t]));
  for (const t of contractor) {
    const other = mine.get(t.externalId);
    if (!other) {
      diffs.push({ externalId: t.externalId, field: 'presence',
        contractor: 'present', internal: 'missing' });
      continue;
    }
    for (const field of ['start', 'finish'] as const) {
      if ((t[field] ?? '') !== (other[field] ?? '')) {
        diffs.push({ externalId: t.externalId, field,
          contractor: t[field] ?? '', internal: other[field] ?? '' });
      }
    }
    if (t.predecessors.join(',') !== other.predecessors.join(',')) {
      diffs.push({ externalId: t.externalId, field: 'predecessors',
        contractor: t.predecessors.join(','), internal: other.predecessors.join(',') });
    }
  }
  return diffs;
}
