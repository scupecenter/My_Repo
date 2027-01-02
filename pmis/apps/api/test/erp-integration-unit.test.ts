import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { encryptSecret, parseEncKey } from '../src/common/totp';
import { ErpIntegrationService } from '../src/integrations/erp.service';
import { FakeDb, UNIT_ENC_KEY, UNIT_UUID, UNIT_UUID2, fakeAccess, fakeConfig, fakeDoor } from './unit-door-fakes';

// The outbound sender is exercised at the pinned-https seam: resolve and
// request are faked, everything else (signing, circuit, marking) is real.
const pinned = vi.hoisted(() => ({
  statusByHost: new Map<string, number>(),
  requests: [] as { url: string; headers: Record<string, string>; body: string }[],
  resolveError: null as string | null,
}));
vi.mock('../src/integrations/pinned-https', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/integrations/pinned-https')>();
  return {
    ...actual,
    resolveWebhookUrl: async (raw: string) => (pinned.resolveError
      ? { error: pinned.resolveError }
      : { target: { url: new URL(raw), host: new URL(raw).hostname, addresses: [{ address: '93.184.216.34', family: 4 as const }] } }),
    requestPinnedHttps: async (target: { url: URL }, opts: { headers: Record<string, string>; body: string }) => {
      pinned.requests.push({ url: target.url.toString(), headers: opts.headers, body: opts.body });
      return pinned.statusByHost.get(target.url.hostname) ?? 200;
    },
  };
});

const reason = { reason: 'unit test change' };

function setup(handler?: ConstructorParameters<typeof FakeDb>[0]) {
  const db = new FakeDb(handler);
  const access = fakeAccess();
  const runs = { start: vi.fn(async () => 'run-1'), finish: vi.fn(async () => undefined) };
  const svc = new ErpIntegrationService(db as never, fakeDoor(db), access, runs as never, fakeConfig());
  return { db, access, runs, svc };
}

describe('ErpIntegrationService admin doors (unit, fake door)', () => {
  it('every read door asks for admin.integrations view and returns the door json', async () => {
    const { svc, db, access } = setup();
    const reads: [string, () => Promise<unknown>][] = [
      ['integrations_global_json', () => svc.globalGet()],
      ['integration_connectors_json', () => svc.connectors()],
      ['integration_links_json', () => svc.links()],
      ['integration_circuits_json', () => svc.circuits()],
      ['integration_identities_json', () => svc.identitiesList(UNIT_UUID)],
      ['integration_identities_json', () => svc.identitiesList(undefined)],
      ['integration_value_maps_json', () => svc.valueMapsGet(UNIT_UUID)],
      ['integration_subscriptions_json', () => svc.subscriptions(undefined)],
      ['integration_edi_templates_json', () => svc.ediTemplates()],
      ['integration_runs_json', () => svc.runsList(UNIT_UUID)],
      ['integration_journal_json', () => svc.journal(undefined)],
      ['integration_deadletter_json', () => svc.deadLetter(UNIT_UUID)],
      ['integration_link_policies_json', () => svc.linkPoliciesGet(UNIT_UUID)],
      ['integration_reconciliation_json', () => svc.reconciliation(UNIT_UUID, 'cur')],
      ['integration_graph_json', () => svc.graph()],
      ['integration_ownership_json', () => svc.ownershipList('issues')],
      ['integration_conflicts_json', () => svc.conflicts(UNIT_UUID, 'open')],
      ['integration_rollback_preview', () => svc.rollbackPreview(UNIT_UUID)],
      ['integration_record_refs_json', () => svc.recordRefs(UNIT_UUID, 'issues')],
      ['integration_provenance_json', () => svc.provenance(UNIT_UUID)],
      ['integration_attachments_json', () => svc.attachments(UNIT_UUID, UNIT_UUID2)],
    ];
    for (const [fn, call] of reads) {
      await expect(call()).resolves.toEqual({ ok: true });
      expect(db.callsTo(fn).length).toBeGreaterThan(0);
    }
    expect(access.gates.every((g: unknown[]) => g[0] === 'admin.integrations' && g[1] === 'view')).toBe(true);
  });

  it('every write door validates its body, asks for edit and shapes the door call', async () => {
    const { svc, db, access } = setup((call) => {
      if (call.text.includes('admin_save_integration_link(')) return [{ j: { id: UNIT_UUID } }];
      if (call.text.includes('integration_link_policies_json')) return [{ j: { version: 3 } }];
      return [{ j: { ok: true } }];
    });
    await svc.globalPut('"2"', { value: { circuit: {} }, ...reason });
    await svc.registerConnector(undefined, {
      kind: 'sap', label_en: 'SAP', label_ar: 'ساب', category: 'erp', capabilities: ['pull'], ...reason,
    });
    await svc.registerConnector('"1"', {
      kind: 'sap', label_en: 'SAP', label_ar: 'ساب', category: 'erp', settings_key: 'erp.sap',
      owner_engine: 'integrations', enabled: true, ...reason,
    });
    // A link save carrying circuit settings also writes the policies door at its version.
    await expect(svc.saveLink(undefined, undefined, {
      code: 'erp-main', label: 'ERP', circuit: { failure_threshold: 5 }, ...reason,
    })).resolves.toEqual({ id: UNIT_UUID });
    expect(db.callsTo('admin_save_integration_link_policies')[0]?.values).toContain(3);
    await svc.saveLink(UNIT_UUID, '"4"', { code: 'erp-main', label: 'ERP', enabled: true, ...reason });
    await svc.circuitReset('erp:link', reason);
    await svc.archiveLink(UNIT_UUID, { archived: true, ...reason });
    await svc.revokeIdentity(UNIT_UUID, reason);
    await svc.saveValueMaps(UNIT_UUID, '"1"', {
      rows: [{ field_code: 'status', from_value: 'A', to_value: 'open' }], ...reason,
    });
    await svc.archiveSubscription(UNIT_UUID, { archived: false, ...reason });
    await svc.saveEdiTemplate(undefined, undefined, { code: 'edi-1', label: 'EDI', ...reason });
    await svc.saveEdiTemplate(UNIT_UUID, '"2"', {
      code: 'edi-1', label: 'EDI', direction: 'out', format: 'json', spec: { a: 1 }, enabled: true, ...reason,
    });
    await svc.archiveEdiTemplate(UNIT_UUID, { archived: true, ...reason });
    await svc.saveInboundLink(UNIT_UUID, '"1"', { link_id: UNIT_UUID2, match_mode: 'upsert', ...reason });
    await svc.runNow(UNIT_UUID, { kind: 'pull', ...reason });
    await svc.requeue(UNIT_UUID, reason);
    await svc.discard(UNIT_UUID, reason);
    await svc.requeueOutbox('123', reason);
    await svc.pauseLink(UNIT_UUID, reason);
    await svc.silenceLink(UNIT_UUID, { until: '2027-01-03T00:00:00.000Z', ...reason });
    await svc.linkPoliciesPut(UNIT_UUID, '"5"', { conflict_policy: 'queue', ...reason });
    await svc.ownershipPut({ register: 'issues', field: 'status', owner: 'erp', owner_warn_on_edit: true, ...reason });
    await svc.resolve(UNIT_UUID, { resolution: 'erp_wins', ...reason });
    await svc.rollback(UNIT_UUID, reason);
    expect(access.gates.every((g: unknown[]) => g[0] === 'admin.integrations' && g[1] === 'edit')).toBe(true);
    for (const fn of [
      'admin_save_integrations_global', 'admin_register_integration_connector', 'admin_integration_circuit_reset',
      'admin_archive_integration_link', 'admin_revoke_integration_identity', 'admin_save_integration_value_maps',
      'admin_archive_integration_subscription', 'admin_save_integration_edi_template',
      'admin_archive_integration_edi_template', 'admin_save_inbound_source_link', 'admin_integration_run_now',
      'admin_integration_requeue', 'admin_integration_discard', 'admin_integration_outbox_requeue',
      'admin_pause_integration_link', 'admin_silence_integration_link', 'admin_save_integration_ownership',
      'admin_resolve_integration_conflict', 'admin_integration_rollback',
    ]) expect(db.callsTo(fn).length, fn).toBeGreaterThan(0);
  });

  it('identity token is shown once and only its sha256 reaches the door', async () => {
    const { svc, db } = setup();
    const r = await svc.addIdentity({
      link_id: UNIT_UUID, label: 'caller', expires_at: '2028-01-01T00:00:00.000Z', ...reason,
    }) as { token: string };
    expect(r.token).toMatch(/^iit_[0-9a-f]{48}$/);
    const values = db.callsTo('admin_save_integration_identity')[0]!.values;
    expect(values).toContain(createHash('sha256').update(r.token).digest('hex'));
    expect(values).not.toContain(r.token);
  });

  it('subscription secret is sealed before the door, never sent in plain text', async () => {
    const { svc, db } = setup();
    await svc.saveSubscription(undefined, undefined, {
      link_id: UNIT_UUID, label: 'hook', target: 'https://erp.example.test/hook',
      secret: 'plain-secret', events: ['record.updated'], ...reason,
    });
    await svc.saveSubscription(UNIT_UUID, '"1"', {
      link_id: UNIT_UUID, label: 'hook', target: 'https://erp.example.test/hook',
      events: ['record.updated'], active: false, masked_fields: ['iban'], ...reason,
    });
    const [first, second] = db.callsTo('admin_save_integration_subscription');
    expect(first!.values.some((v) => typeof v === 'string' && v.includes('plain-secret'))).toBe(false);
    expect(first!.values.some((v) => typeof v === 'string' && v.length > 40)).toBe(true);
    expect(second!.values).toContain(null);
  });

  it('health merges the expiring-credentials radar; one link reads its own door', async () => {
    const { svc } = setup((call) => {
      if (call.text.includes('integration_credentials_expiring')) return [{ j: [{ id: 'c1' }] }];
      if (call.text.includes('integration_health_json')) return [{ j: { links: 2 } }];
      return [{ j: { link: 'one' } }];
    });
    await expect(svc.health()).resolves.toEqual({ links: 2, expiring: [{ id: 'c1' }] });
    await expect(svc.health(UNIT_UUID)).resolves.toEqual({ link: 'one' });
  });

  it('reconcile opens a run, compares through the door and finishes the run', async () => {
    const { svc, db } = setup((call) => {
      if (call.text.includes('admin_integration_run_now')) return [{ j: { id: UNIT_UUID2 } }];
      if (call.text.includes('integration_reconcile(')) return [{ j: { conflicts: 1 } }];
      return [{ j: { ok: true } }];
    });
    await expect(svc.reconcile(UNIT_UUID, {
      register_key: 'issues', rows: [{ ref: 'R-1', fields: { status: 'open' } }], ...reason,
    })).resolves.toEqual({ conflicts: 1 });
    expect(db.doorNames()).toEqual([
      'admin_integration_run_now', 'integration_reconcile', 'integration_run_finish',
    ]);
  });

  it('feed clamps cursor and limit to safe integers and picks the feed function', async () => {
    const { svc, db } = setup();
    await svc.feed('delta', 'issues', '12', '50');
    await svc.feed('tombstones', undefined, 'not-a-number', '99999');
    const [delta, tomb] = db.callsTo('_feed(');
    expect(delta!.text).toContain('integration_delta_feed');
    expect(delta!.values).toEqual(['issues', '12', '50']);
    expect(tomb!.text).toContain('integration_tombstone_feed');
    expect(tomb!.values).toEqual([null, '0', '500']);
  });

  it('refuses a non-numeric outbox id and an invalid body before any door call', async () => {
    const { svc, db } = setup();
    await expect(svc.requeueOutbox('abc', reason)).rejects.toThrow('not an id');
    await expect(svc.saveLink(undefined, undefined, { code: 'BAD CODE', label: 'x', ...reason })).rejects.toThrow();
    await expect(svc.globalPut(undefined, { value: {}, ...reason })).rejects.toThrow();
    expect(db.calls).toHaveLength(0);
  });

  it('a denied admin gate stops the door call', async () => {
    const db = new FakeDb();
    const access = fakeAccess({ requireAdmin: async () => { throw new Error('denied'); } });
    const svc = new ErpIntegrationService(db as never, fakeDoor(db), access,
      { start: async () => 'r', finish: async () => undefined } as never, fakeConfig());
    await expect(svc.links()).rejects.toThrow('denied');
    expect(db.calls).toHaveLength(0);
  });
});

describe('ErpIntegrationService tick and outbound drain (unit)', () => {
  it('runs claimed push/health/unknown runs, fans out, defers an open circuit and marks deliveries', async () => {
    pinned.requests.length = 0;
    pinned.statusByHost.clear();
    pinned.statusByHost.set('erp.example.test', 200);
    pinned.statusByHost.set('down.example.test', 500);
    let claimedOnce = false;
    const sealed = encryptSecret(parseEncKey(UNIT_ENC_KEY)!, 'd-signed', Buffer.from('hook-secret', 'utf8'));
    const { svc, db, runs } = setup((call) => {
      const t = call.text;
      if (t.includes('integration_tick')) {
        return [{ j: { claimed: [
          { id: UNIT_UUID, link_id: UNIT_UUID2, kind: 'push' },
          { id: UNIT_UUID2, link_id: UNIT_UUID, kind: 'health' },
          { id: UNIT_UUID, link_id: UNIT_UUID, kind: 'pull' },
        ] } }];
      }
      if (t.includes('integration_outbox_claim')) return claimedOnce ? [] : [{ id: '1' }, { id: '2' }];
      if (t.includes('integration_outbound_fanout') && call.values[0] === '2') throw new Error('poison row');
      if (t.includes('integration_outbound_claim')) {
        if (claimedOnce) return [];
        claimedOnce = true;
        return [
          { id: 'd-signed', link_id: 'link-a', target: 'https://erp.example.test/hook', secret_enc: sealed, payload: { id: 'd-signed' }, attempts: 0, retry: null },
          { id: 'd-down', link_id: 'link-a', target: 'https://down.example.test/hook', secret_enc: null, payload: {}, attempts: 1, retry: null },
          { id: 'd-none', link_id: 'link-a', target: null, secret_enc: null, payload: {}, attempts: 0, retry: null },
          { id: 'd-defer', link_id: 'link-open', target: 'https://erp.example.test/hook', secret_enc: null, payload: {}, attempts: 0, retry: null },
        ];
      }
      if (t.includes('integration_circuit_allow')) {
        return [{ j: call.values[0] === 'erp:link-open' ? { allowed: false, retry_after_seconds: 30 } : { allowed: true } }];
      }
      if (t.includes('integration_link_health_json')) return [{ j: { healthy: true } }];
      return [{ j: { ok: true } }];
    });
    (svc as unknown as { tick: () => void }).tick();
    await (svc as unknown as { busy: Promise<unknown> }).busy;

    // Fan-out: the poison row is recorded as failed, the good row is done.
    expect(db.callsTo('integration_outbox_fail')[0]?.values).toEqual(['2', 'poison row']);
    expect(db.callsTo('integration_outbox_done')[0]?.values).toEqual([[1]]);
    // The signed delivery carries the HMAC signature and delivery id.
    const signedReq = pinned.requests.find((r) => r.headers['x-delivery-id'] === 'd-signed');
    expect(signedReq?.headers['x-integration-signature']).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(signedReq?.headers['x-integration-timestamp']).toMatch(/^\d+$/);
    // Open circuit defers without an attempt; the rest are marked ok/failed.
    expect(db.callsTo('integration_circuit_defer')).toHaveLength(1);
    const marks = db.callsTo('integration_outbound_mark').map((c) => [c.values[0], c.values[1], c.values[2], c.values[3]]);
    expect(marks).toContainEqual(['d-signed', true, 200, null]);
    expect(marks).toContainEqual(['d-down', false, 500, 'HTTP 500']);
    expect(marks).toContainEqual(['d-none', false, null, 'no_target']);
    // Health run stored, pull run finished failed as not certified, send run recorded.
    expect(db.callsTo('integration_link_health_store')).toHaveLength(1);
    const finishes = db.callsTo('integration_run_finish').map((c) => c.values);
    expect(finishes.some((v) => v.includes('connector_not_certified'))).toBe(true);
    expect(runs.finish).toHaveBeenCalled();
  });

  it('a claim failure ends the drain quietly and an empty claim sends nothing', async () => {
    const failing = setup((call) => {
      if (call.text.includes('integration_tick')) return [{ j: { claimed: [{ id: UNIT_UUID, link_id: UNIT_UUID2, kind: 'push' }] } }];
      if (call.text.includes('integration_outbox_claim')) return [];
      if (call.text.includes('integration_outbound_claim')) throw new Error('claim down');
      return [{ j: { ok: true } }];
    });
    (failing.svc as unknown as { tick: () => void }).tick();
    await (failing.svc as unknown as { busy: Promise<unknown> }).busy;
    expect(failing.db.callsTo('integration_outbound_mark')).toHaveLength(0);

    const empty = setup((call) => {
      if (call.text.includes('integration_tick')) return [{ j: { claimed: 'not-an-array' } }];
      if (call.text.includes('integration_outbox_claim')) return [];
      if (call.text.includes('integration_outbound_claim')) return [];
      return [{ j: { ok: true } }];
    });
    (empty.svc as unknown as { tick: () => void }).tick();
    await (empty.svc as unknown as { busy: Promise<unknown> }).busy;
    expect(empty.runs.start).not.toHaveBeenCalled();
  });

  it('a refused target URL is a failed delivery with the refusal as its error', async () => {
    pinned.resolveError = 'private address refused';
    try {
      const { svc, db } = setup((call) => {
        if (call.text.includes('integration_tick')) return [{ j: { claimed: [{ id: UNIT_UUID, link_id: UNIT_UUID2, kind: 'push' }] } }];
        if (call.text.includes('integration_outbox_claim')) return [];
        if (call.text.includes('integration_outbound_claim')) {
          return [{ id: 'd-x', link_id: 'link-a', target: 'https://10.0.0.1/hook', secret_enc: null, payload: {}, attempts: 0, retry: null }];
        }
        if (call.text.includes('integration_circuit_allow')) return [{ j: { allowed: true } }];
        return [{ j: { ok: true } }];
      });
      (svc as unknown as { tick: () => void }).tick();
      await (svc as unknown as { busy: Promise<unknown> }).busy;
      const mark = db.callsTo('integration_outbound_mark')[0];
      expect(mark?.values).toEqual(['d-x', false, null, 'private address refused']);
    } finally {
      pinned.resolveError = null;
    }
  });
});
