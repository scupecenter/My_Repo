import { describe, expect, it } from 'vitest';
import type { AutomationAction, AutomationActionKind, AutomationEvent, AutomationLogEntry, AutomationRule } from '../src/automation/automation-action';
import { MAX_EFFECTS_PER_EVENT, clauseHolds, runRules } from '../src/automation/automation-runner';

const ev: AutomationEvent = { register_key: 'procurement', record_id: 'r1', kind: 'state_changed', before: { state: 'draft' }, after: { state: 'approved', order_status: 'Delivered' } };
const rule = (over: Partial<AutomationRule> = {}): AutomationRule => ({ id: 'a', code: 'a', enabled: true, register_key: 'procurement', on: 'state_changed', when: [{ field: 'state', op: 'eq', value: 'approved' }], actions: [{ kind: 'notify', params: {} }], ...over });
const sink = () => { const rows: AutomationLogEntry[] = []; return { rows, write: async (e: AutomationLogEntry) => { rows.push(e); } }; };
const fake = (applied: string[], n = 1, fail = false): Map<AutomationActionKind, AutomationAction> => new Map([['notify', {
  kind: 'notify', validate: () => [],
  plan: async () => Array.from({ length: n }, (_, i) => ({ kind: 'notify' as const, summary: `tell ${i}`, effect: i })),
  apply: async (p) => { if (fail) throw new Error('boom'); applied.push(p.summary); },
}]]);

describe('automation rule runner', () => {
  it('evaluates clauses on the record after the change', () => {
    expect(clauseHolds({ field: 'state', op: 'eq', value: 'approved' }, ev)).toBe(true);
    expect(clauseHolds({ field: 'state', op: 'changed' }, ev)).toBe(true);
    expect(clauseHolds({ field: 'order_status', op: 'in', value: ['Open', 'Delivered'] }, ev)).toBe(true);
    expect(clauseHolds({ field: 'pr_no', op: 'empty' }, ev)).toBe(true);
    expect(clauseHolds({ field: 'order_status', op: 'ne', value: 'Delivered' }, ev)).toBe(false);
  });
  it('a dry run applies nothing and logs what would happen', async () => {
    const applied: string[] = [], log = sink();
    const out = await runRules([rule()], ev, fake(applied), log, { dryRun: true });
    expect(applied).toEqual([]);
    expect(out[0]).toMatchObject({ dry_run: true, matched: true, effects: [{ summary: 'tell 0', ok: true }] });
    expect(log.rows).toHaveLength(1);
  });
  it('a live run applies, and a failing effect is logged without stopping the event', async () => {
    const applied: string[] = [], log = sink();
    await runRules([rule()], ev, fake(applied, 2), log, { dryRun: false });
    expect(applied).toEqual(['tell 0', 'tell 1']);
    const bad = await runRules([rule()], ev, fake([], 1, true), sink(), { dryRun: false });
    expect(bad[0]!.effects[0]).toMatchObject({ ok: false, error: 'boom' });
  });
  it('skips disabled rules, other registers, other events and unmatched conditions, and logs nothing for them', async () => {
    const log = sink();
    const rules = [rule({ enabled: false }), rule({ register_key: 'hlc' }), rule({ on: 'created' }), rule({ when: [{ field: 'state', op: 'eq', value: 'draft' }] })];
    expect(await runRules(rules, ev, fake([]), log, { dryRun: false })).toEqual([]);
    expect(log.rows).toEqual([]);
  });
  it('reports an action that has no adapter yet, and caps the effects of one event', async () => {
    const out = await runRules([rule({ actions: [{ kind: 'create_task', params: {} }] })], ev, new Map(), sink(), { dryRun: true });
    expect(out[0]!.effects[0]).toMatchObject({ ok: false, error: 'action_not_available' });
    const many = await runRules([rule()], ev, fake([], MAX_EFFECTS_PER_EVENT + 3), sink(), { dryRun: true });
    expect(many[0]!.effects.filter((e) => e.error === 'effect_limit')).toHaveLength(3);
  });
});
