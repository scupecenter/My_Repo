import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  activationReadiness, complianceHtml, effectiveSettings, leadBucket, manifestLines, minimalPdf, nightlyDue,
  reconcileDiffs, sha256Hex, signApprovalToken, signPack, sourceEnabled, verifyApprovalToken,
} from '../src/automation-suite/automation-suite.rules';

describe('AUTO-02 predictive SLA rules', () => {
  it('defaults to 48/24h leads, everything off until enabled from the screen', () => {
    const s = effectiveSettings({});
    expect(s.lead_hours).toEqual([48, 24]);
    expect(s.predictive_enabled).toBe(false);
    expect(s.compliance_enabled).toBe(false);
    expect(s.reconciliation_enabled).toBe(false);
    expect(s.reconciliation_auto_fix_enabled).toBe(false);
  });

  it('buckets 48h then 24h and honours configured leads', () => {
    expect(leadBucket(47, [48, 24])).toBe(48);
    expect(leadBucket(23, [48, 24])).toBe(24);
    expect(leadBucket(49, [48, 24])).toBeNull();
    expect(leadBucket(70, [72, 12])).toBe(72);
    expect(leadBucket(-2, [48, 24])).toBeNull();
  });

  it('maps sources to their switches', () => {
    const s = effectiveSettings({ sources: { hse: false } });
    expect(sourceEnabled('ptw', s)).toBe(true);
    expect(sourceEnabled('hse_certificate', s)).toBe(false);
    expect(sourceEnabled('ppe_inspection', s)).toBe(false);
    expect(sourceEnabled('dlp_warranty', s)).toBe(true);
    expect(sourceEnabled('pmo_gate', s)).toBe(true);
  });

  it('one-tap token verifies, expires and rejects tampering', () => {
    const now = Date.now();
    const token = signApprovalToken('secret', { alert_id: 'a1', nonce: 'n1', exp: Math.floor(now / 1000) + 3600 });
    expect(verifyApprovalToken('secret', token, now)?.alert_id).toBe('a1');
    expect(verifyApprovalToken('other', token, now)).toBeNull();
    expect(verifyApprovalToken('secret', `${token}x`, now)).toBeNull();
    const old = signApprovalToken('secret', { alert_id: 'a1', nonce: 'n1', exp: Math.floor(now / 1000) - 5 });
    expect(verifyApprovalToken('secret', old, now)).toBeNull();
  });
});

describe('AUTO-03 compliance pack rules', () => {
  const manifest = {
    minutes: 'Approved the budget.', attendance: [{ user: 'u1', choice: 'approve' }],
    decision: { outcome: 'approved' }, approval_chain: [{ level: 'pmo', outcome: 'pass' }],
    audit: [{ id: 1, action: 'approve' }],
  };

  it('renders minutes, attendance, decision, chain and audit, escaped', () => {
    const html = complianceHtml('Pack <x>', 'committee', manifest);
    for (const word of ['Minutes', 'Attendance', 'Decision', 'Approval chain', 'Audit trail', 'Approved the budget.']) {
      expect(html).toContain(word);
    }
    expect(html).not.toContain('Pack <x>');
  });

  it('fallback PDF is a real PDF and the pack signature binds hash + signer', () => {
    const pdf = minimalPdf('Pack', manifestLines(manifest));
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
    expect(pdf.toString()).toContain('%%EOF');
    const sha = sha256Hex(pdf);
    expect(sha).toMatch(/^[0-9a-f]{64}$/);
    expect(signPack('k', sha, 'Signer')).not.toBe(signPack('k', sha, 'Other'));
  });
});

describe('AUTO-04 reconciliation rules', () => {
  it('reports differences only; a matching set is clean', () => {
    const pmis = [{ key: 'r:1', register_key: 'r', status: 'approved', jira_key: 'ABC-1', erp_ref: null }];
    expect(reconcileDiffs(pmis, [{ key: 'ABC-1', status: 'Approved', summary: 'x' }], [])).toEqual([]);
    const diffs = reconcileDiffs(pmis, [
      { key: 'ABC-2', status: 'Open', summary: 'orphan' },
    ], [{ id: 'c1', state: 'open', register_key: 'invoices' }, { id: 'c2', state: 'resolved' }]);
    expect(diffs.map((d) => d.kind).sort()).toEqual(['erp_conflict', 'missing_in_jira', 'missing_in_pmis']);
  });

  it('nightly due only inside the configured hour window', () => {
    const at = new Date('2026-12-23T00:05:00Z'); // 02:05 in Africa/Tripoli (UTC+2)
    expect(nightlyDue(at, 2, 'Africa/Tripoli')).toBe(true);
    expect(nightlyDue(at, 3, 'Africa/Tripoli')).toBe(false);
    expect(nightlyDue(at, 2, 'Not/AZone')).toBe(false);
  });
});

describe('AUTO-02/03/04 wiring (static)', () => {
  const root = join(__dirname, '..');
  it('migration, mirror, module and routes are wired', () => {
    const migration = readFileSync(join(root, 'prisma/migrations/12701_auto02_04_automation_suite/migration.sql'), 'utf8');
    const mirror = readFileSync(join(root, '../../db/sql/12701_auto02_04_automation_suite.sql'), 'utf8');
    expect(mirror).toBe(migration);
    for (const table of ['automation_suite_settings', 'auto_sla_alerts', 'auto_compliance_packs', 'auto_reconciliation_runs']) {
      expect(migration).toContain(table);
    }
    expect(migration).toContain('FORCE ROW LEVEL SECURITY');
    const app = readFileSync(join(root, 'src/app.module.ts'), 'utf8');
    expect(app).toContain('AutomationSuiteController');
    expect(app).toContain('AutomationSuiteService');
    const controller = readFileSync(join(root, 'src/settings/automation-suite.controller.ts'), 'utf8');
    for (const route of ['settings/automation-suite', 'automation-suite/alert-decisions', 'automation-suite/runs',
      'automation-suite/compliance-packs/:id/pdf', 'automation-suite/reconciliation-runs']) {
      expect(controller).toContain(route);
    }
    const service = readFileSync(join(root, 'src/automation-suite/automation-suite.service.ts'), 'utf8');
    expect(service).toContain('auto_channel_queue');
    expect(service).toContain('slackDispatchQueued');
    expect(service).toContain('integration_conflicts_json');
  });
});

describe('activation readiness + durable nightly claim (12704)', () => {
  it('readiness fails without an absolute approval base and passes with one', () => {
    const bare = effectiveSettings({});
    expect(activationReadiness(bare, false).ready).toBe(false);
    const ready = effectiveSettings({ approval_link_base: 'https://pmis.example.ly' });
    const r = activationReadiness(ready, false);
    expect(r.ready).toBe(true);
    expect(r.checks.find((c) => c.key === 'reconciliation_auto_fix')?.detail).toContain('OFF');
    const jira = effectiveSettings({ approval_link_base: 'https://pmis.example.ly',
      jira: { enabled: true, base_url: 'https://jira.example.ly' } });
    expect(activationReadiness(jira, false).ready).toBe(false);
    expect(activationReadiness(jira, true).ready).toBe(true);
  });

  it('nightly claim is in the database, not process memory (restart-safe)', () => {
    const root = join(__dirname, '..');
    const service = readFileSync(join(root, 'src/automation-suite/automation-suite.service.ts'), 'utf8');
    expect(service).not.toContain('lastNightlyKey');
    expect(service).toContain('auto_suite_nightly_claim');
    expect(service).toContain('appBaseUrl');
    expect(service).toContain('teamsDispatchSystem');
    const mig = readFileSync(join(root, 'prisma/migrations/12704_automation_activation_seen/migration.sql'), 'utf8');
    const mirror = readFileSync(join(root, '../../db/sql/12704_automation_activation_seen.sql'), 'utf8');
    expect(mirror).toBe(mig);
    expect(mig).toContain('last_nightly_key');
    expect(mig).toContain('IS DISTINCT FROM');
    expect(mig).toContain('pmo_connector_seen');
    expect(mig).toContain('last_seen_at = now()');
    const controller = readFileSync(join(root, 'src/settings/automation-suite.controller.ts'), 'utf8');
    expect(controller).toContain('settings/automation-suite/readiness');
    expect(controller).toContain('settings/automation-suite/activate-all');
  });
});
