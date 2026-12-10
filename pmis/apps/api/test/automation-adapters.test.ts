import { describe, expect, it } from 'vitest';
import type { AutomationEvent, AutomationLogEntry, AutomationRule } from '../src/automation/automation-action';
import { buildAdapters, fillTemplate, NotifyAction, ProposeVersionAction, SetFieldAction, type AutomationDb } from '../src/automation/automation-adapters';
import { runRules } from '../src/automation/automation-runner';

/** The adapters of the rule builder: params, dry run (writes nothing) and the calls of a live run. Pure, no database. */
const REC = '11111111-1111-4111-8111-111111111111';
const TRG = '22222222-2222-4222-8222-222222222222';
const ev = (after: Record<string, unknown> = {}): AutomationEvent => ({ register_key: 'orders', record_id: REC, kind: 'state_changed', before: { state: 'entry' }, after: { state: 'approved', code: 'PO-7', ...after } });
const fake = () => { const calls: [string, unknown[]][] = []; const db: AutomationDb = { async call(fn, args) { calls.push([fn, args]); return fn === 'automation_set_field' ? true : 1; } }; return { db, calls }; };
const sink = () => { const rows: AutomationLogEntry[] = []; return { rows, log: { async write(e: AutomationLogEntry) { rows.push(e); } } }; };
const rule = (actions: AutomationRule['actions']): AutomationRule => ({ id: 'r1', code: 'R1', enabled: true, register_key: 'orders', on: 'state_changed', when: [{ field: 'state', op: 'eq', value: 'approved' }], actions });

describe('fillTemplate', () => {
  it('fills fields of the record and leaves a missing one empty', () => {
    expect(fillTemplate('{code} is {state}{nope}.', ev())).toBe('PO-7 is approved.');
  });
});

describe('notify', () => {
  it('validates the recipient, title and text', () => {
    const a = new NotifyAction(fake().db);
    expect(a.validate({ recipient: 'everyone', title: '', body: 'x' }).map((e) => e.path)).toEqual(['/recipient', '/title']);
    expect(a.validate({ recipient: 'creator', title: 't', body: 'b' })).toEqual([]);
  });
  it('plans a filled notice and applies it through automation_notify', async () => {
    const { db, calls } = fake();
    const a = new NotifyAction(db);
    const [p] = await a.plan({ recipient: 'ball_in_court', title: '{code} approved', body: 'Order {code} is {state}.' }, ev());
    expect(p?.summary).toContain('PO-7 approved');
    await a.apply(p!);
    expect(calls).toEqual([['automation_notify', [REC, 'ball_in_court', 'PO-7 approved', 'Order PO-7 is approved.']]]);
  });
});

describe('set_field', () => {
  it('plans nothing when the field already holds a value', async () => {
    expect(await new SetFieldAction(fake().db).plan({ field: 'note', value: 'x' }, ev({ note: 'kept' }))).toEqual([]);
  });
  it('rejects a bad field code and an empty value', () => {
    expect(new SetFieldAction(fake().db).validate({ field: 'Bad-Field', value: '' }).map((e) => e.path)).toEqual(['/field', '/value']);
  });
  it('fills an empty field, and a refused fill is an error the runner logs', async () => {
    const { db, calls } = fake();
    const a = new SetFieldAction(db);
    const [p] = await a.plan({ field: 'note', value: 'auto' }, ev());
    await a.apply(p!);
    expect(calls[0]).toEqual(['automation_set_field', [REC, 'note', '"auto"']]);
    const refuse = new SetFieldAction({ async call() { return false; } });
    await expect(refuse.apply(p!)).rejects.toThrow('field_not_filled');
  });
});

describe('propose_version', () => {
  it('needs the id of a link trigger', () => {
    expect(new ProposeVersionAction(fake().db).validate({ trigger_id: 'x' })).toEqual([{ path: '/trigger_id', code: 'invalid' }]);
  });
  it('proposes for the record of the event', async () => {
    const { db, calls } = fake();
    const a = new ProposeVersionAction(db);
    const [p] = await a.plan({ trigger_id: TRG }, ev());
    await a.apply(p!);
    expect(calls).toEqual([['automation_propose_version', [TRG, REC]]]);
  });
});

describe('with the runner', () => {
  const actions: AutomationRule['actions'] = [
    { kind: 'notify', params: { recipient: 'creator', title: 'Done', body: '{code} is approved' } },
    { kind: 'set_field', params: { field: 'note', value: 'auto' } },
    { kind: 'propose_version', params: { trigger_id: TRG } },
  ];
  it('a dry run calls the database never and shows the three sentences', async () => {
    const { db, calls } = fake(); const { rows, log } = sink();
    const out = await runRules([rule(actions)], ev(), buildAdapters(db), log, { dryRun: true });
    expect(calls).toEqual([]);
    expect(out[0]?.effects.map((e) => e.kind)).toEqual(['notify', 'set_field', 'propose_version']);
    expect(rows[0]?.dry_run).toBe(true);
  });
  it('a live run applies all three, and a failing one does not stop the next', async () => {
    const calls: string[] = [];
    const db: AutomationDb = { async call(fn) { calls.push(fn); if (fn === 'automation_set_field') throw new Error('no_data_found'); return 1; } };
    const { log } = sink();
    const out = await runRules([rule(actions)], ev(), buildAdapters(db), log, { dryRun: false });
    expect(calls).toEqual(['automation_notify', 'automation_set_field', 'automation_propose_version']);
    expect(out[0]?.effects.map((e) => e.ok)).toEqual([true, false, true]);
  });
});
