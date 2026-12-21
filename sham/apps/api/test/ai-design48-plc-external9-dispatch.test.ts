import { describe, expect, it } from 'vitest';
import { PLCEXTERNAL9_OPS, runPlcExternal9 } from '../src/ai-design48/plc-external9.dispatch';

/** Acceptance: PLC-117..125 decisions from stored settings only. */
function fakeStore() {
  const records: Array<Record<string, unknown>> = [];
  let n = 0;
  return {
    records,
    require: () => undefined,
    listRecords: async (item: string, kind?: string | null, status?: string | null) =>
      records.filter((r) => r.item_code === item && (!kind || r.kind === kind) && (!status || r.status === status)),
    getRecord: async (id: string) => records.find((x) => x.id === id),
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
const ctx = { auth: {}, scope: { user_id: 'user-1', roles: [], regions: null, is_admin: false }, grants: ['ai.edit', 'ai.view'] } as never;
const connector = { key: 'maps', name: 'Maps', owner: 'gis', environment: 'prod', tenant_id: 't1', enabled: true,
  sources: { maps: true }, read_scope: ['sites'], destination_allowlist: ['maps.example.com'],
  classification: 'internal', retention_hours: 24 };
const settings = { enabled: true, liveFetch: false, connectors: [connector],
  allowances: { confidential: false, personal: false, financial: false, sensitive_location: false },
  kill_switches: { global: false }, rate_limit_per_hour: 60, timeout_seconds: 30, cost_cap_per_day: 10 };

describe('plc external9 slice', () => {
  it('carries one operation per item PLC-117..125', () => {
    expect(PLCEXTERNAL9_OPS.map((o) => o.item)).toEqual(
      ['PLC-117', 'PLC-118', 'PLC-119', 'PLC-120', 'PLC-121', 'PLC-122', 'PLC-123', 'PLC-124', 'PLC-125']);
  });
  it('PLC-117 preview when liveFetch off; refused when disabled or destination not allowlisted', async () => {
    const store = fakeStore();
    const ok = await runPlcExternal9(store as never, ctx, 'connector-read',
      { connectorKey: 'maps', source: 'maps', destination: 'maps.example.com' }, settings) as { decision: string };
    expect(ok.decision).toBe('preview_only');
    const bad = await runPlcExternal9(store as never, ctx, 'connector-read',
      { connectorKey: 'maps', source: 'maps', destination: 'evil.example.com' }, settings) as { decision: string; fallback: string };
    expect(bad.decision).toBe('refused_destination');
    expect(bad.fallback).toBe('manual_entry');
    const off = await runPlcExternal9(store as never, ctx, 'connector-read',
      { connectorKey: 'maps', source: 'maps', destination: 'maps.example.com' }, { ...settings, enabled: false }) as { decision: string };
    expect(off.decision).toBe('refused_disabled');
  });
  it('PLC-118 editor validates and refuses secret material', async () => {
    const store = fakeStore();
    const r = await runPlcExternal9(store as never, ctx, 'connector-register',
      { key: 'prices', name: 'Prices', owner: 'procurement', environment: 'prod', tenantId: 't1',
        readScope: 'vendors,prices', allowlist: 'prices.example.com', classification: 'internal',
        retentionHours: 48, sources: 'prices' }, settings) as { decision: string; problems: string[] };
    expect(r.decision).toBe('awaiting_admin_settings_save');
    expect(r.problems).toEqual([]);
    await expect(runPlcExternal9(store as never, ctx, 'connector-register',
      { key: 'x', name: 'api_key=abc', owner: 'o', environment: 'prod', tenantId: 't1', readScope: 'a',
        allowlist: 'a.example.com', classification: 'internal', retentionHours: 1, sources: 'a' }, settings))
      .rejects.toThrow(/vault/);
  });
  it('PLC-119 egress drops unneeded and sensitive, blocks secrets; PLC-120 refuses by default', async () => {
    const store = fakeStore();
    const plan = await runPlcExternal9(store as never, ctx, 'egress-plan',
      { connectorKey: 'maps', destination: 'maps.example.com',
        fields: 'site|public|true|TWR-1\nsalary|financial|true|100\nnote|internal|false|x' }, settings) as
      { ok: boolean; send: Array<{ name: string }>; dropped: string[] };
    expect(plan.ok).toBe(true);
    expect(plan.send.map((s) => s.name)).toEqual(['site']);
    expect(plan.dropped).toEqual(['salary', 'note']);
    const cls = await runPlcExternal9(store as never, ctx, 'classification-check',
      { dataClass: 'personal', purpose: 'lookup' }, settings) as { allowed: boolean };
    expect(cls.allowed).toBe(false);
  });
  it('PLC-121 provenance and PLC-122 conflict/unavailable, nothing invented', async () => {
    const store = fakeStore();
    const fact = await runPlcExternal9(store as never, ctx, 'fact-provenance',
      { value: '42', source: 'prices', ref: 'https://prices.example.com/42',
        validUntil: new Date(Date.now() + 3600_000).toISOString(), freshnessHours: 24,
        sourceConfidence: 0.9, extractionConfidence: 0.8 }, settings) as { usable: boolean };
    expect(fact.usable).toBe(true);
    const conflict = await runPlcExternal9(store as never, ctx, 'reconcile',
      { field: 'price', facts: '10|a|ref-a\n12|b|ref-b' }, settings) as { state: string; values: unknown[]; invented: boolean };
    expect(conflict.state).toBe('conflict');
    expect(conflict.values).toEqual(['10', '12']);
    expect(conflict.invented).toBe(false);
    const absent = await runPlcExternal9(store as never, ctx, 'reconcile',
      { field: 'price', facts: '' }, settings) as { state: string; fallback: string };
    expect(absent.state).toBe('unavailable');
    expect(absent.fallback).toBe('manual_entry');
  });
  it('PLC-123 isolated cache, PLC-124 no training, PLC-125 kill switch blocks', async () => {
    const store = fakeStore();
    const cache = await runPlcExternal9(store as never, ctx, 'cache-plan',
      { project: 'PMIS', source: 'maps', version: 'v2', ttlHours: 12, revoked: false }, settings) as { fresh: boolean; cacheKey: string };
    expect(cache.fresh).toBe(true);
    expect(cache.cacheKey).toContain('PMIS');
    const revoked = await runPlcExternal9(store as never, ctx, 'cache-plan',
      { project: 'PMIS', source: 'maps', version: 'v2', ttlHours: 12, revoked: true }, settings) as { fresh: boolean };
    expect(revoked.fresh).toBe(false);
    const storage = await runPlcExternal9(store as never, ctx, 'storage-policy',
      { retentionHours: 24, trainingRequested: true }, settings) as { compliant: boolean; problems: string[] };
    expect(storage.compliant).toBe(false);
    expect(storage.problems).toContain('training_refused');
    const kill = await runPlcExternal9(store as never, ctx, 'kill-switch',
      { level: 'global', source: 'maps' }, { ...settings, kill_switches: { global: true } }) as
      { active: boolean; failure: { estimate: null; fallback: string } };
    expect(kill.active).toBe(true);
    expect(kill.failure.estimate).toBeNull();
    expect(kill.failure.fallback).toBe('manual_entry');
  });
});
