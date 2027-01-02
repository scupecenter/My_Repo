import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The SLA escalation notices (migration 0165, job_registry code sla_escalation, listed as hourly in 1097) run in the hourly notification step as well as in the daily job,
 * so a task that goes red is announced within the hour. Since 9999993 they run through the one unified
 * escalation engine door (escalation_engine_tick), which still honours each ladder's registry switch;
 * the former separate slaEscalations() ladder call is gone.
 */
describe('hourly SLA escalation', () => {
  const src = readFileSync(join(__dirname, '..', 'src', 'jobs', 'jobs.service.ts'), 'utf8');
  const step = src.slice(src.indexOf('private async policyStep'), src.indexOf('private async dailyDigest'));

  it('the hourly policy step calls the unified escalation engine, which still honours the sla_escalation switch', () => {
    expect(step).toContain('await this.escalationEngine()');
    expect(src).not.toContain('slaEscalations()');
    const mig = readFileSync(
      join(__dirname, '..', 'prisma', 'migrations', '9999993_escalation_retention_scheduler', 'migration.sql'), 'utf8');
    expect(mig).toContain("['sla','sla_escalation_notify','sla_escalation','sla_escalation_notify()']");
    // Exact identity signatures: to_regprocedure('...()') never matches a
    // defaulted-argument ladder, which silently skipped approval/due-date.
    expect(mig).toContain("'approval_escalation_tick(timestamptz)'");
    expect(mig).toContain("'due_date_escalation_scan(timestamptz)'");
    expect(mig).toContain("to_regprocedure('public.' || ladders[i][4])");
    expect(mig).toContain('public.job_enabled($1)');
    // The API connects as sham_app since the 8853 rename: the door must be
    // executable by sham_app, not only by the pmis_app alias.
    expect(mig).toContain("GRANT EXECUTE ON FUNCTION public.%s TO sham_app");
  });
});
