import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
describe('SCIM Report Center reader wiring (14)', () => {
  it('catalogue entry + reader read the SCIM doors, never PMO metrics', () => {
    expect(read('../src/reports/report-catalogue.ts')).toContain("source: 'scim_provider'");
    const reports = read('../src/reports/reports.service.ts');
    expect(reports).toContain("def.source === 'scim_provider'");
    expect(reports).toContain('scim_delivery_log_json()');
    expect(reports).toContain('scim_test_counts()');
  });
  it('every applied SCIM change emits on the one outbox', () => {
    const svc = read('../src/integrations/external-integrations.service.ts');
    for (const op of ['user_upsert', 'user_patch', 'user_delete', 'user_deactivate',
      'group_upsert', 'group_patch', 'group_delete']) {
      expect(svc).toContain(`scimEmit('${op}'`);
    }
  });
});
