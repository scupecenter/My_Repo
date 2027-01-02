import { describe, expect, it, vi } from 'vitest';
import { AutomationSuiteService } from '../src/automation-suite/automation-suite.service';
import { signApprovalToken } from '../src/automation-suite/automation-suite.rules';
import {
  FakeDb, UNIT_CONTEXT_KEY, UNIT_UUID, adminAuth, fakeAccess, fakeConfig, fakeDoor, refusal,
} from './unit-door-fakes';

// Jira REST is exercised at the pinned-https seam: resolve and request are
// faked, token unsealing, URL shaping and diffing run for real.
const pinned = vi.hoisted(() => ({
  status: 200,
  body: '{"issues":[]}',
  resolveError: null as string | null,
  requests: [] as { url: string; headers: Record<string, string> }[],
}));
vi.mock('../src/integrations/pinned-https', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/integrations/pinned-https')>();
  return {
    ...actual,
    resolveWebhookUrl: async (raw: string) => (pinned.resolveError
      ? { error: pinned.resolveError }
      : { target: { url: new URL(raw), host: new URL(raw).hostname, addresses: [{ address: '93.184.216.34', family: 4 as const }] } }),
    requestPinnedHttpsBody: async (target: { url: URL }, opts: { headers: Record<string, string> }) => {
      pinned.requests.push({ url: target.url.toString(), headers: opts.headers });
      return { status: pinned.status, body: Buffer.from(pinned.body) };
    },
  };
});

const reason = { reason: 'unit test change' };
const ENABLED = {
  predictive_enabled: true,
  compliance_enabled: true,
  reconciliation_enabled: true,
  approval_link_base: 'https://app.example.test',
};

function setup(over: {
  config?: Record<string, unknown>;
  candidates?: Record<string, unknown>[];
  packs?: Record<string, unknown>[];
  snapshot?: Record<string, unknown>[];
  conflicts?: unknown[];
  pdfFails?: boolean;
  notifyFails?: boolean;
} = {}) {
  const state = {
    config: (over.config ?? {}) as Record<string, unknown>,
    version: 3,
    sealedJira: null as string | null,
    records: [] as { name: string; values: unknown[] }[],
  };
  const db = new FakeDb((call) => {
    const t = call.text;
    const v = call.values;
    const j = (value: unknown) => [{ j: value }];
    if (t.includes('auto_suite_settings_json')) {
      return j({ config: state.config, version: state.version, has_jira_token: state.sealedJira !== null });
    }
    if (t.includes('auto_suite_settings_save')) {
      state.config = JSON.parse(String(v[0]));
      if (typeof v[1] === 'string') state.sealedJira = v[1];
      if (v[2] === true) state.sealedJira = null;
      state.version += 1;
      return j({ config: state.config, version: state.version, has_jira_token: state.sealedJira !== null });
    }
    if (t.includes('auto_suite_jira_secret')) return j(state.sealedJira);
    if (t.includes('auto_sla_candidates')) return j({ candidates: over.candidates ?? [] });
    if (t.includes('auto_sla_alert_record')) {
      state.records.push({ name: 'alert', values: v });
      return j(v[1] === 'dup-1' ? { created: false } : { created: true, id: UNIT_UUID });
    }
    if (t.includes('auto_sla_alert_channels')) {
      state.records.push({ name: 'channels', values: v });
      return j({ ok: true });
    }
    if (t.includes('auto_channel_queue')) {
      state.records.push({ name: 'queue', values: v });
      return j({ queued: true });
    }
    if (t.includes('auto_sla_alert_approve')) return j({ approved: true, action: v[2] });
    if (t.includes('auto_compliance_discover')) return j({ discovered: (over.packs ?? []).length });
    if (t.includes('auto_compliance_pending')) return j({ packs: over.packs ?? [] });
    if (t.includes('auto_compliance_complete')) {
      state.records.push({ name: 'pack-complete', values: v });
      return j({ archived: true });
    }
    if (t.includes('auto_compliance_fail')) {
      state.records.push({ name: 'pack-fail', values: v });
      return j({ failed: true });
    }
    if (t.includes('auto_compliance_pdf')) {
      return j({ title: 'Pack', sha256: 'ab'.repeat(32), pdf_base64: Buffer.from('%PDF-x').toString('base64') });
    }
    if (t.includes('auto_pmis_snapshot')) return j({ items: over.snapshot ?? [] });
    if (t.includes('integration_conflicts_json')) return j({ conflicts: over.conflicts ?? [] });
    if (t.includes('auto_reconciliation_record')) {
      state.records.push({ name: 'reconcile', values: v });
      return j({ run_id: UNIT_UUID, status: v[0] ?? 'clean' });
    }
    if (t.includes('auto_suite_nightly_claim')) return j({ claimed: true });
    return j({ ok: true, items: [] });
  });
  const access = fakeAccess();
  const dispatched: string[] = [];
  const external = {
    slackDispatchQueued: async () => {
      if (over.notifyFails) throw new Error('slack down');
      dispatched.push('slack');
    },
    teamsDispatchSystem: async () => {
      if (over.notifyFails) throw new Error('teams down');
      dispatched.push('teams');
    },
  };
  const pdf = {
    renderHtml: async () => {
      if (over.pdfFails) throw new Error('chromium off');
      return Buffer.from('%PDF-rendered');
    },
  };
  const svc = new AutomationSuiteService(
    db as never, access, { require: async () => undefined } as never,
    external as never, pdf as never, fakeDoor(db), fakeConfig(),
  );
  return { db, access, state, dispatched, svc };
}

describe('AutomationSuiteService settings (unit)', () => {
  it('getSettings/readiness merge defaults and report the separate switches', async () => {
    const { svc, access } = setup();
    const got = await svc.getSettings(adminAuth);
    expect(got).toMatchObject({ version: 3, has_jira_token: false });
    expect((got.config as Record<string, unknown>).predictive_enabled).toBe(false);
    const ready = await svc.readiness(adminAuth);
    expect(ready).toMatchObject({ ready: true, reconciliation_enabled: false });
    expect(access.gates).toEqual([
      ['admin.settings', 'view'], ['admin.settings', 'view'],
    ]);
  });

  it('activateAll refuses while readiness fails, then activates predictive+compliance only', async () => {
    const blocked = setup({ config: { channels: { in_app: false, teams: false, slack: false } } });
    await refusal(blocked.svc.activateAll(adminAuth, reason), /channel/);
    const { svc, state, db } = setup();
    const out = await svc.activateAll(adminAuth, reason);
    expect(out).toMatchObject({ activated: true, version: 4 });
    expect(state.config).toMatchObject({ predictive_enabled: true, compliance_enabled: true, reconciliation_enabled: false });
    expect(db.callsTo('log_audit_write')).toHaveLength(1);
  });

  it('saveSettings seals the Jira token, validates the https base, clears on request', async () => {
    const { svc, state } = setup();
    await refusal(svc.saveSettings(adminAuth, '*', {
      ...reason, config: { jira: { enabled: true, base_url: 'http://jira.example.test' } },
    }), /https Jira base URL/);
    const saved = await svc.saveSettings(adminAuth, '"3"', {
      ...reason,
      config: { jira: { enabled: true, base_url: 'https://jira.example.test', email: 'ops@example.test' } },
      jira_token: 'jira-secret-token',
    });
    expect(saved).toMatchObject({ has_jira_token: true });
    expect(state.sealedJira).toBeTruthy();
    expect(state.sealedJira).not.toContain('jira-secret-token');
    expect(JSON.stringify(saved)).not.toContain('jira-secret-token');
    const cleared = await svc.saveSettings(adminAuth, '*', {
      ...reason, config: {}, clear_jira_token: true,
    });
    expect(cleared).toMatchObject({ has_jira_token: false });
  });

  it('gate watch, alert list, pack list/pdf and run list go through their doors', async () => {
    const { svc, db } = setup();
    await svc.saveGateWatch({
      ...reason, gate_key: 'gate-1', subject_id: 'p1', title: 'Gate', due_at: '2027-02-01T00:00:00Z',
    });
    await svc.listAlerts('open');
    await svc.listAlerts(undefined);
    await svc.listPacks();
    const pdf = await svc.packPdf(UNIT_UUID);
    expect(pdf.pdf.toString()).toBe('%PDF-x');
    await refusal(svc.packPdf('not-a-uuid'), /does not exist|not visible/);
    await svc.listRuns();
    expect(db.doorNames()).toEqual(expect.arrayContaining([
      'auto_gate_watch_save', 'auto_sla_alerts_json', 'auto_compliance_packs_json',
      'auto_compliance_pdf', 'auto_reconciliation_runs_json',
    ]));
  });
});

describe('AutomationSuiteService predictive scan and approval (unit)', () => {
  const candidates = [
    { source_kind: 'ptw', source_id: 'ptw-1', title: 'Permit', hours_left: 10, expires_at: '2027-01-03T00:00:00Z', approver_id: UNIT_UUID },
    { source_kind: 'dlp_warranty', source_id: 'dup-1', title: 'Warranty', hours_left: 30, expires_at: '2027-01-04T00:00:00Z', approver_id: null },
    { source_kind: 'unknown_kind', source_id: 'x-1', title: 'Other', hours_left: 5, expires_at: '2027-01-03T00:00:00Z', approver_id: null },
    { source_kind: 'hse_certificate', source_id: 'hse-1', title: 'Cert', hours_left: 500, expires_at: '2027-02-01T00:00:00Z', approver_id: null },
  ];

  it('disabled scan is a no-op; enabled scan records, queues channels and skips dupes', async () => {
    const off = setup({ candidates });
    await expect(off.svc.scanPredictive()).resolves.toEqual({ enabled: false, created: 0, candidates: 0 });
    const { svc, state, dispatched } = setup({ config: ENABLED, candidates });
    await expect(svc.scanPredictive()).resolves.toEqual({ enabled: true, created: 1, candidates: 4 });
    expect(dispatched.sort()).toEqual(['slack', 'teams']);
    const channels = state.records.find((r) => r.name === 'channels');
    expect(JSON.parse(String(channels?.values[1]))).toMatchObject({
      in_app: true, mobile: true, teams: 'queued', slack: 'queued',
    });
    const queued = state.records.filter((r) => r.name === 'queue');
    expect(String(queued[0]?.values[2])).toContain('/automation-suite/approve?token=');
  });

  it('channel dispatch failure is recorded per channel, not fatal', async () => {
    const { svc, state } = setup({ config: ENABLED, candidates: [candidates[0]!], notifyFails: true });
    await expect(svc.scanPredictive()).resolves.toMatchObject({ created: 1 });
    const channels = state.records.find((r) => r.name === 'channels');
    expect(JSON.parse(String(channels?.values[1]))).toMatchObject({
      teams: 'failed: teams down', slack: 'failed: slack down',
    });
  });

  it('one-tap approval verifies the HMAC token and refuses forged/expired links', async () => {
    const { svc } = setup({ config: ENABLED });
    const token = signApprovalToken(UNIT_CONTEXT_KEY, {
      alert_id: UNIT_UUID, nonce: 'nonce-1', exp: Math.floor(Date.now() / 1000) + 3600,
    });
    await expect(svc.approve(adminAuth, { token, action: 'approve' }))
      .resolves.toMatchObject({ approved: true, action: 'approve' });
    await refusal(svc.approve(adminAuth, { token: `${token}x` }), /invalid or expired/);
    const expired = signApprovalToken(UNIT_CONTEXT_KEY, {
      alert_id: UNIT_UUID, nonce: 'n', exp: Math.floor(Date.now() / 1000) - 10,
    });
    await refusal(svc.approve(adminAuth, { token: expired, action: 'dismiss' }), /invalid or expired/);
  });
});

describe('AutomationSuiteService compliance packs (unit)', () => {
  const packs = [
    { id: UNIT_UUID, trigger_kind: 'committee', title: 'Committee pack', manifest: { minutes: 'm', decision: { ok: true } } },
    { id: '[UUID_PLACEHOLDER_1]', trigger_kind: 'stage_gate', title: 'Gate pack', manifest: {} },
  ];

  it('disabled build is a no-op; enabled build archives signed packs', async () => {
    const off = setup({ packs });
    await expect(off.svc.buildPacks()).resolves.toEqual({ enabled: false, discovered: 0, archived: 0 });
    const { svc, state } = setup({ config: ENABLED, packs });
    await expect(svc.buildPacks()).resolves.toEqual({ enabled: true, discovered: 2, archived: 2 });
    const done = state.records.filter((r) => r.name === 'pack-complete');
    expect(done).toHaveLength(2);
    expect(Buffer.from(String(done[0]?.values[1]), 'base64').toString()).toBe('%PDF-rendered');
    expect(String(done[0]?.values[2])).toMatch(/^[0-9a-f]{64}$/);
    expect(String(done[0]?.values[3]).length).toBeGreaterThan(20);
  });

  it('PDF engine failure falls back to the minimal PDF; disabled triggers are skipped', async () => {
    const { svc, state } = setup({
      config: { ...ENABLED, compliance_triggers: { committee: true, stage_gate: false, project_closure: true } },
      packs, pdfFails: true,
    });
    await expect(svc.buildPacks()).resolves.toMatchObject({ archived: 1 });
    const done = state.records.find((r) => r.name === 'pack-complete');
    expect(Buffer.from(String(done?.values[1]), 'base64').toString()).toContain('%PDF-1.4');
  });
});

describe('AutomationSuiteService reconciliation (unit)', () => {
  it('disabled reconcile is a no-op; clean run records silently', async () => {
    const off = setup();
    await expect(off.svc.reconcile()).resolves.toEqual({ enabled: false, diff_count: 0, notified: false });
    const { svc, state } = setup({ config: ENABLED, snapshot: [], conflicts: [] });
    const out = await svc.reconcile();
    expect(out).toMatchObject({ enabled: true, status: 'clean' });
    expect((out.report as Record<string, unknown>).diffs).toEqual([]);
    expect(state.records.find((r) => r.name === 'queue')).toBeUndefined();
  });

  it('differences from ERP conflicts notify both report channels', async () => {
    const { svc, state, dispatched } = setup({
      config: ENABLED,
      snapshot: [{ key: 'r1', register_key: 'issues', status: 'open', jira_key: null, erp_ref: 'e1' }],
      conflicts: [{ id: 'c1', state: 'open', register_key: 'issues' }, { id: 'c2', state: 'resolved' }],
    });
    const out = await svc.reconcile();
    expect(out).toMatchObject({ status: 'differences' });
    expect((out.report as { diffs: unknown[] }).diffs).toHaveLength(1);
    expect(dispatched.sort()).toEqual(['slack', 'teams']);
    expect(state.records.filter((r) => r.name === 'queue')).toHaveLength(2);
  });

  it('Jira issues diff against the snapshot with the sealed token aboard', async () => {
    pinned.requests = [];
    pinned.status = 200;
    pinned.resolveError = null;
    pinned.body = JSON.stringify({
      issues: [
        { key: 'OPS-1', fields: { status: { name: 'Done' }, summary: 'Linked' } },
        { key: 'OPS-2', fields: { status: { name: 'Open' }, summary: 'Unlinked' } },
        { key: '', fields: {} },
      ],
    });
    const { svc } = setup({
      config: {
        ...ENABLED,
        jira: { enabled: true, base_url: 'https://jira.example.test/', email: 'ops@example.test' },
      },
      snapshot: [{ key: 'r1', register_key: 'issues', status: 'open', jira_key: 'OPS-1', erp_ref: null }],
      conflicts: [],
    });
    await svc.saveSettings(adminAuth, '*', {
      ...reason,
      config: { ...ENABLED, jira: { enabled: true, base_url: 'https://jira.example.test/', email: 'ops@example.test' } },
      jira_token: 'jira-secret-token',
    });
    const out = await svc.reconcile();
    const diffs = (out.report as { diffs: { kind: string }[] }).diffs;
    expect(diffs.map((d) => d.kind).sort()).toEqual(['missing_in_pmis', 'status_mismatch']);
    expect(pinned.requests[0]?.url).toContain('https://jira.example.test/rest/api/3/search/jql');
    expect(pinned.requests[0]?.headers.Authorization).toMatch(/^Basic /);
    expect(pinned.requests[0]?.headers.Authorization).not.toContain('jira-secret-token');
  });

  it('Jira failures record a failed run and surface 502', async () => {
    pinned.status = 503;
    pinned.body = '{}';
    const { svc, state } = setup({
      config: { ...ENABLED, jira: { enabled: true, base_url: 'https://jira.example.test' } },
    });
    await svc.saveSettings(adminAuth, '*', {
      ...reason,
      config: { ...ENABLED, jira: { enabled: true, base_url: 'https://jira.example.test' } },
      jira_token: 'tok',
    });
    await refusal(svc.reconcile(), /Jira answered 503/);
    expect(String(state.records.find((r) => r.name === 'reconcile')?.values[0])).toContain('Jira answered 503');
    pinned.status = 200;
    pinned.resolveError = 'private address refused';
    await refusal(svc.reconcile(), /Jira URL refused/);
    pinned.resolveError = null;
  });

  it('runNow runs all three slices and contains a reconciliation failure', async () => {
    const { svc } = setup({
      config: { ...ENABLED, jira: { enabled: true, base_url: 'https://jira.example.test' } },
      candidates: [], packs: [],
    });
    const out = await svc.runNow(adminAuth, reason);
    expect(out.predictive).toMatchObject({ enabled: true, created: 0 });
    expect(out.compliance).toMatchObject({ enabled: true, archived: 0 });
    expect(out.reconciliation).toMatchObject({ error: expect.any(String) });
  });
});
