/**
 * C-093: resource levelling suggestions. Pure planning over the weekly cells of the capacity plan: for a skill whose week is over capacity, propose
 * moving open tasks to a later week of the horizon that has room. It only suggests: nothing is changed, the person applies a move through the normal
 * plan-date flow of the task. A task is never proposed for a week that starts after its due date, and one move never overloads the target week.
 */
export interface LevelTask { task_id: string; site_id: string; site_code: string; task_code: string; week: number; days: number; planned_date: string | null; due_date: string | null }
export interface LevelMove { task_id: string; site_id: string; site_code: string; task_code: string; from_week: number; to_week: number; days: number }

/** `capacity` is the days per week of the skill; `weeks` are the Mondays (YYYY-MM-DD) of the horizon. */
export function levelSkill(capacity: number, weeks: string[], tasks: LevelTask[], maxMoves = 20): LevelMove[] {
  if (capacity <= 0) return [];
  const load = weeks.map(() => 0);
  for (const t of tasks) if (t.week >= 0 && t.week < weeks.length) load[t.week]! += t.days;
  const moves: LevelMove[] = [];
  for (let i = 0; i < weeks.length && moves.length < maxMoves; i += 1) {
    if (load[i]! <= capacity + 1e-9) continue;
    // Move the tasks with the most slack first: the later the due date (no due date = most slack), then the larger effort.
    const here = tasks.filter((t) => t.week === i && !moves.some((m) => m.task_id === t.task_id))
      .sort((a, b) => (b.due_date ?? '9999-12-31').localeCompare(a.due_date ?? '9999-12-31') || b.days - a.days || a.task_id.localeCompare(b.task_id));
    for (const t of here) {
      if (load[i]! <= capacity + 1e-9 || moves.length >= maxMoves) break;
      for (let j = i + 1; j < weeks.length; j += 1) {
        if (t.due_date && weeks[j]! > t.due_date) break; // the week would start after the due date
        if (load[j]! + t.days <= capacity + 1e-9) {
          load[i]! -= t.days; load[j]! += t.days;
          moves.push({ task_id: t.task_id, site_id: t.site_id, site_code: t.site_code, task_code: t.task_code, from_week: i, to_week: j, days: t.days });
          break;
        }
      }
    }
  }
  return moves;
}
