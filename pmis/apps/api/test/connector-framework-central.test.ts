import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CONNECTOR_CATALOG, CONNECTOR_TABS, FORM_SECTIONS, catalogById, evaluateAcceptance, pinnedHostError,
} from '../src/integrations/framework/catalog';
import { CONNECTOR_TEMPLATES as ACTIVATION_TEMPLATES } from '../src/integrations/framework/activation';
import { CONNECTOR_TEMPLATES as LEGACY_TEMPLATES } from '../src/integrations/framework/connector-templates';
import {
  configFingerprint, evaluateTestGate, stripVolatileConfig,
} from '../src/integrations/framework/fingerprint';
import {
  deliveryDecision, deliveryLogEntry, dispatchEventCode, outboxEvent, retryDelayMinutes,
} from '../src/integrations/framework/delivery';

const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(join(__dirname, '..', 'prisma', 'migrations',
  '999995_connector_framework_central', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '999995_connector_framework_central.sql'), 'utf8');
const service = readFileSync(join(__dirname, '..', 'src', 'integrations', 'framework',
  'integration-framework.service.ts'), 'utf8');
const external = readFileSync(join(__dirname, '..', 'src', 'integrations',
  'external-integrations.service.ts'), 'utf8');
const ui = readFileSync(join(root, 'apps', 'web', 'src', 'pages', 'settings',
  'IntegrationFramework.tsx'), 'utf8');

describe('one catalog, nine tabs, five sections (package 1)', () => {
  it('has exactly nine bilingual tabs and five bilingual form sections', () => {
    expect(CONNECTOR_TABS).toHaveLength(9);
    expect(FORM_SECTIONS).toHaveLength(5);
    for (const t of [...CONNECTOR_TABS, ...FORM_SECTIONS]) {
      expect(t.label_en.length).toBeGreaterThan(2);
      expect(t.label_ar.length).toBeGreaterThan(2);
    }
    expect(CONNECTOR_TABS.map((t) => t.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('every entry sits in one tab, defaults OFF, carries ar/en names', () => {
    const ids = new Set<string>();
    for (const e of CONNECTOR_CATALOG) {
      expect(ids.has(e.id), e.id).toBe(false); ids.add(e.id);
      expect(e.tab).toBeGreaterThanOrEqual(1); expect(e.tab).toBeLessThanOrEqual(9);
      expect(e.default_enabled).toBe(false);
      expect(e.display_name_ar.length).toBeGreaterThan(1);
      expect(e.display_name.length).toBeGreaterThan(1);
      expect(e.package).toBeGreaterThanOrEqual(1); expect(e.package).toBeLessThanOrEqual(60);
    }
    // The 60 packages are all represented in the one catalog.
    const packages = new Set(CONNECTOR_CATALOG.map((e) => e.package));
    for (let p = 2; p <= 60; p += 1) expect(packages.has(p), `package ${p}`).toBe(true);
  });

  it('legacy template views derive from the one catalog, no second list', () => {
    for (const t of LEGACY_TEMPLATES) expect(catalogById(t.key) ?? catalogById(t.provider)).not.toBeNull();
    for (const t of ACTIVATION_TEMPLATES) expect(catalogById(t.id)).not.toBeNull();
    const activationSrc = readFileSync(join(__dirname, '..', 'src', 'integrations', 'framework', 'activation.ts'), 'utf8');
    const templatesSrc = readFileSync(join(__dirname, '..', 'src', 'integrations', 'framework', 'connector-templates.ts'), 'utf8');
    expect(activationSrc).toContain("from './catalog'");
    expect(templatesSrc).toContain("from './catalog'");
    expect(activationSrc).not.toContain("id: 'microsoft-teams'");
    expect(templatesSrc).not.toContain("key: 'teams'");
  });

  it('acceptance verdict is fail-closed over catalog entries (#4319 fold)', () => {
    const now = new Date('2026-12-27T00:00:00Z');
    expect(evaluateAcceptance([], now).accepted).toBe(false);
    const one = CONNECTOR_CATALOG[0]!;
    const ev = (['cold_start', 'live_test', 'round_trip', 'diff_review', 'heartbeat', 'restore_drill'] as const).map((phase, i) => ({
      connector: one.id, phase, ok: true,
      at: new Date(now.getTime() - (6 - i) * 3600_000).toISOString(),
      detail: 'proved with recorded evidence', recordedBy: 'test',
    }));
    const v = evaluateAcceptance(ev, now, [one]);
    expect(v.accepted).toBe(true);
    expect(evaluateAcceptance([...ev, { ...ev[0]!, connector: 'nope' }], now, [one]).accepted).toBe(false);
    expect(evaluateAcceptance(ev, now, []).accepted).toBe(false);
    expect(evaluateAcceptance(ev.map((e) => ({ ...e, at: '2027-01-01T00:00:00Z' })), now, [one]).accepted).toBe(false);
  });
});

describe('test fingerprint gate', () => {
  const base = { provider: 'zoom', auth_type: 'oauth2', config: { account_id: 'a', client_id: 'c' } };
  it('is canonical: key order and volatile webhook stamps do not change it', () => {
    const a = configFingerprint(base);
    const b = configFingerprint({ ...base, config: { client_id: 'c', account_id: 'a',
      webhook: { subscription_id: 'x', expires_at: '2027-01-01' } } });
    expect(b).toBe(a);
    expect(stripVolatileConfig({ smoke_gate: 'off', base_url: 'https://x' }))
      .toEqual({ base_url: 'https://x' });
  });
  it('any config, provider or auth edit changes it', () => {
    const a = configFingerprint(base);
    expect(configFingerprint({ ...base, config: { account_id: 'b', client_id: 'c' } })).not.toBe(a);
    expect(configFingerprint({ ...base, provider: 'teams' })).not.toBe(a);
    expect(configFingerprint({ ...base, auth_type: 'api_key' })).not.toBe(a);
  });
  it('gate needs a fresh ok test on the exact fingerprint', () => {
    const now = new Date('2026-12-27T12:00:00Z');
    const fp = configFingerprint(base);
    const ok = { status: 'ok', at: '2026-12-27T11:00:00Z', fingerprint: fp };
    expect(evaluateTestGate(ok, fp, now).allowed).toBe(true);
    expect(evaluateTestGate({ ...ok, fingerprint: 'x' }, fp, now).allowed).toBe(false);
    expect(evaluateTestGate({ ...ok, at: '2026-12-25T11:00:00Z' }, fp, now).allowed).toBe(false);
    expect(evaluateTestGate({ ...ok, status: 'auth_failed' }, fp, now).allowed).toBe(false);
    expect(evaluateTestGate(null, fp, now).allowed).toBe(false);
    expect(evaluateTestGate({ ...ok, at: '2026-12-27T13:00:00Z' }, fp, now).allowed).toBe(false);
  });
  it('no smoke_gate off bypass remains in the framework doors', () => {
    expect(service).not.toContain("smoke_gate === 'enforce'");
    expect(service).toContain('evaluateTestGate');
    expect(external).toContain('ext_test_record');
  });
});

describe('retry, dead-letter, outbox, delivery log primitives', () => {
  it('backoff is bounded and honours the configured ladder', () => {
    const policy = { max_attempts: 4, backoff_minutes: [1, 5, 30] };
    expect(retryDelayMinutes(policy, 1)).toBe(1);
    expect(retryDelayMinutes(policy, 3)).toBe(30);
    expect(retryDelayMinutes(policy, 9)).toBe(30);
  });
  it('decision: retry until max attempts, then dead-letter; 4xx (not 429) dead at once', () => {
    const policy = { max_attempts: 3, backoff_minutes: [1, 5] };
    expect(deliveryDecision(policy, 1, 503).action).toBe('retry');
    expect(deliveryDecision(policy, 3, 503).action).toBe('dead_letter');
    expect(deliveryDecision(policy, 1, 400).action).toBe('dead_letter');
    expect(deliveryDecision(policy, 1, 429).action).toBe('retry');
    expect(deliveryDecision(policy, 1, 200).action).toBe('delivered');
  });
  it('outbox event targets automation_event_outbox only, with dedupe key', () => {
    const e = outboxEvent('zoom', 'meeting.created', { id: 'm1', connection_key: 'evil' }, 'zoom:m1:created');
    expect(e.table).toBe('automation_event_outbox');
    expect(e.source).toBe('connector');
    expect(e.event).toBe('meeting_created');
    expect(dispatchEventCode('123 bad-event')).toBe('connector_123_bad_event');
    expect(e.dedupe_key).toBe('zoom:m1:created');
    expect(e.subject_key).toContain('zoom');
    expect(e.subject.connection_key).toBe('zoom');
    expect(deliveryLogEntry('zoom', 'x', deliveryDecision({ max_attempts: 1, backoff_minutes: [1] }, 1, 200),
      { action: 'evil' }).detail.action).toBe('delivered');
  });
});

describe('migration 999995 contract', () => {
  it('mirror is byte-identical', () => { expect(mirror).toBe(migration); });
  it('fingerprint gate lives in the database doors, not only the API', () => {
    for (const s of ['intfw_config_fingerprint', 'intfw_connection_save', 'intfw_test_record',
      'intfw_smoke_record', 'ext_setting_save', 'ext_test_record', 'ext_setting_delete',
      'intfw_connection_delete', 'intfw_delivery_enqueue', 'automation_event_outbox',
      'intfw_oauth_state_save', 'intfw_test_record_auto', 'intfw_enable_with_ext',
      'integration_circuit_breakers', 'zoom_oauth_tokens', 'm365_oauth_states',
      'FORCE ROW LEVEL SECURITY', 'settings_registry', 'integrations.framework']) {
      expect(migration, s).toContain(s);
    }
    expect(migration).not.toContain('CREATE TABLE IF NOT EXISTS public.integration_outbox');
    expect(migration).not.toMatch(/process\.env|getenv/);
  });
  it('delete is complete: subscriptions, inbound keys, pending outbox, ext row', () => {
    for (const s of ['intfw_webhook_subscriptions', 'inbound_sources', 'inbound_keys',
      'ext_integration_settings']) {
      expect(migration, s).toContain(s);
    }
  });
});

describe('settings screen: one place, nine tabs, five sections', () => {
  it('renders tabs and sections from the catalog payload', () => {
    expect(ui).toContain('data-testid="intfw-tabs"');
    expect(ui).toContain('data-testid="intfw-sections"');
    expect(ui).toContain('catalog');
    expect(ui).toContain('intfw-delivery-log');
    expect(ui).toContain('e.ext_kind ?? e.key');
    const teams = catalogById('microsoft-teams');
    expect(pinnedHostError(teams, 'https://login.microsoftonline.com')).toBeNull();
    expect(pinnedHostError(teams, 'https://evil.example')).not.toBeNull();
    expect(pinnedHostError(teams, 'https://graph.microsoft.com:8443')).not.toBeNull();
    const acceptance = readFileSync(join(root, 'tools', 'quality', 'acceptance', 'connector-acceptance.mjs'), 'utf8');
    expect(acceptance).toContain('catalog.ts');
    expect(acceptance).not.toContain("id: 'teams', point:");
    const controller = readFileSync(join(__dirname, '..', 'src', 'settings', 'integration-framework.controller.ts'), 'utf8');
    expect(controller).toContain('return this.svc.oauthRefresh(key, body);');
    const m365 = readFileSync(join(__dirname, '..', 'src', 'integrations', 'm365-files.service.ts'), 'utf8');
    expect(m365).toContain('allowDraft');
    expect(m365).toContain('ext_test_record');
    expect(external).toContain("ext_test_record('slack'");
    expect(service).not.toContain('ext_test_record(${key}::text, ${result.status}::text,\n        ${result.detail}::text, ${b.reason}::text) AS j`).catch');
  });
});
