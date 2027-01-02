import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** ARCH46-22: identity RLS read is scoped, never nominal USING (true). Static proof over the migration + gate. */
const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db', 'sql', '202701020103_arch46_identity_rls_read.sql'), 'utf8');
const mirror = readFileSync(
  join(__dirname, '..', 'prisma', 'migrations', '202701020103_arch46_identity_rls_read', 'migration.sql'), 'utf8');
const gate = readFileSync(join(root, 'tools', 'check-rls.mjs'), 'utf8');

describe('ARCH46-22 identity RLS read', () => {
  it('mirror is byte-identical', () => { expect(mirror).toBe(sql); });
  it('all ten identity tables get the scoped select policy', () => {
    for (const t of ['users', 'groups', 'group_members', 'delegations', 'delegation_grants',
      'delegation_regions', 'user_role_assignments', 'user_role_assignment_modules',
      'user_role_assignment_profiles', 'user_role_assignment_regions']) {
      expect(sql).toContain(`'${t}'`);
    }
    expect(sql).toContain('USING (public.identity_rls_read_allowed())');
    expect(sql).not.toContain('USING (true)');
  });
  it('scope is seeding, owner roles, or a transaction identity context; no context reads nothing', () => {
    expect(sql).toContain('app_is_seeding()');
    expect(sql).toContain("current_setting('app.user_id', true)");
    expect(sql).toContain("current_setting('app.via', true)");
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
  });
  it('the gate refuses a nominal identity policy from 99996 on', () => {
    expect(gate).toContain('nominalIdentityOffenders');
  });
});
