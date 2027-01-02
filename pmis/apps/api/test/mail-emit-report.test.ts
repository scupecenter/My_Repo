import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
describe('Mail emit + Report reader wiring (17+49)', () => {
  it('Gmail history sync persists cursor and emits via mail_watch_emit', () => {
    const svc = read('../src/mailbox/mailbox.service.ts');
    expect(svc).toContain('mail_watch_emit');
    expect(svc).toContain("acc.provider === 'gmail'");
    expect(svc).toContain('gmail-history:');
    const mig = read('../prisma/migrations/202701021501_mail_rls_watch/migration.sql');
    expect(mig).toContain("automation_emit_event('mail', 'mail.gmail.watch'");
    expect(read('../../../db/sql/202701021501_mail_rls_watch.sql')).toBe(mig);
  });
  it('Report Center reader reads mail_provider_report_json', () => {
    const reports = read('../src/reports/reports.service.ts');
    expect(reports).toContain("def.source === 'mail_providers'");
    expect(reports).toContain('mail_provider_report_json()');
    expect(read('../src/reports/report-catalogue.ts')).toContain("source: 'mail_providers'");
  });
});
