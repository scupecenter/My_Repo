import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  siemLagExceeded, siemMeetsMinSeverity, siemSeverityRank,
} from '../src/settings/architecture-ops.rules';

describe('CORE-09 SIEM export sends', () => {
  it('min_severity ordering filters info below warning and critical', () => {
    expect(siemSeverityRank('info')).toBeLessThan(siemSeverityRank('warning'));
    expect(siemMeetsMinSeverity('info', 'warning')).toBe(false);
    expect(siemMeetsMinSeverity('warning', 'warning')).toBe(true);
    expect(siemMeetsMinSeverity('critical', 'warning')).toBe(true);
  });

  it('lag is the oldest unsent event age against lag_alert_seconds', () => {
    const now = Date.parse('2026-12-31T00:10:00Z');
    expect(siemLagExceeded('2026-12-31T00:00:00Z', now, 300)).toBe(true);
    expect(siemLagExceeded('2026-12-31T00:09:00Z', now, 300)).toBe(false);
    expect(siemLagExceeded(null, now, 300)).toBe(false);
  });

  it('migration+mirror identical; real columns, disjoint streams, replay, lag alert', () => {
    const root = join(__dirname, '..', '..', '..');
    const mig = readFileSync(join(root, 'apps/api/prisma/migrations/202612312401_core09_siem_streams/migration.sql'), 'utf8');
    const mirror = readFileSync(join(root, 'db/sql/202612312401_core09_siem_streams.sql'), 'utf8');
    expect(mirror).toBe(mig);
    // real audit_log / security_log columns joined to users for the actor
    expect(mig).toContain('a.at');
    expect(mig).toContain('a.entity_type');
    expect(mig).toContain('LEFT JOIN public.users u ON u.id=a.actor_id');
    expect(mig).toContain('FROM public.security_log s');
    expect(mig).toContain("'sign_in_failed'");
    expect(mig).not.toContain('actor_email');
    expect(mig).not.toContain('created_at::text AS at');
    // one disjoint filter per stream: a failed sign-in lands in one stream
    expect(mig).toContain("p_stream='sign_in'");
    expect(mig).toContain("NOT (s.event=ANY(v_sign_in))");
    expect(mig).toContain("p_stream='admin'");
    expect(mig).toContain('scanned_up_to');
    expect(mig).toContain('siem_cursor_replay');
    expect(mig).toContain('siem_lag_alert');
    expect(mig).toContain("sec_alert_raise('siem_lag'");
    expect(mig).toContain('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC');
  });

  it('drain records query/send errors and never swallows them', () => {
    const root = join(__dirname, '..', '..', '..');
    const svc = readFileSync(join(root, 'apps/api/src/settings/architecture-ops.service.ts'), 'utf8');
    expect(svc).toContain('siem_events_json');
    expect(svc).toContain('siem_cursor_advance(${cur.stream}::text, ${Number(cur.last_id)}::bigint, false, ${message}::text)');
    expect(svc).not.toContain('FROM audit_log WHERE id >');
    expect(svc).not.toContain('.catch(() => [])');
  });
});
