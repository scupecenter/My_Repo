/**
 * The scope of one assignment row: regions, modules and projects (migration 12312).
 * Two scopes overlap only when they share a region, a module AND a project ("all" shares everything),
 * so the same position may be held independently per project: edit on project A and view on project B
 * are two rows that do not clash and whose rights never union (tuple rule, decision B3).
 * An empty project list with allProjects = false is fail closed: it shares no project with anything.
 */
export interface AssignmentScope {
  allRegions: boolean;
  regions: number[];
  allModules: boolean;
  modules: string[];
  allProjects: boolean;
  projects: string[];
}

export function scopesOverlap(a: AssignmentScope, b: AssignmentScope): boolean {
  const regions = a.allRegions || b.allRegions || a.regions.some((r) => b.regions.includes(r));
  const modules = a.allModules || b.allModules || a.modules.some((m) => b.modules.includes(m));
  const projects = a.allProjects || b.allProjects || a.projects.some((p) => b.projects.includes(p));
  return regions && modules && projects;
}

/**
 * The one project filter applied identically to a central register's list, totals, export and search:
 * filter = null means every project (PMO central / System Admin); otherwise only the named projects
 * pass, so an excluded project contributes no row, no count and no search hit.
 */
export function inProjectScope(projectId: string | null | undefined, filter: readonly string[] | null): boolean {
  if (filter === null) return true;
  return projectId != null && filter.includes(projectId);
}

export function filterByProjectScope<T extends { project_id: string | null }>(rows: readonly T[], filter: readonly string[] | null): T[] {
  return rows.filter((r) => inProjectScope(r.project_id, filter));
}
