/** ARCH46-43: declared permission decision precedence (mirrors migration 12643).
 * Highest first; an explicit deny beats every grant; project and region scope only
 * narrow a grant, they never create one; the default is deny. Pure and unit-tested. */
export const PERMISSION_PRECEDENCE = [
  'system_admin', 'explicit_deny', 'delegation', 'project_scope',
  'region_scope', 'role_matrix', 'default_deny',
] as const;
export type PermissionSource = (typeof PERMISSION_PRECEDENCE)[number];
export interface PermissionFacts {
  systemAdmin: boolean; explicitDeny: boolean; delegationGrant: boolean;
  roleMatrixGrant: boolean; inProjectScope: boolean; inRegionScope: boolean;
}
export function decidePermission(f: PermissionFacts): { allowed: boolean; decidedBy: PermissionSource } {
  if (f.systemAdmin) return { allowed: true, decidedBy: 'system_admin' };
  if (f.explicitDeny) return { allowed: false, decidedBy: 'explicit_deny' };
  const granted = f.delegationGrant || f.roleMatrixGrant;
  if (granted && !f.inProjectScope) return { allowed: false, decidedBy: 'project_scope' };
  if (granted && !f.inRegionScope) return { allowed: false, decidedBy: 'region_scope' };
  if (f.delegationGrant) return { allowed: true, decidedBy: 'delegation' };
  if (f.roleMatrixGrant) return { allowed: true, decidedBy: 'role_matrix' };
  return { allowed: false, decidedBy: 'default_deny' };
}
