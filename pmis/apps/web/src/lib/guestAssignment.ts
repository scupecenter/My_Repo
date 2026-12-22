import type { Me } from '@/api/types';

/** The one assignment of a guest account (migration 0872): the role GUEST at level view with an end date. Staff never hold it (database guards), so its presence marks a guest. Lives in lib (SKILLS-FIX-20261218-18) so App can decide guest-vs-staff without pulling the Portal screen into the entry chunk; Portal re-exports it. */
export function guestAssignment(me: Me | undefined) {
  return me?.assignments.find((a) => a.role.code === 'GUEST' && a.is_active_now !== false) ?? null;
}
