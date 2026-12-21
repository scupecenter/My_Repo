import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { breakerAllow, breakerRecord, newBreaker } from '../src/integrations/circuit-breaker';
describe('ARCH46-45 circuit breaker', () => {
  it('opens at threshold, blocks, half-opens one probe, closes on success', () => {
    let b = newBreaker();
    for (let i = 0; i < 5; i++) b = breakerRecord(b, false, 0);
    expect(b.state).toBe('open');
    expect(breakerAllow(b, 1000).allow).toBe(false);
    const probe = breakerAllow(b, 301_000);
    expect(probe.allow).toBe(true); expect(probe.next.state).toBe('half_open');
    expect(breakerRecord(probe.next, true, 302_000).state).toBe('closed');
  });
  it('failed probe re-opens; success resets the count', () => {
    let b = breakerRecord(newBreaker(), false, 0);
    b = breakerRecord(b, true, 1); expect(b.failures).toBe(0);
    const open = { state: 'half_open' as const, failures: 5, nextProbeAt: null };
    expect(breakerRecord(open, false, 10).state).toBe('open');
  });
});

describe('ARCH46-45 circuit wiring into the delivery drain', () => {
  const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
  it('allow gates the attempt, record follows it, defer replaces the mark while open', () => {
    const svc = read('../src/integrations/erp.service.ts');
    expect(svc).toContain('integration_circuit_allow(');
    expect(svc).toContain('integration_circuit_record(');
    expect(svc).toContain('integration_circuit_defer(');
    expect(svc.indexOf('integration_circuit_allow(')).toBeLessThan(svc.indexOf('await this.post(d)'));
  });
  it('defer hands the claim attempt back and the doors stay definer-owned', () => {
    const sql = read('../prisma/migrations/12645_circuit_breaker_dead_letter/migration.sql');
    expect(sql).toContain('integration_circuit_defer(uuid)');
    expect(sql).toContain('attempts=greatest(attempts-1,0)');
    expect(sql).toContain("app_ctx_get('job_name') IS DISTINCT FROM 'integration_send'");
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC');
  });
});
