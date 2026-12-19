import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EXCEL_SECURITY_DEFAULTS,
  applyExcelSecuritySettings,
  excelAuditContext,
  resetExcelSecuritySettings,
} from '../src/imports/excel-security';

/**
 * EXCEL-08 (audit 2026-12-16, decision 335): audit/retention wiring on every Excel reject path.
 * Before this, only the shared import runner and the upload interceptor honoured the Excel
 * security switches and stamped rows for excel_retention_purge(); templates import, structure,
 * staff, Master and client-setup onboarding wrote unconditional, unstamped rows the purge could
 * never delete and the audit_rejections switch could not silence. Now one door —
 * excelAuditContext — gates and stamps, and every path goes through it.
 */

const SRC = join(__dirname, '..', 'src');
const read = (rel: string): string => readFileSync(join(SRC, rel), 'utf8');

/** The 5 audit-named reject paths plus the 2 already-wired paths, all on the one door. */
const REJECT_PATHS = [
  join('templates', 'import.service.ts'),
  join('registers', 'structure-proposals.service.ts'),
  join('staff-registry', 'staff-registry.service.ts'),
  join('master-import', 'master-import.service.ts'),
  join('settings', 'client-setup-onboarding.service.ts'),
  join('imports', 'import-runner.ts'),
  join('imports', 'upload.interceptor.ts'),
];

describe('excel audit/retention door (EXCEL-08)', () => {
  it('stamps a rejection for retention with the settings in force', () => {
    expect(excelAuditContext('rejected', { reason: 'not_xlsx' })).toEqual({
      reason: 'not_xlsx',
      excel_artefact: true,
      excel_retention_days: EXCEL_SECURITY_DEFAULTS.retention_days,
    });
    const custom = { ...EXCEL_SECURITY_DEFAULTS, retention_days: 7 };
    expect(excelAuditContext('rejected', { reason: 'tpl_missing' }, custom)).toMatchObject({
      excel_artefact: true,
      excel_retention_days: 7,
    });
  });

  it('honours the audit switches: off means no row is written at all', () => {
    const quietRejections = { ...EXCEL_SECURITY_DEFAULTS, audit_rejections: false };
    expect(excelAuditContext('rejected', { reason: 'not_xlsx' }, quietRejections)).toBeNull();
    expect(excelAuditContext('accepted', {}, quietRejections)).not.toBeNull();
    const quietAcceptances = { ...EXCEL_SECURITY_DEFAULTS, audit_acceptances: false };
    expect(excelAuditContext('accepted', {}, quietAcceptances)).toBeNull();
    expect(excelAuditContext('rejected', {}, quietAcceptances)).not.toBeNull();
  });

  it('a caller cannot forge or drop the retention stamps', () => {
    const forged = excelAuditContext('rejected', { excel_artefact: false, excel_retention_days: 9999 });
    expect(forged).toMatchObject({
      excel_artefact: true,
      excel_retention_days: EXCEL_SECURITY_DEFAULTS.retention_days,
    });
  });

  it('reads the live settings cache when no settings are passed', () => {
    try {
      applyExcelSecuritySettings({ audit_rejections: false, retention_days: 3 });
      expect(excelAuditContext('rejected', { reason: 'x' })).toBeNull();
      expect(excelAuditContext('accepted', {})).toMatchObject({ excel_retention_days: 3 });
    } finally {
      resetExcelSecuritySettings();
    }
  });

  it('every reject path goes through the one door; the stamp exists in one place only', () => {
    for (const rel of REJECT_PATHS) {
      expect(read(rel), rel).toContain("excelAuditContext('rejected'");
    }
    // Acceptance rows on the two paths that write them use the same door.
    expect(read(join('settings', 'client-setup-onboarding.service.ts'))).toContain("excelAuditContext('accepted'");
    expect(read(join('imports', 'import-runner.ts'))).toContain("excelAuditContext('accepted'");
    // No path stamps by hand any more: excel_artefact is written only inside excel-security.ts,
    // which is the exact key excel_retention_purge() deletes by.
    for (const rel of REJECT_PATHS) {
      expect(read(rel), rel).not.toContain('excel_artefact');
    }
    expect(read(join('imports', 'excel-security.ts'))).toContain('excel_artefact: true');
  });
});
