export type RoleView = { role_id: string; screen_key: string; view_id: string };

/** V-6: the default saved view of a screen for a person with no default of their own: the first entry (in the order set in Settings) whose role the person holds now and whose view is one they can already see. A display preference only: it never shares a view and never changes a right. */
export function roleViewFor(items: RoleView[] | undefined, screen: string, roleIds: string[], visibleViewIds: string[]): string | null {
  for (const e of items ?? []) {
    if (e.screen_key === screen && roleIds.includes(e.role_id) && visibleViewIds.includes(e.view_id)) return e.view_id;
  }
  return null;
}

/** The roles a person holds now (assignments that have started and not ended). */
export function activeRoleIds(assignments: { role: { id: string }; valid_from?: string; valid_to?: string | null }[] | undefined, now = Date.now()): string[] {
  return (assignments ?? []).filter((a) => (!a.valid_from || Date.parse(a.valid_from) <= now) && (!a.valid_to || Date.parse(a.valid_to) > now)).map((a) => a.role.id);
}
