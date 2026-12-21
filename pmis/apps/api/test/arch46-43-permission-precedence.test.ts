import { readFileSync } from 'node:fs';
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

describe('ARCH46-43 decision wiring into the permissions screen', () => {
  const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
  it('the API exposes the decision and the explicit-deny doors', () => {
    const ctl = read('../src/permissions/permissions.controller.ts');
    expect(ctl).toContain("permissions/decision");
    expect(ctl).toContain("permissions/denies");
    const svc = read('../src/permissions/permissions.service.ts');
    expect(svc).toContain('app_permission_decision(');
    expect(svc).toContain('PERMISSION_PRECEDENCE');
    expect(svc).toContain('admin_permission_deny_save(');
    expect(svc).toContain('admin_permission_deny_revoke(');
  });
  it('the Profiles screen explains a decision and manages denies', () => {
    const page = read('../../web/src/pages/Profiles.tsx');
    expect(page).toContain('permission-decision');
    expect(page).toContain('usePermissionDecision');
    expect(page).toContain('usePermissionDenies');
  });
  it('the doors are definer-owned, never PUBLIC', () => {
    const sql = read('../prisma/migrations/12643_permission_precedence/migration.sql');
    expect(sql).not.toContain('TO PUBLIC');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC');
    expect(sql).toContain('admin_permission_deny_save(uuid,text,text,text,timestamptz)');
  });
});
