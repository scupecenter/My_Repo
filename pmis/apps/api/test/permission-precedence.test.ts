import { describe, expect, it } from 'vitest';
import { resolvePermissionPrecedence, validatePermissionPrecedenceSettings } from '../src/access/permission-precedence.rules';

const base = { module: 'registers', action: 'edit', perspective: 'project' as const, targetProjectId: 'p1', authorizedProjectIds: ['p1'] };
describe('ARCH46-20261221-43 permission precedence', () => {
  it('explicit deny beats role, delegation and system admin', () => {
    const d = resolvePermissionPrecedence({ ...base, explicitDeny: true, roleGrant: true, systemAdmin: true });
    expect(d.allowed).toBe(false); expect(d.source).toBe('deny');
  });
  it('project fence: no leakage to an unauthorized project', () => {
    const d = resolvePermissionPrecedence({ ...base, targetProjectId: 'p2', roleGrant: true });
    expect(d.allowed).toBe(false); expect(d.reason).toBe('project_not_authorized');
  });
  it('PMO perspective with no authorized projects is denied', () => {
    const d = resolvePermissionPrecedence({ module: 'registers', action: 'view', perspective: 'pmo', authorizedProjectIds: [], roleGrant: true });
    expect(d.allowed).toBe(false);
  });
  it('region fence narrows a role grant', () => {
    const d = resolvePermissionPrecedence({ ...base, roleGrant: true, grantRegions: [1], targetRegion: 2 });
    expect(d.allowed).toBe(false); expect(d.reason).toBe('region_not_authorized');
  });
  it('active scoped delegation grants before role; expired delegation is ignored', () => {
    const delegation = { active: true, expiresAt: '2999-01-01T00:00:00Z', modules: ['registers'], actions: ['edit'], projectIds: ['p1'] };
    expect(resolvePermissionPrecedence({ ...base, delegation }).source).toBe('delegation');
    const expired = { ...delegation, expiresAt: '2000-01-01T00:00:00Z' };
    const d = resolvePermissionPrecedence({ ...base, delegation: expired });
    expect(d.allowed).toBe(false); expect(d.trace.join(' ')).toContain('delegation-ignored');
  });
  it('delegation scoped to another project does not leak', () => {
    const delegation = { active: true, modules: ['registers'], actions: ['edit'], projectIds: ['p9'] };
    expect(resolvePermissionPrecedence({ ...base, delegation }).allowed).toBe(false);
  });
  it('role grant, then system admin, then default deny', () => {
    expect(resolvePermissionPrecedence({ ...base, roleGrant: true }).source).toBe('role');
    expect(resolvePermissionPrecedence({ ...base, systemAdmin: true }).source).toBe('system_admin');
    expect(resolvePermissionPrecedence({ ...base }).reason).toBe('default_deny');
  });
  it('settings cannot disable a fence and reject unknown keys', () => {
    expect(() => validatePermissionPrecedenceSettings({ projectFence: false })).toThrow();
    expect(() => validatePermissionPrecedenceSettings({ nope: true })).toThrow();
    expect(validatePermissionPrecedenceSettings({ delegationBeforeRole: false }).delegationBeforeRole).toBe(false);
  });
});
