import type { Me } from '@/api/types';
import { hasGrant, isAdmin } from './perm';

/**
 * The pages of the "Users & Roles" screen, in tab order. Each one opens only for holders of its module (effective.nav), or
 * of its grant when it has one (Online now: `manage_users`, as in the old sidebar). A page with `under` is a sub-tab of
 * that tab and has no tab of its own (Online now sits under Users, beside Deleted; Assignments also sits under Users, and Permission profiles under
 * Roles, shown as a small second row, merge of 2026-11-25: routes and rights unchanged).
 */
export const PEOPLE_TABS: readonly { key: string; to: string; label: string; grant?: string; under?: string; navAny?: readonly string[] }[] = [
  { key: 'admin.users', to: '/admin/users', label: 'peopleAdmin.tab_users' },
  { key: 'admin.online', to: '/admin/online', label: 'nav.admin.online', grant: 'manage_users', under: 'admin.users' },
  { key: 'admin.assignments', to: '/admin/assignments', label: 'peopleAdmin.tab_assignments', navAny: ['admin.users'], under: 'admin.users' },
  // 9102: the staff registry (list, add, edit). The list door re-checks the administrator right server side; the tab follows the Users right.
  { key: 'admin.staff_registry', to: '/admin/staff-registry', label: 'peopleAdmin.tab_registry', navAny: ['admin.users'], under: 'admin.users' },
  { key: 'admin.roles', to: '/admin/roles', label: 'peopleAdmin.tab_roles_profiles' },
  { key: 'admin.profiles', to: '/admin/profiles', label: 'peopleAdmin.tab_profiles', navAny: ['admin.roles'], under: 'admin.roles' },
  { key: 'admin.groups', to: '/admin/groups', label: 'nav.admin.groups' },
  { key: 'admin.delegation', to: '/admin/delegation', label: 'nav.admin.delegation' },
  { key: 'admin.matrix', to: '/admin/matrix', label: 'nav.admin.matrix' },
];

export const PEOPLE_KEYS: ReadonlySet<string> = new Set(PEOPLE_TABS.map((p) => p.key));

/** The list views of the Users page that now sit in the top tab strip (`/admin/users?view=`); the page has no tab row of its own. */
export type UsersView = 'departments' | 'invitations' | 'email_changes' | 'phone_changes';
export const USERS_VIEWS: readonly UsersView[] = ['departments', 'invitations', 'email_changes', 'phone_changes'];

/** Who decides e-mail and phone changes (the server checks again: System Admin, or a delegate holding users.edit for all regions). */
export function canDecideChanges(me: Me | undefined): boolean {
  return isAdmin(me) || !!me?.effective.grants.some((g) => (g.action as string) === 'edit' && ['users', 'admin.users', '*'].includes(g.module_key as string) && g.region_ids === 'all');
}

/** Whether this person may open the tab. */
export function peopleTabAllowed(me: Me | undefined, tab: (typeof PEOPLE_TABS)[number]): boolean {
  if (!me) return false;
  if (tab.grant) return hasGrant(me, tab.grant);
  return [tab.key, ...(tab.navAny ?? [])].some((k) => me.effective.nav.includes(k as never));
}

/** First tab this person may open, or null when they may open none. */
export function firstPeopleTab(me: Me | undefined): string | null {
  return PEOPLE_TABS.find((p) => peopleTabAllowed(me, p))?.to ?? null;
}

