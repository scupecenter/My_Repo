import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
describe('Jira emit + Report reader wiring (18)', () => {
  it('dead-letter outcomes emit on automation_event_outbox at both mark sites', () => {
    const svc = read('../src/integrations/external-integrations.service.ts');
    expect((svc.match(/jira_dead_letter_emit\(/g) ?? []).length).toBe(2);
    expect(svc).toContain("marked.status === 'dead_letter'");
    const mig = read('../prisma/migrations/12762_jira_dlq_rls/migration.sql');
    expect(mig).toContain("automation_emit_event('jira', 'jira.delivery.dlq'");
    expect(mig).toContain("'jira_sync'");
    expect(read('../../../db/sql/12762_jira_dlq_rls.sql')).toBe(mig);
  });
  it('Report Center reader reads jira_provider_report_json', () => {
    const reports = read('../src/reports/reports.service.ts');
    expect(reports).toContain("def.source === 'jira_provider'");
    expect(reports).toContain('jira_provider_report_json()');
    expect(read('../src/reports/report-catalogue.ts')).toContain("source: 'jira_provider'");
  });
});
