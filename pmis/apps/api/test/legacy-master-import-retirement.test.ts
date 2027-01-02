import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertInitialSetupOpen } from '../src/settings/client-setup-onboarding.service';

/**
 * Owner decision 2027-01-02: signed system templates (TPL-*) are the only import path.
 * The legacy unsigned Excel workbook import is deleted; client-setup free-header migration
 * import is initial-setup only.
 */
const SRC = join(__dirname, '..', 'src');

describe('legacy unsigned Excel workbook import retirement', () => {
  it('the legacy module, free layout and register maps are gone', () => {
    expect(existsSync(join(SRC, 'master-import'))).toBe(false);
  });

  it('app.module registers no legacy controller or service', () => {
    const s = readFileSync(join(SRC, 'app.module.ts'), 'utf8');
    expect(s).not.toContain('master-import');
    expect(s).not.toContain('MasterImport');
  });

  it('client-setup migration import closes when initial setup is complete', () => {
    expect(() => assertInitialSetupOpen({})).not.toThrow();
    expect(() => assertInitialSetupOpen({ initial_setup_complete: false })).not.toThrow();
    expect(() => assertInitialSetupOpen({ initial_setup_complete: true })).toThrowError(/initial setup only/);
  });

  it('client-setup max_rows 0 means no row cap everywhere', () => {
    const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '202701021700_legacy_master_import_retirement', 'migration.sql'), 'utf8');
    const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '202701021700_legacy_master_import_retirement.sql'), 'utf8');
    expect(mirror).toBe(mig);
    expect(mig).toContain('"max_rows": 0');
    expect(mig).not.toContain('50000');
    expect(mig).toContain("IF (p_value ->> 'max_rows') !~ '^[0-9]+$' THEN");
    expect(mig).toContain('max_rows_zero_unlimited_20270102');
    const svc = readFileSync(join(SRC, 'settings', 'client-setup-onboarding.service.ts'), 'utf8');
    expect(svc).toContain('max_rows: z.number().int().min(0),');
    expect(svc).not.toContain('max(50000)');
    expect(svc).toContain("cfg['max_rows'] ?? 0");
  });
});
