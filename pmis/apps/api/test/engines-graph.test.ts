import { describe, expect, it } from 'vitest';
import { analyseGraph, graphImpact } from '../src/engines/graph';
import { canTransitionEsign, formatDocumentRef, parseDocumentRef, slotIsGlobal, slotOwnerError } from '../src/engines/document-esign';
import { ENGINE_REGISTRY, EXPECTED_ENGINE_COUNT, engineHealth, orchestrationView, registryErrors } from '../src/engines/orchestration';

/** Package I: the one dependency graph engine + documents/e-sign vocabulary. Pure, no database. */
describe('graph engine', () => {
  const nodes = [{ id: 'a', duration: 2 }, { id: 'b', duration: 3 }, { id: 'c', duration: 1 }, { id: 'd', duration: 4 }];
  const edges = [
    { from: 'a', to: 'b', type: 'FS' as const, lag: 1 },
    { from: 'a', to: 'c', type: 'SS' as const },
    { from: 'b', to: 'd', type: 'FS' as const },
    { from: 'c', to: 'd', type: 'FF' as const },
  ];
  it('orders topologically and finds the critical path with lag', () => {
    const r = analyseGraph(nodes, edges);
    expect(r.ok).toBe(true);
    expect(r.order.indexOf('a')).toBeLessThan(r.order.indexOf('b'));
    expect(r.order.indexOf('b')).toBeLessThan(r.order.indexOf('d'));
    expect(r.criticalPath).toEqual(['a', 'b', 'd']);
    expect(r.criticalLength).toBe(2 + 1 + 3 + 4);
  });
  it('returns the cycle as a closed path', () => {
    const r = analyseGraph(nodes, [...edges, { from: 'd', to: 'a' }]);
    expect(r.ok).toBe(false);
    expect(r.cycle?.[0]).toBe(r.cycle?.[r.cycle.length - 1]);
    expect(r.cycle).toContain('b');
  });
  it('refuses unknown endpoints, self loops and duplicates instead of dropping them', () => {
    const r = analyseGraph(nodes, [{ from: 'a', to: 'zz' }, { from: 'a', to: 'a' }, edges[0]!, edges[0]!]);
    expect(r.ok).toBe(false);
    expect(r.errors.join(' ')).toMatch(/unknown_endpoint/);
    expect(r.errors.join(' ')).toMatch(/self_loop/);
    expect(r.errors.join(' ')).toMatch(/duplicate_edge/);
  });
  it('impact is bounded, directional and cycle-safe', () => {
    expect(graphImpact(nodes, edges, 'a').map((x) => x.id)).toEqual(['b', 'c', 'd']);
    expect(graphImpact(nodes, edges, 'd', 'upstream').map((x) => x.id)).toEqual(['b', 'c', 'a']);
    expect(graphImpact(nodes, [...edges, { from: 'd', to: 'a' }], 'a', 'downstream', 2).every((x) => x.depth <= 2)).toBe(true);
  });
});

describe('documents / e-sign vocabulary', () => {
  it('envelope states move forward only', () => {
    expect(canTransitionEsign('draft', 'sent')).toBe(true);
    expect(canTransitionEsign('sent', 'signed')).toBe(true);
    expect(canTransitionEsign('signed', 'sent')).toBe(false);
    expect(canTransitionEsign('declined', 'draft')).toBe(false);
    expect(canTransitionEsign('failed', 'draft')).toBe(true);
  });
  it('document refs name a slot or a record; free text stays legacy', () => {
    const id = '123e4567-e89b-12d3-a456-426614174000';
    expect(parseDocumentRef(`slot:${id}`)).toEqual({ kind: 'slot', slotId: id });
    expect(parseDocumentRef(`record:risks:${id}`)).toEqual({ kind: 'record', register: 'risks', recordId: id });
    expect(parseDocumentRef('doc-123')).toEqual({ kind: 'legacy', ref: 'doc-123' });
    expect(formatDocumentRef({ kind: 'slot', slotId: id })).toBe(`slot:${id}`);
  });
  it('a slot has exactly one owner; party slots are global', () => {
    expect(slotOwnerError({ party: 'p1' })).toBeNull();
    expect(slotOwnerError({})).toMatch(/slot_owner_count:0/);
    expect(slotOwnerError({ task: 't1', party: 'p1' })).toMatch(/slot_owner_count:2/);
    expect(slotIsGlobal('party')).toBe(true);
    expect(slotIsGlobal('task')).toBe(false);
  });
});

describe('orchestration registry (one list gathers every engine)', () => {
  it('is complete and internally consistent: PMIS + PMO + both, links resolve, settings doors named', () => {
    expect(ENGINE_REGISTRY.length).toBe(38);
    expect(EXPECTED_ENGINE_COUNT).toBe(38);
    expect(registryErrors()).toEqual([]);
    expect(ENGINE_REGISTRY.some((e) => e.layer === 'pmo')).toBe(true);
    expect(ENGINE_REGISTRY.some((e) => e.layer === 'both')).toBe(true);
    const automation = ENGINE_REGISTRY.find((e) => e.key === 'automation')!;
    expect(automation.job_codes).toContain('automation_flows');
    expect(automation.settings_door).toMatch(/OFF/);
    expect(ENGINE_REGISTRY.find((e) => e.key === 'project_portfolio')!.links).toContain('automation');
  });
  it('derives health from the scheduler registry, never inventing state', () => {
    const entry = ENGINE_REGISTRY.find((e) => e.key === 'automation')!;
    const job = (code: string, is_active: boolean, last_error = false) => ({ code, is_active, cadence: 'daily', last_run_at: null, last_error });
    expect(engineHealth(entry, new Map())).toBe('not_registered');
    expect(engineHealth(entry, new Map([['automation_flows', job('automation_flows', false)], ['alert_rules', job('alert_rules', false)]]))).toBe('off');
    expect(engineHealth(entry, new Map([['automation_flows', job('automation_flows', true)], ['alert_rules', job('alert_rules', false)]]))).toBe('partial');
    expect(engineHealth(entry, new Map([['automation_flows', job('automation_flows', true, true)], ['alert_rules', job('alert_rules', true)]]))).toBe('error');
    expect(engineHealth(entry, new Map([['automation_flows', job('automation_flows', true)], ['alert_rules', job('alert_rules', true)]]))).toBe('ok');
    expect(engineHealth(ENGINE_REGISTRY.find((e) => e.key === 'settings')!, new Map())).toBe('event_driven');
  });
  it('freezes the engine count: growth or a duplicate link is a registry error, never silent', () => {
    expect(registryErrors([...ENGINE_REGISTRY, ENGINE_REGISTRY[0]!])).toContain(`engine_count:${EXPECTED_ENGINE_COUNT + 1}!=${EXPECTED_ENGINE_COUNT}`);
    const dup = ENGINE_REGISTRY.map((e) => (e.key === 'automation' ? { ...e, links: [...e.links, e.links[0]!] } : e));
    expect(registryErrors(dup)).toContain('duplicate_link:automation');
    const noDoor = ENGINE_REGISTRY.map((e) => (e.key === 'automation' ? { ...e, settings_door: '' } : e));
    expect(registryErrors(noDoor)).toContain('no_settings_door:automation');
  });
  it('view counts reconcile to the registry total', () => {
    const v = orchestrationView([], { automation_settings: null, automation_flows_present: false, pmo_ticks_present: false, job_runs_available: false }) as any;
    expect(v.job_runs_available).toBe(false);
    expect(v.engine_count).toBe(ENGINE_REGISTRY.length);
    expect(Object.values(v.health_counts).reduce((a: number, n: any) => a + n, 0)).toBe(v.engine_count);
    expect(v.driving.activation).toMatch(/System Admin only/);
    expect(v.driving.outbox).toMatch(/canonical layer-free occurrence dedupe/);
  });
});
