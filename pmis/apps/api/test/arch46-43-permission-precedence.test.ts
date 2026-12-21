import { describe, expect, it } from 'vitest';
import { decidePermission, PERMISSION_PRECEDENCE } from '../src/permissions/permission-precedence';
const base = { systemAdmin: false, explicitDeny: false, delegationGrant: false,
  roleMatrixGrant: false, inProjectScope: true, inRegionScope: true };
describe('ARCH46-43 permission precedence', () => {
  it('declares the full order', () => expect(PERMISSION_PRECEDENCE).toHaveLength(7));
  it('deny beats delegation and matrix', () =>
    expect(decidePermission({ ...base, explicitDeny: true, delegationGrant: true, roleMatrixGrant: true }))
      .toEqual({ allowed: false, decidedBy: 'explicit_deny' }));
  it('project scope narrows a matrix grant (no leakage to other projects)', () =>
    expect(decidePermission({ ...base, roleMatrixGrant: true, inProjectScope: false }).allowed).toBe(false));
  it('region scope narrows a delegation grant', () =>
    expect(decidePermission({ ...base, delegationGrant: true, inRegionScope: false }).decidedBy).toBe('region_scope'));
  it('delegation outranks matrix, default is deny', () => {
    expect(decidePermission({ ...base, delegationGrant: true, roleMatrixGrant: true }).decidedBy).toBe('delegation');
    expect(decidePermission(base)).toEqual({ allowed: false, decidedBy: 'default_deny' });
  });
});
