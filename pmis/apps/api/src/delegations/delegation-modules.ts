/**
 * Gap 34: a delegation limited to modules. No new table or column: a delegation is already a set of (module, action) grants, and
 * `deleg_covers` lets a grant on a module cover that module and the screens under it. "Everything on these modules" is therefore every
 * action on each of them, stored as grants of a delegation that is not `is_full`.
 */
export const ALL_ACTIONS = [
  'view', 'create', 'edit', 'delete', 'approve', 'comment', 'recommend', 'export', 'import', 'download_documents', 'sign_documents', 'view_audit', 'administer', 'manage_users', 'view_security_log',
] as const;

/** The grants of a module-limited delegation: every action on each distinct module. */
export function grantsFromModules(modules: readonly string[]): { module: string; action: string }[] {
  return [...new Set(modules)].flatMap((module) => ALL_ACTIONS.map((action) => ({ module, action })));
}

/**
 * The modules a stored grant set stands for, or null when the grants are not "every action on some modules" (a rights delegation).
 * Every grant must belong to a module that holds all the actions.
 */
export function modulesFromGrants(grants: readonly { module_key: string; action: string }[]): string[] | null {
  if (grants.length === 0) return null;
  const by = new Map<string, Set<string>>();
  for (const g of grants) by.set(g.module_key, (by.get(g.module_key) ?? new Set()).add(g.action));
  const full = [...by.entries()].every(([, a]) => ALL_ACTIONS.every((x) => a.has(x)));
  return full ? [...by.keys()].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)) : null;
}
