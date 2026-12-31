import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('CORE-15 caller kinds', () => {
  const root = join(__dirname, '..', '..', '..');
  const mig = readFileSync(join(root, 'apps/api/prisma/migrations/202612312404_core15_caller_kinds/migration.sql'), 'utf8');

  it('migration+mirror identical', () => {
    expect(readFileSync(join(root, 'db/sql/202612312404_core15_caller_kinds.sql'), 'utf8')).toBe(mig);
  });

  it('declared kinds replace the app-role blanket branch', () => {
    expect(mig).toContain('definer_caller_kinds');
    expect(mig).toContain("CHECK (kind IN ('admin','signed','job'))");
    expect(mig).toContain("('dsr_transition','admin'");
    expect(mig).toContain("('siem_cursor_advance','job'");
    expect(mig).toContain("('retention_run_record','job'");
    expect(mig).toContain('app_user_is_system_admin');
    expect(mig).toContain('System Admin caller required');
    expect(mig).toContain('signed job caller required');
    // The old blanket branch is gone: no sham_*/pmis_* membership pass.
    expect(mig).not.toContain("pg_has_role(session_user");
  });

  it('PUBLIC execute revoked except RLS helpers with explicit app grant', () => {
    expect(mig).toContain("has_function_privilege('public', p.oid, 'EXECUTE')");
    expect(mig).toContain('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC');
    expect(mig).toContain("f.proname LIKE 'app\\_%'");
    expect(mig).toContain('definer_public_execute_count');
    expect(mig).toContain('definer_caller_kind_missing');
  });
});
