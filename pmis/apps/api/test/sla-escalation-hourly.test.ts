import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The SLA escalation notices (migration 0165, job_registry code sla_escalation, listed as hourly in 1097) run in the hourly notification step as well as in the daily job,
 * so a task that goes red is announced within the hour. The function is idempotent (one notice per person and task); the job switch is the same one.
 */
describe('hourly SLA escalation', () => {
  const src = readFileSync(join(__dirname, '..', 'src', 'jobs', 'jobs.service.ts'), 'utf8');
  const step = src.slice(src.indexOf('private async policyStep'), src.indexOf('private async dailyDigest'));

  it('the hourly policy step calls the escalation, which still honours the sla_escalation switch', () => {
    expect(step).toContain('await this.slaEscalations()');
    const fn = src.slice(src.indexOf('private async slaEscalations'));
    expect(fn.slice(0, 300)).toContain("jobEnabled('sla_escalation')");
  });
});
