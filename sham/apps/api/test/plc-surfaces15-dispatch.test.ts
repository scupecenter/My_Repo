import { describe, expect, it } from 'vitest';
import { PLC15_OPS, runPlc15 } from '../src/pmo-path/plc-surfaces15/surfaces15.dispatch';
import { PLC15_ITEMS, PLC15_ITEM_MODULE, plc15Module } from '../src/pmo-path/plc-surfaces15/persisted';

/** Acceptance: PLC-126..PLC-140 decisions, one typed operation per item. */
function fakeStore(seed: Array<Record<string, unknown>> = []) {
  const records = [...seed];
  let n = 0;
  return {
    records,
    require: () => undefined,
    listRecords: async (item: string, kind?: string | null, status?: string | null) =>
      records.filter((r) => r.item_code === item && (!kind || r.kind === kind) && (!status || r.status === status)),
    getRecord: async (id: string) => {
      const r = records.find((x) => x.id === id);
      if (!r) throw new Error('not found');
      return r;
    },
    saveRecord: async (input: Record<string, unknown>) => {
      const r = { id: `rec-${++n}`, item_code: input.item, kind: input.kind, status: input.status ?? 'open',
        title: input.title ?? '', payload: input.payload ?? {}, links: input.links ?? [],
        owner_id: 'user-1', version: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      records.push(r);
      return r;
    },
    notify: async () => ({}),
    tick: async () => ({}),
  };
}
const ctx = { auth: {}, scope: { user_id: 'user-1', roles: [], regions: null, is_admin: false },
  grants: ['deliverables.view', 'deliverables.edit', 'deliverables.approve', 'reports.view', 'reports.export'] } as never;
const settings = { retentionDays: 3650, shareLinkMaxHours: 72, offlineDraftMaxHours: 168,
  metricsExcludeDrafts: true, webhookExternalWrite: false,
  settingsPrecedence: ['global', 'tenant', 'project', 'role', 'user'] };
const run = (op: string, body: Record<string, unknown>, seed: Array<Record<string, unknown>> = []) =>
  runPlc15(fakeStore(seed) as never, ctx, op, body, settings) as Promise<Record<string, unknown>>;

describe('plc surfaces15 slice', () => {
  it('covers exactly PLC-126..PLC-140, one operation each', () => {
    expect(PLC15_OPS.map((o) => o.item)).toEqual(
      Array.from({ length: 15 }, (_, i) => `PLC-${126 + i}`));
  });
  it('one item definition: service items, permission modules and dispatch agree', () => {
    const expected = Array.from({ length: 15 }, (_, i) => `PLC-${126 + i}`);
    expect([...PLC15_ITEMS]).toEqual(expected);
    expect(Object.keys(PLC15_ITEM_MODULE)).toEqual(expected);
    expect(PLC15_OPS.map((o) => o.item)).toEqual(expected);
    for (const item of expected) expect(plc15Module(item)).toBe(PLC15_ITEM_MODULE[item]);
  });
  it('PLC-126 locked higher level cannot be relaxed; conflict blocks', async () => {
    expect((await run('settings-catalogue', { category: 'gates', lockedHigher: true, attemptedRelax: true })).decision)
      .toBe('refused_locked_higher');
    expect((await run('settings-catalogue', { category: 'gates', conflictSources: 'a,b' })).decision)
      .toBe('blocked_precedence_conflict');
    const ok = await run('settings-catalogue', { category: 'templates' });
    expect(ok.decision).toBe('catalogue_ready');
    expect((ok.catalogue as string[]).length).toBe(16);
  });
  it('PLC-127 submit needs preview, owner and scope; import needs preview', async () => {
    const blocked = await run('creation-surface', { template: 'telecom', action: 'submit', channel: 'web' });
    expect(blocked.decision).toBe('blocked_missing');
    expect(blocked.missing).toEqual(expect.arrayContaining(['owner', 'scope', 'preview']));
    expect((await run('creation-surface', { template: 'telecom', action: 'submit', previewed: true, owner: 'o', scope: 's', channel: 'mobile' })).decision)
      .toBe('submit_ready');
  });
  it('PLC-128 next gate blocked by missing evidence', async () => {
    expect((await run('project-surface', { project: 'PMIS', stage: 'build', nextGate: 'G2', missingEvidence: 'photo,permit' })).decision)
      .toBe('gate_blocked_evidence');
    expect((await run('project-surface', { project: 'PMIS', stage: 'build', nextGate: 'G2' })).decision)
      .toBe('gate_ready');
  });
  it('PLC-129 dashboard health and role-scoped sections', async () => {
    const r = await run('dashboard-surface', { role: 'viewer', overdueGates: 1, overdueMilestones: 0, deviationPoints: 0, openRisks: 0, openQc: 0, decisionsDue: 0 });
    expect(r.health).toBe(90);
    expect(r.sections).toEqual(['health', 'stage', 'next-gate']);
  });
  it('PLC-130 export needs version, snapshot and authorization', async () => {
    expect((await run('report-surface', { report: 'r', exportFormat: 'pdf' })).decision).toBe('export_blocked');
    expect((await run('report-surface', { report: 'r', definitionVersion: 'v3', snapshotId: 's1', authorized: true, exportFormat: 'pdf' })).decision)
      .toBe('export_ready');
  });
  it('PLC-131 message converts only by explicit authorized action', async () => {
    expect((await run('connect-surface', { message: 'm', convertTo: 'task', explicitAction: false })).decision)
      .toBe('refused_no_explicit_action');
    expect((await run('connect-surface', { message: 'm', convertTo: 'decision', explicitAction: true })).decision)
      .toBe('converted_decision');
  });
  it('PLC-132 context banner needs stage, gate and WBS; reference only', async () => {
    const r = await run('context-surface', { recordType: 'contract', recordId: 'c1', stage: 'build' });
    expect(r.decision).toBe('context_incomplete');
    expect(r.parallelCopy).toBe(false);
    expect((await run('context-surface', { recordType: 'ask', recordId: 'a1', stage: 'build', gate: 'G2', wbs: '1.2' })).decision)
      .toBe('context_visible');
  });
  it('PLC-133 legal hold blocks destruction even when approved', async () => {
    const r = await run('retention', { recordKind: 'evidence', ageDays: 9999, legalHold: true, approvedDestruction: true, certificate: 'cert', signatureFingerprint: 'fp' });
    expect(r.decision).toBe('destruction_blocked');
    expect(r.blockers).toContain('legal-hold');
    expect((await run('retention', { recordKind: 'audit', ageDays: 9999, approvedDestruction: true, certificate: 'cert', signatureFingerprint: 'fp' })).decision)
      .toBe('destruction_allowed');
  });
  it('PLC-134 permission is server-checked from real grants', async () => {
    expect((await run('permission-check', { action: 'approve', scopeLevel: 'stage', surface: 'api' })).decision)
      .toBe('allowed_server_checked');
    expect((await run('permission-check', { action: 'administer', scopeLevel: 'system', surface: 'external' })).decision)
      .toBe('denied_server_checked');
  });
  it('PLC-135 external sees only published; expiry capped; membership is not gate approval', async () => {
    expect((await run('share-link', { external: true, published: false, expiresHours: 24 })).decision)
      .toBe('external_not_published');
    const capped = await run('share-link', { external: true, published: true, expiresHours: 999 });
    expect(capped.decision).toBe('expiry_capped');
    expect(capped.expiresHours).toBe(72);
    expect(capped.membershipGrantsGateApproval).toBe(false);
    expect((await run('share-link', { revoke: true })).decision).toBe('revoked');
  });
  it('PLC-136 offline mobile: drafts/evidence only, never gate decisions', async () => {
    for (const action of ['approve', 'activate', 'publish', 'gate-decision']) {
      expect((await run('mobile-surface', { offline: true, action })).decision).toBe('refused_offline');
    }
    expect((await run('mobile-surface', { offline: true, action: 'evidence' })).decision).toBe('allowed');
  });
  it('PLC-137 local draft: encrypted, bound, unexpired, fingerprint; no silent send', async () => {
    const r = await run('local-draft', { encrypted: false, userBound: true, deviceBound: true, ageHours: 1, fingerprintMatch: true });
    expect(r.decision).toBe('resume_blocked');
    expect(r.silentSend).toBe(false);
    expect((await run('local-draft', { encrypted: true, userBound: true, deviceBound: true, ageHours: 999, fingerprintMatch: true })).blockers)
      .toContain('expired');
    expect((await run('local-draft', { encrypted: true, userBound: true, deviceBound: true, ageHours: 1, fingerprintMatch: true })).decision)
      .toBe('resume_revalidate');
  });
  it('PLC-138 conflict needs Diff; partial failure is not batch success', async () => {
    expect((await run('sync-conflict', { items: 'a:ok', conflict: true })).decision).toBe('diff_required');
    const partial = await run('sync-conflict', { items: 'a:ok\nb:failed' });
    expect(partial.decision).toBe('partial_failure');
    expect(partial.batchSuccess).toBe(false);
    expect((await run('sync-conflict', { items: 'a:ok\nb:ok' })).decision).toBe('synced');
  });
  it('PLC-139 metrics exclude drafts and warn on mixed versions', async () => {
    const r = await run('metrics', { stages: 6, gatesPassed: 3, gatesTotal: 4, milestonesDone: 1, milestonesTotal: 2, versionsMixed: true, draftsIncluded: true });
    expect(r.gatePct).toBe(75);
    expect(r.milestonePct).toBe(50);
    expect(r.warnings).toEqual(expect.arrayContaining(['versions-mixed', 'drafts-excluded-from-operational']));
    expect(r.draftsInOperational).toBe(false);
  });
  it('PLC-140 webhook: signed, no external write, replay has no duplicate effect', async () => {
    expect((await run('webhook-api', { eventType: 'approved', sensitivity: 'internal', signed: true, externalWrite: true })).decision)
      .toBe('refused_external_write');
    expect((await run('webhook-api', { eventType: 'approved', sensitivity: 'internal', signed: false })).decision)
      .toBe('refused_unsigned');
    const seed = [{ id: 'r1', item_code: 'PLC-140', kind: 'webhook-api', status: 'done',
      payload: { idempotencyKey: 'k1' }, links: [], version: 1,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString() }];
    expect((await run('webhook-api', { eventType: 'approved', sensitivity: 'internal', signed: true, idempotencyKey: 'k1' }, seed)).decision)
      .toBe('duplicate_noop');
    expect((await run('webhook-api', { eventType: 'escalated', sensitivity: 'confidential', signed: true, idempotencyKey: 'k2' })).decision)
      .toBe('event_recorded');
  });
});
