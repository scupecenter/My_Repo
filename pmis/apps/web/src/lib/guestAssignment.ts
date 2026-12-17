import type { Me } from '@/api/types';

/** The one assignment of a guest account (migration 0872): the role GUEST at level view with an end date. Staff never hold it (database guards), so its presence marks a guest. Lives outside the Portal page so the route gate can decide guest-or-staff without pulling the portal chunk into the entry bundle (N-020). */
export function guestAssignment(me: Me | undefined) {
  return me?.assignments.find((a) => a.role.code === 'GUEST' && a.is_active_now !== false) ?? null;
}
