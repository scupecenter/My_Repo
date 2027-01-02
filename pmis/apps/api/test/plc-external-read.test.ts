import { describe, expect, it } from 'vitest';
import { PLC_EXTERNAL_DEFAULTS, plcCacheFresh, plcCacheKey, plcConnectorProblems, plcEgressAllowed, plcEgressPlan, plcFactUsable, plcKillSwitchActive, plcReconcile, plcSourceEnabled, plcSourceFailure, plcExternalAssess, PLC_EXTERNAL_SETTINGS_DEFAULT } from '../src/ai/plc-external-read.rules';

const conn = { key: 'maps', name: 'Maps', owner: 'ops', environment: 'prod', tenant_id: 't', enabled: true, sources: { geocode: true }, read_scope: ['address'], destination_allowlist: ['maps.example'], classification: 'internal' as const, retention_hours: 24 };
const now = new Date('2026-12-14T10:00:00Z');
const fact = { value: 5, source: 'maps', ref: 'r1', retrieved_at: '2026-12-14T09:00:00Z', valid_until: '2026-12-15T00:00:00Z', freshness_limit_hours: 4, source_confidence: 0.9, extraction_confidence: 0.8 };

describe('PLC-117..125 governed external read-only (off by default)', () => {
  it('no external write door; per-connector and per-source enablement (PLC-117/118)', () => {
    expect(PLC_EXTERNAL_DEFAULTS).toEqual({ enabled: false, read_only: true, external_write: false, training_allowed: false });
    expect(plcConnectorProblems(conn)).toEqual([]);
    expect(plcSourceEnabled(false, conn, 'geocode')).toBe(false);
    expect(plcSourceEnabled(true, conn, 'other')).toBe(false);
    expect(plcSourceEnabled(true, conn, 'geocode')).toBe(true);
  });
  it('egress minimises, masks, blocks secrets and non-allowlisted destinations (PLC-119/120)', () => {
    expect(plcEgressAllowed('confidential', {})).toBe(false);
    expect(plcEgressAllowed('financial', { financial: true })).toBe(true);
    const plan = plcEgressPlan([
      { name: 'city', value: 'Tripoli', class: 'public', needed: true },
      { name: 'budget', value: '9', class: 'financial', needed: true },
      { name: 'note', value: 'x', class: 'internal', needed: false },
    ], 'maps.example', conn.destination_allowlist, {});
    expect(plan.send).toEqual([{ name: 'city', value: 'Tripoli' }]); expect(plan.dropped).toEqual(['budget', 'note']);
    expect(plcEgressPlan([{ name: 'k', value: 'api_key=1', class: 'public', needed: true }], 'maps.example', conn.destination_allowlist, {}).ok).toBe(false);
    expect(plcEgressPlan([], 'evil.example', conn.destination_allowlist, {}).ok).toBe(false);
  });
  it('freshness, conflict shows both, absence unavailable, nothing invented (PLC-121/122)', () => {
    expect(plcFactUsable(fact, now).usable).toBe(true);
    expect(plcFactUsable({ ...fact, retrieved_at: '2026-12-13T00:00:00Z' }, now).usable).toBe(false);
    expect(plcReconcile([fact, { ...fact, value: 7, ref: 'r2' }], now)).toMatchObject({ state: 'conflict', values: [5, 7] });
    expect(plcReconcile([], now).state).toBe('unavailable');
  });
  it('cache isolation/TTL/revocation and kill switches (PLC-123/125)', () => {
    expect(plcCacheKey({ tenant_id: 't', project_id: 'p', permission_fingerprint: 'f', source: 's', version: 'v' })).toBe('t:p:f:s:v');
    expect(plcCacheFresh({ stored_at: '2026-12-14T09:00:00Z', ttl_hours: 2 }, now)).toBe(true);
    expect(plcCacheFresh({ stored_at: '2026-12-14T09:00:00Z', ttl_hours: 2, revoked: true }, now)).toBe(false);
    expect(plcKillSwitchActive({ connector: true })).toBe(true);
    expect(plcSourceFailure('maps')).toEqual({ state: 'unavailable', source: 'maps', estimate: null, fallback: 'manual_entry' });
  });
  it('stored-settings assess: closed by default, allowlist/allowances/kill from stored settings only (PLC-117..125)', () => {
    const settings = { ...PLC_EXTERNAL_SETTINGS_DEFAULT, enabled: true, connectors: [conn] };
    const input = { connector_key: 'maps', source: 'geocode', destination: 'maps.example',
      fields: [{ name: 'city', value: 'Tripoli', class: 'public' as const, needed: true },
               { name: 'budget', value: '9', class: 'financial' as const, needed: true }],
      facts: [fact, { ...fact, value: 7, ref: 'r2' }],
      cache: { project_id: 'p', permission_fingerprint: 'f', version: 'v', stored_at: '2026-12-14T09:00:00Z', ttl_hours: 2 } };
    const r = plcExternalAssess(settings, input, now);
    expect(r.ok).toBe(true); expect(r.executed).toBe(false); expect(r.external_write).toBe(false);
    expect(r.egress?.send).toEqual([{ name: 'city', value: 'Tripoli' }]); expect(r.egress?.dropped).toEqual(['budget']);
    expect(r.facts).toMatchObject({ state: 'conflict', values: [5, 7], origin: 'caller_supplied_preview' });
    expect(r.cache).toEqual({ key: 't:p:f:geocode:v', fresh: true });
    expect(plcExternalAssess(PLC_EXTERNAL_SETTINGS_DEFAULT, input, now).problems).toContain('external_disabled');
    expect(plcExternalAssess({ ...settings, kill_switches: { global: true } }, input, now).problems).toContain('kill_switch_active');
    expect(plcExternalAssess(settings, { ...input, destination: 'evil.example' }, now).ok).toBe(false);
    expect(plcExternalAssess(settings, { ...input, source: 'other' }, now).problems).toContain('source_not_enabled');
    const none = plcExternalAssess(settings, { ...input, facts: [] }, now);
    expect(none.facts.state).toBe('unavailable'); expect(none.failure).toEqual({ state: 'unavailable', source: 'geocode', estimate: null, fallback: 'manual_entry' });
  });
});
