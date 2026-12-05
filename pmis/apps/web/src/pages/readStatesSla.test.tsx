import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// read-state coverage: the SLA rules table tells loading and empty apart (audit 2026-12-04)
describe('SLA admin read states', () => {
  it('SlaRuleAdmin.tsx carries loading and empty rows', () => {
    const s = readFileSync('src/pages/settings/SlaRuleAdmin.tsx', 'utf8');
    expect(s).toContain('sla-admin-loading');
    expect(s).toContain('sla-admin-empty');
    expect(s).toContain('sla_admin.none');
  });
});
