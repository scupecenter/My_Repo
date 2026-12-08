import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_ACTIONS, grantsFromModules, modulesFromGrants } from '../src/delegations/delegation-modules';

describe('delegation limited to modules (gap 34)', () => {
  it('ALL_ACTIONS is the PermissionAction enum of the schema', () => {
    const schema = readFileSync(join(__dirname, '..', 'prisma', 'schema.prisma'), 'utf8');
    const body = /enum PermissionAction \{([\s\S]*?)\}/.exec(schema)![1]!;
    const values = body.split('\n').map((l) => l.replace(/\/\/.*$/, '').trim()).filter(Boolean);
    expect([...ALL_ACTIONS].sort()).toEqual([...values].sort());
  });
  it('grantsFromModules is every action on each distinct module', () => {
    const g = grantsFromModules(['sites', 'sites', 'reports']);
    expect(g).toHaveLength(2 * ALL_ACTIONS.length);
    expect(g.filter((x) => x.module === 'sites').map((x) => x.action)).toEqual([...ALL_ACTIONS]);
  });
  it('modulesFromGrants reads them back, and is null for a rights delegation', () => {
    const stored = grantsFromModules(['reports', 'sites']).map((g) => ({ module_key: g.module, action: g.action }));
    expect(modulesFromGrants(stored)).toEqual(['reports', 'sites']);
    expect(modulesFromGrants([{ module_key: 'users', action: 'edit' }])).toBeNull();
    expect(modulesFromGrants([...stored, { module_key: 'users', action: 'edit' }])).toBeNull();
    expect(modulesFromGrants([])).toBeNull();
  });
  it('the service no longer answers not_supported and keeps the delegation out of is_full', () => {
    const s = readFileSync(join(__dirname, '..', 'src', 'delegations', 'delegations.service.ts'), 'utf8');
    expect(s).not.toContain('not_supported');
    expect(s).toContain("b.scope === 'full' && !byModules");
  });
});
