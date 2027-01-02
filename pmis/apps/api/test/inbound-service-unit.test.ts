import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { encryptSecret, parseEncKey } from '../src/common/totp';
import { InboundService, pullJsonBody } from '../src/integrations/inbound.service';
import { unifiedScheduler } from '../src/jobs/unified-scheduler';
import { signInbound } from '../src/integrations/inbound.signing';
import {
  FakeDb, UNIT_ENC_KEY, UNIT_UUID, UNIT_UUID2, adminAuth, fakeAccess, fakeConfig,
} from './unit-door-fakes';

// Pull/test-send reach the network only through pinned-https; fake that seam.
const pinned = vi.hoisted(() => ({
  checkError: null as string | null,
  resolveError: null as string | null,
  status: 200,
  body: '{"items":[1]}',
  requests: [] as { url: string; headers: Record<string, string> }[],
  failPath: null as string | null,
}));
vi.mock('../src/integrations/pinned-https', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/integrations/pinned-https')>();
  return {
    ...actual,
    checkWebhookUrl: async () => pinned.checkError,
    resolveWebhookUrl: async (raw: string) => (pinned.resolveError
      ? { error: pinned.resolveError }
      : { target: { url: new URL(raw), host: new URL(raw).hostname, addresses: [{ address: '93.184.216.34', family: 4 as const }] } }),
    requestPinnedHttpsBody: async (target: { url: URL }, opts: { headers: Record<string, string> }) => {
      pinned.requests.push({ url: target.url.toString(), headers: opts.headers });
      return { status: pinned.failPath && target.url.pathname === pinned.failPath ? 500 : pinned.status, body: Buffer.from(pinned.body, 'utf8') };
    },
  };
});

const reason = { reason: 'unit test change' };
const KEY_ID = 'ik_0123456789abcdef';
const SECRET = 'inbound-secret-value';

function sourceRow(over: Record<string, unknown> = {}) {
  return {
    id: UNIT_UUID, enabled: true, ip_allowlist: [], connection_key: null,
    connection_enabled: true, allowed_events: [], max_body_bytes: 262144,
    replay_window_seconds: 300,
    keys: [{
      id: UNIT_UUID2, key_id: KEY_ID,
      secret_enc: encryptSecret(parseEncKey(UNIT_ENC_KEY)!, UNIT_UUID2, Buffer.from(SECRET, 'utf8')),
      scopes: ['inbound:push', 'inbound:files', 'inbound:test'], expires_at: null,
    }],
    ...over,
  };
}

function setup(handler?: ConstructorParameters<typeof FakeDb>[0], over: {
  limiter?: unknown; docs?: unknown; config?: Record<string, unknown>;
} = {}) {
  const db = new FakeDb(handler);
  const access = fakeAccess();
  const limiter = over.limiter ?? { hit: async () => 0 };
  const docs = over.docs ?? { uploadRecord: vi.fn(async () => ({ ok: true })) };
  const svc = new InboundService(db as never, access, limiter as never, docs as never,
    fakeConfig(over.config));
  return { db, access, docs, svc };
}

/** Handler answering the receiver lookups; everything else is the default ok door. */
function receiverHandler(source: unknown, ipOk = true) {
  return (call: { text: string }) => {
    if (call.text.includes('intfw_inbound_source_for')) return [{ j: source }];
    if (call.text.includes('inbound_ip_ok')) return [{ ok: ipOk }];
    if (call.text.includes('inbound_receive(')) return [{ j: { http: 200, status: 'accepted', request_id: UNIT_UUID } }];
    if (call.text.includes('inbound_store_file')) return [{ j: { http: 200, status: 'held', file_id: UNIT_UUID2 } }];
    return [{ j: { ok: true } }];
  };
}

function signedHeaders(body: string, over: Record<string, string> = {}) {
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = 'nonce-123456';
  return {
    'x-workspace-key': KEY_ID,
    'x-workspace-timestamp': ts,
    'x-workspace-nonce': nonce,
    'x-workspace-signature': `sha256=${signInbound(SECRET, ts, nonce, body)}`,
    ...over,
  };
}

describe('InboundService admin doors (unit, fake door)', () => {
  it('overview/save/archive/requests/retry/policy/mode/proposals/decide/files/preview shape their doors', async () => {
    const { svc, db, access } = setup();
    await expect(svc.overview(adminAuth)).resolves.toEqual({ ok: true });
    await svc.saveSource(adminAuth, undefined, null, {
      code: 'erp-push', label: 'ERP push', register_key: 'issues', ...reason,
    });
    await svc.saveSource(adminAuth, UNIT_UUID, 2, {
      code: 'erp-push', label: 'ERP push', register_key: 'issues', enabled: true,
      field_map: [{ from: 'title', to: 'title' }], ...reason,
    });
    await svc.archive(adminAuth, UNIT_UUID, { archived: true, ...reason });
    await expect(svc.requests(adminAuth, UNIT_UUID)).resolves.toEqual({ items: { ok: true } });
    await svc.retry(adminAuth, UNIT_UUID, reason);
    await svc.saveRetryPolicy(adminAuth, UNIT_UUID, { retry_policy_enabled: true, ...reason });
    await svc.setMode(adminAuth, UNIT_UUID, { mode: 'propose_change', match_field: 'code', ...reason });
    await expect(svc.proposals(adminAuth, UNIT_UUID)).resolves.toEqual({ items: { ok: true } });
    await svc.decide(adminAuth, UNIT_UUID, { apply: true, ...reason });
    await expect(svc.files(adminAuth, UNIT_UUID)).resolves.toEqual({ items: { ok: true } });
    await svc.preview(adminAuth, UNIT_UUID, { body: { title: 'x' } });
    await svc.discardFile(adminAuth, UNIT_UUID, reason);
    for (const fn of [
      'admin_inbound_overview', 'admin_save_inbound_source', 'admin_inbound_archive',
      'admin_inbound_requests', 'admin_inbound_retry', 'admin_save_inbound_retry',
      'admin_inbound_set_mode', 'admin_inbound_proposals', 'admin_inbound_proposal_decide',
      'admin_inbound_files', 'admin_inbound_preview', 'admin_inbound_file_decide',
    ]) expect(db.callsTo(fn).length, fn).toBeGreaterThan(0);
    expect(access.gates.every((g: unknown[]) => g[0] === 'admin.settings')).toBe(true);
  });

  it('addKey shows the secret once and stores only its sealed form', async () => {
    const { svc, db } = setup();
    const r = await svc.addKey(adminAuth, UNIT_UUID, reason) as { key_id: string; secret: string };
    expect(r.key_id).toMatch(/^ik_[0-9a-f]{16}$/);
    expect(r.secret.length).toBeGreaterThan(20);
    const values = db.callsTo('admin_inbound_add_key')[0]!.values;
    expect(values).toContain(r.key_id);
    expect(values.some((v) => typeof v === 'string' && v.includes(r.secret))).toBe(false);
  });

  it('key revoke/update/delete validate the key id shape and the reason', async () => {
    const { svc, db } = setup();
    await svc.revokeKey(adminAuth, KEY_ID, reason);
    await svc.updateKey(adminAuth, KEY_ID, { scopes: ['inbound:push', 42], expires_at: '2028-01-01T00:00:00Z', ...reason });
    await svc.deleteKey(adminAuth, KEY_ID, reason);
    await expect(svc.revokeKey(adminAuth, 'not-a-key', reason)).rejects.toThrow();
    await expect(svc.updateKey(adminAuth, KEY_ID, { scopes: [] })).rejects.toThrow();
    await expect(svc.deleteKey(adminAuth, 'nope', reason)).rejects.toThrow();
    expect(db.callsTo('intfw_inbound_key_update')[0]?.values).toContainEqual(['inbound:push']);
  });

  it('saveFramework filters events and refuses short reasons or non-integer limits', async () => {
    const { svc, db } = setup();
    await svc.saveFramework(adminAuth, UNIT_UUID, {
      allowed_events: ['record.created', 7], max_body_bytes: 1024, replay_window_seconds: 120,
      connection_key: 'erp', ...reason,
    });
    expect(db.callsTo('intfw_inbound_settings_save')[0]?.values).toContainEqual(['record.created']);
    await expect(svc.saveFramework(adminAuth, UNIT_UUID, { reason: 'x' })).rejects.toThrow();
    await expect(svc.saveFramework(adminAuth, UNIT_UUID, { max_body_bytes: 1.5, ...reason })).rejects.toThrow();
    await svc.saveFramework(adminAuth, UNIT_UUID, reason);
  });

  it('attachFile uploads the held bytes through the document door, then closes the file', async () => {
    const docs = { uploadRecord: vi.fn(async () => ({ ok: true })) };
    const { svc } = setup((call) => {
      if (call.text.includes('admin_inbound_file_data')) {
        return [{ name: 'a.pdf', register_key: 'issues', record_id: UNIT_UUID2, data: Buffer.from('%PDF-1.4') }];
      }
      return [{ j: { ok: true } }];
    }, { docs });
    await expect(svc.attachFile(adminAuth, UNIT_UUID, { slot_id: UNIT_UUID2, ...reason }))
      .resolves.toEqual({ ok: true });
    expect(docs.uploadRecord).toHaveBeenCalledWith(adminAuth, 'issues', UNIT_UUID2, UNIT_UUID2,
      expect.objectContaining({ originalname: 'a.pdf' }), {});
    const missing = setup(() => []);
    await expect(missing.svc.attachFile(adminAuth, UNIT_UUID, { slot_id: UNIT_UUID2, ...reason }))
      .rejects.toThrow();
  });

  it('savePull seals the token, clears it on request and refuses a refused URL', async () => {
    pinned.checkError = null;
    const { svc, db } = setup();
    await svc.savePull(adminAuth, UNIT_UUID, {
      pull_url: 'https://erp.example.test/items', pull_token: 'pull-secret', ...reason,
    });
    const values = db.callsTo('admin_save_inbound_pull')[0]!.values;
    expect(values.some((v) => typeof v === 'string' && v.includes('pull-secret'))).toBe(false);
    await svc.savePull(adminAuth, UNIT_UUID, { pull_url: null, clear_token: true, ...reason });
    expect(db.callsTo('admin_save_inbound_pull')[1]?.values).toContain('');
    pinned.checkError = 'private address';
    await expect(svc.savePull(adminAuth, UNIT_UUID, {
      pull_url: 'https://10.0.0.1/items', ...reason,
    })).rejects.toThrow();
    pinned.checkError = null;
  });

  it('testSend signs through receive() itself and reports the verdict', async () => {
    const { svc } = setup((call) => {
      if (call.text.includes('intfw_inbound_test_material')) {
        return [{ j: {
          code: 'erp-push', key_id: KEY_ID,
          secret_enc: encryptSecret(parseEncKey(UNIT_ENC_KEY)!, UNIT_UUID2, Buffer.from(SECRET, 'utf8')),
        } }];
      }
      return receiverHandler(sourceRow())(call);
    });
    await expect(svc.testSend(adminAuth, UNIT_UUID, reason))
      .resolves.toMatchObject({ status: 'ok', http: 200 });
    await expect(svc.testSend(adminAuth, UNIT_UUID, { reason: 'x' })).rejects.toThrow();
    const unknown = setup((call) => {
      if (call.text.includes('intfw_inbound_test_material')) {
        return [{ j: { code: 'erp-push', key_id: 'ik_ffffffffffffffff', secret_enc: 'x' } }];
      }
      return receiverHandler(sourceRow())(call);
    });
    await expect(unknown.svc.testSend(adminAuth, UNIT_UUID, reason)).rejects.toThrow();
  });

  it('bootstrap registers only with jobs on; destroy unregisters and waits', async () => {
    const register = vi.spyOn(unifiedScheduler, 'register');
    const unregister = vi.spyOn(unifiedScheduler, 'unregister');
    try {
      const off = setup();
      off.svc.onApplicationBootstrap();
      expect(register).not.toHaveBeenCalled();
      await off.svc.onModuleDestroy();
      const on = setup(undefined, { config: { jobsEnabled: true } });
      on.svc.onApplicationBootstrap();
      expect(register.mock.calls.map((c) => c[0])).toEqual(['inbound_retry', 'inbound_pull']);
      await on.svc.onModuleDestroy();
      expect(unregister.mock.calls.map((c) => c[0]))
        .toEqual(['inbound_retry', 'inbound_pull', 'inbound_retry', 'inbound_pull']);
    } finally {
      register.mockRestore();
      unregister.mockRestore();
    }
  });
});

describe('InboundService receiver (unit)', () => {
  it('accepts a correctly signed push and records the key use', async () => {
    const { svc, db } = setup(receiverHandler(sourceRow()));
    const body = JSON.stringify({ title: 'hello' });
    await expect(svc.receive('erp-push', '203.0.113.9', signedHeaders(body), Buffer.from(body)))
      .resolves.toEqual({ http: 200, body: { status: 'accepted', reason: null, request_id: UNIT_UUID } });
    expect(db.callsTo('intfw_inbound_key_used')).toHaveLength(1);
  });

  it('legacy alternate headers are read when the workspace headers are absent', async () => {
    const { svc } = setup(receiverHandler(sourceRow()));
    const body = '{"a":1}';
    const h = signedHeaders(body);
    const legacy = {
      'x-gsdn-key': h['x-workspace-key'], 'x-gsdn-timestamp': h['x-workspace-timestamp'],
      'x-gsdn-nonce': h['x-workspace-nonce'], 'x-gsdn-signature': h['x-workspace-signature'],
    };
    await expect(svc.receive('erp-push', null, legacy, Buffer.from(body)))
      .resolves.toMatchObject({ http: 200 });
  });

  it('every authentication failure answers the same 401 and logs its reason', async () => {
    const body = '{"a":1}';
    const cases: [string, unknown, Record<string, string>, string][] = [
      ['unknown source', null, signedHeaders(body), 'erp-push'],
      ['disabled source', sourceRow({ enabled: false }), signedHeaders(body), 'erp-push'],
      ['connection off', sourceRow({ connection_enabled: false }), signedHeaders(body), 'erp-push'],
      ['bad code shape', sourceRow(), signedHeaders(body), 'BAD CODE'],
      ['stale timestamp', sourceRow(), signedHeaders(body, {
        'x-workspace-timestamp': String(Math.floor(Date.now() / 1000) - 3600),
      }), 'erp-push'],
      ['unknown key', sourceRow(), signedHeaders(body, { 'x-workspace-key': 'ik_ffffffffffffffff' }), 'erp-push'],
      ['bad signature', sourceRow(), signedHeaders(body, { 'x-workspace-signature': `sha256=${'0'.repeat(64)}` }), 'erp-push'],
      ['short nonce', sourceRow(), signedHeaders(body, { 'x-workspace-nonce': 'x' }), 'erp-push'],
    ];
    for (const [name, source, headers, code] of cases) {
      const { svc } = setup(receiverHandler(source));
      await expect(svc.receive(code, '203.0.113.9', headers, Buffer.from(body)), name)
        .resolves.toMatchObject({ http: 401, body: { code: 'unauthenticated' } });
    }
    const noBody = setup(receiverHandler(sourceRow()));
    await expect(noBody.svc.receive('erp-push', null, signedHeaders(body), undefined))
      .resolves.toMatchObject({ http: 401 });
  });

  it('rate limit answers 429; oversized body 413; disallowed event and IP 401', async () => {
    const body = '{"a":1}';
    const limited = setup(receiverHandler(sourceRow()), { limiter: { hit: async () => 17 } });
    await expect(limited.svc.receive('erp-push', '203.0.113.9', signedHeaders(body), Buffer.from(body)))
      .resolves.toEqual({ http: 429, body: { code: 'rate_limited', retry_after: 17 } });

    const big = setup(receiverHandler(sourceRow({ max_body_bytes: 4 })));
    await expect(big.svc.receive('erp-push', null, signedHeaders(body), Buffer.from(body)))
      .resolves.toMatchObject({ http: 413 });

    const events = setup(receiverHandler(sourceRow({ allowed_events: ['record.created'] })));
    await expect(events.svc.receive('erp-push', null, signedHeaders(body), Buffer.from(body)))
      .resolves.toMatchObject({ http: 401 });
    await expect(events.svc.receive('erp-push', null,
      signedHeaders(body, { 'x-workspace-event': 'record.created' }), Buffer.from(body)))
      .resolves.toMatchObject({ http: 200 });

    const ip = setup(receiverHandler(sourceRow(), false));
    await expect(ip.svc.receive('erp-push', '198.51.100.4', signedHeaders(body), Buffer.from(body)))
      .resolves.toMatchObject({ http: 401 });
    expect(ip.db.callsTo('inbound_reject')[0]?.values).toContain('ip_not_allowed');
  });

  it('a key without the push scope, or an unreadable sealed secret, is refused', async () => {
    const body = '{"a":1}';
    const scoped = sourceRow();
    (scoped.keys[0] as { scopes: string[] }).scopes = ['inbound:files'];
    const a = setup(receiverHandler(scoped));
    await expect(a.svc.receive('erp-push', null, signedHeaders(body), Buffer.from(body)))
      .resolves.toMatchObject({ http: 401 });
    expect(a.db.callsTo('inbound_reject')[0]?.values).toContain('key_scope_missing');

    const broken = sourceRow();
    (broken.keys[0] as { secret_enc: string }).secret_enc = 'not-sealed';
    const b = setup(receiverHandler(broken));
    await expect(b.svc.receive('erp-push', null, signedHeaders(body), Buffer.from(body)))
      .resolves.toMatchObject({ http: 401 });
    expect(b.db.callsTo('inbound_reject')[0]?.values).toContain('key_unreadable');
  });

  it('test pushes answer test_ok without storing; non-JSON bodies answer 400', async () => {
    const { svc, db } = setup(receiverHandler(sourceRow()));
    const body = JSON.stringify({ event: 'test', test: true });
    await expect(svc.receive('erp-push', null,
      signedHeaders(body, { 'x-workspace-test': '1' }), Buffer.from(body)))
      .resolves.toEqual({ http: 200, body: { status: 'test_ok', reason: null, request_id: null } });
    expect(db.callsTo('inbound_receive(')).toHaveLength(0);

    const bad = 'not json';
    await expect(svc.receive('erp-push', null, signedHeaders(bad), Buffer.from(bad)))
      .resolves.toMatchObject({ http: 400 });
  });

  it('receiveFile holds a signed, hash-matching, sniff-clean file and refuses the rest', async () => {
    const bytes = Buffer.from('%PDF-1.4 unit fixture');
    const sha = createHash('sha256').update(bytes).digest('hex');
    const pushNonce = 'push-nonce-123';
    const headersFor = (over: Record<string, string> = {}) => {
      const ts = String(Math.floor(Date.now() / 1000));
      const nonce = 'file-nonce-123';
      return {
        'x-workspace-key': KEY_ID, 'x-workspace-timestamp': ts, 'x-workspace-nonce': nonce,
        'x-workspace-signature': `sha256=${signInbound(SECRET, ts, nonce, `${pushNonce}.${sha}`)}`,
        'x-inbound-request': pushNonce, 'x-inbound-sha256': sha,
        'x-inbound-filename': 'report%20one.pdf', ...over,
      };
    };
    const { svc } = setup(receiverHandler(sourceRow()));
    await expect(svc.receiveFile('erp-push', null, headersFor(), bytes))
      .resolves.toEqual({ http: 200, body: { status: 'held', reason: null, file_id: UNIT_UUID2 } });
    await expect(svc.receiveFile('erp-push', null, headersFor({ 'x-inbound-sha256': '0'.repeat(64) }), bytes))
      .resolves.toMatchObject({ http: 422, body: { reason: 'hash_mismatch' } });
    await expect(svc.receiveFile('erp-push', null, headersFor({ 'x-inbound-filename': '%E0%A4%A' }), bytes))
      .resolves.toMatchObject({ http: 422, body: { reason: 'bad_name' } });
    const exe = Buffer.from([0x4d, 0x5a, 0x90, 0x00]);
    const exeSha = createHash('sha256').update(exe).digest('hex');
    const ts = String(Math.floor(Date.now() / 1000));
    const nonce = 'file-nonce-456';
    await expect(svc.receiveFile('erp-push', null, {
      'x-workspace-key': KEY_ID, 'x-workspace-timestamp': ts, 'x-workspace-nonce': nonce,
      'x-workspace-signature': `sha256=${signInbound(SECRET, ts, nonce, `${pushNonce}.${exeSha}`)}`,
      'x-inbound-request': pushNonce, 'x-inbound-sha256': exeSha, 'x-inbound-filename': 'x.pdf',
    }, exe)).resolves.toMatchObject({ http: 422, body: { reason: 'file_rejected' } });
    await expect(svc.receiveFile('erp-push', null, headersFor(), undefined))
      .resolves.toMatchObject({ http: 401 });
  });
});

describe('InboundService jobs and pull (unit)', () => {
  it('retryDue purges files, answers the count and never throws', async () => {
    const { svc, db } = setup((call) => (call.text.includes('inbound_retry_due') ? [{ n: 3 }] : [{ j: {} }]));
    await expect(svc.retryDue()).resolves.toBe(3);
    expect(db.callsTo('inbound_files_purge')).toHaveLength(1);
    const failing = setup(() => { throw new Error('db down'); });
    await expect(failing.svc.retryDue()).resolves.toBe(0);
  });

  it('pullDue feeds pulled JSON through inbound_receive and marks every attempt', async () => {
    pinned.status = 200;
    pinned.body = '{"title":"pulled"}';
    pinned.requests.length = 0;
    const tokenEnc = encryptSecret(parseEncKey(UNIT_ENC_KEY)!, UNIT_UUID, Buffer.from('pull-token', 'utf8'));
    const { svc, db } = setup((call) => {
      if (call.text.includes('inbound_pull_due')) {
        return [
          { source_id: UNIT_UUID, url: 'https://erp.example.test/items', token_enc: tokenEnc },
          { source_id: UNIT_UUID2, url: 'https://erp.example.test/broken', token_enc: null },
        ];
      }
      return [{ j: { ok: true } }];
    });
    pinned.failPath = '/broken';
    await expect(svc.pullDue()).resolves.toBe(2);
    pinned.failPath = null;
    expect(pinned.requests[0]?.headers.authorization).toBe('Bearer pull-token');
    expect(db.callsTo('inbound_receive(')).toHaveLength(1);
    expect(db.callsTo('inbound_reject')).toHaveLength(1);
    expect(db.callsTo('inbound_pull_mark')).toHaveLength(2);
  });

  it('pullJsonBody refuses a refused URL, a non-2xx and non-JSON', async () => {
    pinned.resolveError = 'private address refused';
    await expect(pullJsonBody('https://10.0.0.1/x', null)).rejects.toThrow(/not allowed/);
    pinned.resolveError = null;
    pinned.status = 503;
    await expect(pullJsonBody('https://erp.example.test/x', 'tok')).rejects.toThrow('http 503');
    pinned.status = 200;
    pinned.body = 'not json';
    await expect(pullJsonBody('https://erp.example.test/x', null)).rejects.toThrow();
    pinned.body = '{"ok":true}';
    await expect(pullJsonBody('https://erp.example.test/x', null)).resolves.toEqual({ ok: true });
  });
});
