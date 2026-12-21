/**
 * PMO-06: resource levelling suggestions for the WBS. Pure planning over the weekly cells of the level preview: for a skill whose week is over capacity,
 * propose moving open nodes to a later week of the horizon that has room. It only suggests: nothing is changed, the person moves a node through the normal
 * WBS save. A node is never proposed for a week that starts after its planned finish, and one move never overloads the target week. Mirrors the
 * capacity levelling of C-093 (levelSkill): same shape, WBS nodes instead of tasks.
 */
export interface LevelWbsNode { id: string; code: string; skill: string | null; week: number; days: number; planned_finish: string | null }
export interface LevelWbsMove { node_id: string; site_id: string; site_code: string; code: string; skill: string; from_week: number; to_week: number; days: number }
export interface LevelWbsPreview {
  site_id: string; site_code: string; horizon_weeks: number; weeks: string[]; max_moves?: number;
  skills: { skill: string; capacity_days: number }[]; nodes: LevelWbsNode[];
}

export function levelWbsSchedule(preview: LevelWbsPreview, maxMoves = 20): LevelWbsMove[] {
  const { site_id, site_code, weeks } = preview;
  const moves: LevelWbsMove[] = [];
  for (const { skill, capacity_days } of preview.skills) {
    if (capacity_days <= 0) continue;
    const tasks = preview.nodes.filter((n) => n.skill === skill);
    const load = weeks.map(() => 0);
    for (const t of tasks) if (t.week >= 0 && t.week < weeks.length) load[t.week]! += t.days;
    for (let i = 0; i < weeks.length && moves.length < maxMoves; i += 1) {
      if (load[i]! <= capacity_days + 1e-9) continue;
      // Move the nodes with the most slack first: the later the planned finish (no finish = most slack), then the larger effort.
      const here = tasks.filter((t) => t.week === i && !moves.some((m) => m.node_id === t.id))
        .sort((a, b) => (b.planned_finish ?? '9999-12-31').localeCompare(a.planned_finish ?? '9999-12-31') || b.days - a.days || a.id.localeCompare(b.id));
      for (const t of here) {
        if (load[i]! <= capacity_days + 1e-9 || moves.length >= maxMoves) break;
        for (let j = i + 1; j < weeks.length; j += 1) {
          if (t.planned_finish && weeks[j]! > t.planned_finish) break; // the week would start after the planned finish
          if (load[j]! + t.days <= capacity_days + 1e-9) {
            load[i]! -= t.days; load[j]! += t.days;
            moves.push({ node_id: t.id, site_id, site_code, code: t.code, skill, from_week: i, to_week: j, days: t.days });
            break;
          }
        }
      }
    }
  }
  return moves;
}
