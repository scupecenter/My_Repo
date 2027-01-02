import { describe, expect, it } from 'vitest';
import {
  buildItsmRequest, itsmConflictDecision, itsmDeliveryKey, itsmFingerprint, itsmTestGate,
  mapItsmInbound, normaliseItsmConfig, parseItsmPage,
} from '../src/integrations/framework/itsm-adapters';

const sn = normaliseItsmConfig('servicenow', {
  base_url: 'https://acme.service-now.com', username: 'svc', table_name: 'incident',
  field_map: [{ source: 'u_site', target: 'site_code' }],
});
const zd = normaliseItsmConfig('zendesk', {
  base_url: 'https://acme.zendesk.com', username: 'agent@acme.example',
  field_map: [{ source: 'custom_field_42', target: 'site_code' }],
});

describe('ServiceNow/Zendesk adapters (package 54)', () => {
  it('defaults OFF-shaped config and rejects bad shapes', () => {
    expect(sn.conflict_policy).toBe('manual');
    expect(sn.page_size).toBe(100);
    expect(() => normaliseItsmConfig('zendesk', { base_url: 'http://x.example' })).toThrow();
    expect(() => normaliseItsmConfig('servicenow', { base_url: 'https://x.example', table_name: 'incident;DROP' })).toThrow();
  });
  it('builds paginated list, create, update and close requests', () => {
    expect(buildItsmRequest(sn, 's3cret', 'list', { offset: 200 }).url)
      .toContain('/api/now/table/incident?sysparm_limit=100&sysparm_offset=200');
    expect(buildItsmRequest(zd, 'tok', 'list', { cursor: 'abc' }).url)
      .toContain('/api/v2/search/export?query=type%3Aticket&page%5Bsize%5D=100&page%5Bafter%5D=abc');
    const close = buildItsmRequest(zd, 'tok', 'close', { external_id: '55' });
    expect(close.method).toBe('PUT');
    expect(close.body).toContain('"status":"closed"');
    expect(buildItsmRequest(sn, 's3cret', 'create', { title: 'Down', body: 'Site down' }).body)
      .toContain('"short_description":"Down"');
    expect(buildItsmRequest(sn, 's3cret', 'test', {}).headers.Authorization).toMatch(/^Basic /);
    expect(buildItsmRequest(zd, 'tok', 'test', {}).headers.Authorization).toMatch(/^Basic /);
  });
  it('parses pages and maps inbound incl. custom fields', () => {
    const page = parseItsmPage('servicenow', { result: [
      { sys_id: 'a1', short_description: 'Outage', description: 'Tower down', state: '2', urgency: '1', u_site: 'S-9' },
    ] }, 1);
    expect(page.items[0]).toMatchObject({ external_id: 'a1', state: 'in_progress', priority: 'P1' });
    expect(page.next_offset).toBe(1);
    const mapped = mapItsmInbound(sn, page.items[0]!);
    expect(mapped.custom).toEqual({ site_code: 'S-9' });
    const zpage = parseItsmPage('zendesk', { tickets: [
      { id: 55, subject: 'Help', description: 'Broken', status: 'solved', priority: 'urgent',
        custom_fields: [{ id: 42, value: 'S-7' }] },
    ], meta: { has_more: false } }, 100);
    expect(zpage.items[0]).toMatchObject({ external_id: '55', state: 'resolved', priority: 'P1' });
    expect(mapItsmInbound(zd, zpage.items[0]!).custom).toEqual({ site_code: 'S-7' });
  });
  it('use gate: fresh successful test bound to the fingerprint, else refused', () => {
    const now = new Date('2026-12-27T12:00:00.000Z');
    const fp = itsmFingerprint(zd, 'tok');
    const ok = { last_test_status: 'ok', last_test_at: '2026-12-27T11:00:00.000Z',
      last_test_detail: `zendesk accepted the sealed credential (native test, fingerprint ${fp}).` };
    expect(itsmTestGate(zd, 'tok', ok, now).ok).toBe(true);
    expect(itsmTestGate(zd, 'tok', { ...ok, last_test_status: 'auth_failed' }, now).ok).toBe(false);
    expect(itsmTestGate(zd, 'tok', { ...ok, last_test_at: '2026-12-25T11:00:00.000Z' }, now).ok).toBe(false);
    expect(itsmTestGate({ ...zd, base_url: 'https://other.zendesk.com' }, 'tok', ok, now).ok).toBe(false);
    expect(itsmTestGate(zd, 'tok', { last_test_status: null, last_test_at: null, last_test_detail: null }, now).ok).toBe(false);
  });
  it('conflict policy and delivery idempotency key are explicit', () => {
    expect(itsmConflictDecision('external_wins', '2026-01-02', '2026-01-01')).toBe('apply');
    expect(itsmConflictDecision('local_wins', '2026-01-01', '2026-01-02')).toBe('keep_local');
    expect(itsmConflictDecision('manual', null, '2026-01-02')).toBe('manual');
    expect(itsmConflictDecision('manual', '2026-01-01', '2026-01-02')).toBe('apply');
    expect(itsmDeliveryKey('zendesk', 'close', '55')).toBe('itsm:zendesk:close:55');
  });
  it('outbound custom fields ride the field map, secrets never in body', () => {
    const snCreate = buildItsmRequest(sn, 's3cret', 'create', { title: 'Down', custom: { site_code: 'S-9' } });
    expect(snCreate.body).toContain('"u_site":"S-9"');
    expect(snCreate.body).not.toContain('s3cret');
    const zdCreate = buildItsmRequest(zd, 'tok', 'create', { title: 'Help', custom: { site_code: 'S-7' } });
    expect(zdCreate.body).toContain('"custom_fields":[{"id":42,"value":"S-7"}]');
    expect(zdCreate.body).not.toContain('tok');
    expect(buildItsmRequest(sn, 's3cret', 'list', { offset: 0 }).url).toContain('ORDERBYsys_id');
  });
  it('fingerprint binds config and secret; rotation re-arms the gate', () => {
    expect(itsmFingerprint(sn, 's3cret')).toBe(itsmFingerprint({ ...sn }, 's3cret'));
    expect(itsmFingerprint(sn, 'rotated-secret')).not.toBe(itsmFingerprint(sn, 's3cret'));
    expect(itsmFingerprint(sn, 's3cret')).not.toContain('s3cret');
    expect(() => itsmFingerprint(sn, '')).toThrow();
    const now = new Date('2026-12-27T12:00:00.000Z');
    const ok = { last_test_status: 'ok', last_test_at: '2026-12-27T11:00:00.000Z',
      last_test_detail: `fingerprint ${itsmFingerprint(zd, 'tok')}` };
    expect(itsmTestGate(zd, 'rotated-token', ok, now).ok).toBe(false);
    expect(itsmTestGate(zd, '', ok, now).ok).toBe(false);
  });
});
