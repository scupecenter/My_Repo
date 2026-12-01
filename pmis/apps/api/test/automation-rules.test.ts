import { describe, expect, it, vi } from 'vitest';
import type { AutomationRule } from '../src/automation/automation-action';
import { AutomationService, PREVIEW_SAMPLE } from '../src/automation/automation.service';
import { AutomationRulesService } from '../src/settings/automation-rules.service';

/**
 * The hook (prepare/run), the preview and the Settings doors of the automation rule builder (migration 1170), over a fake database that answers the
 * automation functions. The SQL itself is covered by the db-security suite; here the TypeScript around it.
 */
const REC = '11111111-1111-4111-8111-111111111111';

interface FakeCall { text: string; values: unknown[] }
interface Handlers {
  rules?: unknown;
  snapshot?: unknown;
  previewRecords?: unknown[];
  failQueriesContaining?: string;
  builder?: Record<string, unknown>;
}

function fakeDb(handlers: Handlers) {
  const calls: FakeCall[] = [];
  // $queryRaw(Prisma.sql`...`) passes one Sql object; $executeRaw`...` as a tagged template passes (strings, ...values)
  const answer = async (...args: unknown[]): Promise<unknown> => {
    const first = args[0] as { strings?: readonly string[]; values?: unknown[] } | readonly string[];
    const text = Array.isArray(first) ? (first as readonly string[]).join(' ') : (first as { strings: readonly string[] }).strings.join(' ');
    const values = Array.isArray(first) ? args.slice(1) : [...((first as { values: unknown[] }).values ?? [])];
    calls.push({ text, values });
    if (handlers.failQueriesContaining && text.includes(handlers.failQueriesContaining)) throw new Error('db down');
    if (text.includes('automation_builder_state')) return [{ j: handlers.builder ?? { enabled: true, max_rules_per_register: 50, max_clauses: 10, log_keep_days: 90 } }];
    if (text.includes('automation_builder_set')) return [{ j: JSON.parse(String(values[0])) }];
    if (text.includes('automation_log_purge')) return [{ n: 0 }];
    if (text.includes('automation_rules_for')) return [{ j: handlers.rules ?? [] }];
    if (text.includes('automation_snapshot')) return [{ j: handlers.snapshot ?? null }];
    if (text.includes('automation_preview_records')) return [{ j: handlers.previewRecords ?? [] }];
    if (text.includes('automation_notify')) return [{ r: 1 }];
    if (text.includes('automation_set_field')) return [{ r: true }];
    if (text.includes('automation_propose_version')) return [{ r: 1 }];
    return 1; // savepoints and the log write
  };
  const tx = { $queryRaw: answer, $executeRaw: answer };
  return { db: { tx } as never, calls };
}

const ruleJson = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  code: 'on_approve',
  enabled: true,
  register_key: 'orders',
  on: 'state_changed',
  when: [{ field: 'state', op: 'eq', value: 'approved' }],
  actions: [{ kind: 'notify', params: { recipient: 'creator', title: '{code} approved', body: 'Order {code} is {state}.' } }],
  ...over,
});

describe('prepare and run', () => {
  it('prepare is null when no rule applies and run is then a no-op', async () => {
    const { db, calls } = fakeDb({});
    const svc = new AutomationService(db);
    const prep = await svc.prepare('orders', 'created', null);
    expect(prep).toBeNull();
    await svc.run('orders', 'created', REC, prep);
    expect(calls.filter((c) => c.text.includes('automation_snapshot'))).toHaveLength(0);
  });

  it('captures the record before the write when a rule applies', async () => {
    const { db, calls } = fakeDb({ rules: [ruleJson()], snapshot: { state: 'review', data: { code: 'PO-7' } } });
    const svc = new AutomationService(db);
    const prep = await svc.prepare('orders', 'field_changed', REC);
    expect(prep?.before).toEqual({ code: 'PO-7', state: 'review' });
    expect(prep?.rules).toHaveLength(1);
    expect(calls.filter((c) => c.text.includes('automation_snapshot'))).toHaveLength(1);
  });

  it('runs a matched rule after the write: the effect through the function, the entry in the log', async () => {
    const { db, calls } = fakeDb({ rules: [ruleJson()], snapshot: { state: 'approved', data: { code: 'PO-7' } } });
    const svc = new AutomationService(db);
    const prep = await svc.prepare('orders', 'state_changed', REC);
    prep!.before.state = 'entry';
    await svc.run('orders', 'state_changed', REC, prep);
    const notify = calls.find((c) => c.text.includes('automation_notify'));
    expect(notify?.values).toEqual([REC, 'creator', 'PO-7 approved', 'Order PO-7 is approved.']);
    const log = calls.find((c) => c.text.includes('automation_log_write'));
    expect(log?.values[0]).toBe('r1');
    expect(log?.values[1]).toBe(REC);
    expect(log?.values[2]).toBe(false); // not a dry run
    expect(log?.values[3]).toBe(true); // matched
    const effects = JSON.parse(String(log?.values[4])) as { kind: string; ok: boolean }[];
    expect(effects).toEqual([{ kind: 'notify', summary: 'Notify the creator of the record: PO-7 approved', ok: true }]);
  });

  it('writes nothing and applies nothing when the clauses do not hold', async () => {
    const { db, calls } = fakeDb({ rules: [ruleJson()], snapshot: { state: 'review', data: {} } });
    const svc = new AutomationService(db);
    const prep = await svc.prepare('orders', 'state_changed', REC);
    await svc.run('orders', 'state_changed', REC, prep);
    expect(calls.some((c) => c.text.includes('automation_notify'))).toBe(false);
    expect(calls.some((c) => c.text.includes('automation_log_write'))).toBe(false);
  });

  it('rolls back a preparation failure and leaves the save usable', async () => {
    const { db, calls } = fakeDb({ failQueriesContaining: 'automation_rules_for' });
    expect(await new AutomationService(db).prepare('orders', 'created', null)).toBeNull();
    expect(calls.some((c) => c.text.includes('ROLLBACK TO SAVEPOINT automation_prepare'))).toBe(true);
    expect(calls.at(-1)?.text).toContain('RELEASE SAVEPOINT automation_prepare');
  });

  it('rolls back a failed log insert to the run savepoint', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const { db, calls } = fakeDb({ snapshot: { state: 'approved', data: {} }, failQueriesContaining: 'automation_log_write' });
    await new AutomationService(db).run('orders', 'state_changed', REC, { rules: [ruleJson() as unknown as AutomationRule], before: { state: 'entry' } });
    expect(calls.some((c) => c.text.includes('ROLLBACK TO SAVEPOINT automation_run'))).toBe(true);
    expect(calls.at(-1)?.text).toContain('RELEASE SAVEPOINT automation_run');
    vi.restoreAllMocks();
  });

  it('a failing run never fails the save', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const { db } = fakeDb({ failQueriesContaining: 'automation_snapshot' });
    const svc = new AutomationService(db);
    const prepared = { rules: [ruleJson() as unknown as AutomationRule], before: {} };
    await expect(svc.run('orders', 'state_changed', REC, prepared)).resolves.toBeUndefined();
    vi.restoreAllMocks();
  });
});

describe('preview', () => {
  const records = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `22222222-2222-4222-8222-${String(i).padStart(12, '0')}`, state: i % 2 === 0 ? 'approved' : 'entry', data: { code: `PO-${i}` } }));

  it('counts every match and runs the full dry run on the first 20 only', async () => {
    const { db, calls } = fakeDb({ previewRecords: records(50) });
    const svc = new AutomationService(db);
    const out = await svc.preview({
      id: null,
      register_key: 'orders',
      on: 'state_changed',
      when: [{ field: 'state', op: 'eq', value: 'approved' }],
      actions: [{ kind: 'notify', params: { recipient: 'creator', title: '{code} approved', body: 'Order {code} is {state}.' } }],
    });
    expect(out.records).toBe(50);
    expect(out.matched).toBe(25);
    expect(out.sampled).toBe(PREVIEW_SAMPLE);
    expect(out.effects).toHaveLength(PREVIEW_SAMPLE);
    expect(out.effects[0]).toBe('Notify the creator of the record: PO-0 approved');
    // a draft (no id) never writes a dry-run log
    expect(calls.some((c) => c.text.includes('automation_log_write'))).toBe(false);
    // nothing is applied in a dry run
    expect(calls.some((c) => c.text.includes('automation_notify') && !c.text.includes('SAVEPOINT'))).toBe(false);
  });

  it('logs the dry run of a saved rule, marked as such', async () => {
    const { db, calls } = fakeDb({ previewRecords: records(2) });
    const svc = new AutomationService(db);
    await svc.preview({
      id: '33333333-3333-4333-8333-333333333333',
      register_key: 'orders',
      on: 'state_changed',
      when: [{ field: 'state', op: 'eq', value: 'approved' }],
      actions: [{ kind: 'notify', params: { recipient: 'creator', title: 't', body: 'b' } }],
    });
    const log = calls.find((c) => c.text.includes('automation_log_write'));
    expect(log?.values[0]).toBe('33333333-3333-4333-8333-333333333333');
    expect(log?.values[2]).toBe(true); // dry run
  });
});

describe('settings doors', () => {
  const svc = (admin: boolean, db: unknown) =>
    new AutomationRulesService(db as never, { isSystemAdmin: async () => admin } as never, new AutomationService(db as never));

  it('refuses a non-admin before touching the database', async () => {
    const { db, calls } = fakeDb({});
    await expect(svc(false, db).get()).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it('rejects a save without a reason or with a bad action kind', async () => {
    const { db } = fakeDb({});
    const s = svc(true, db);
    await expect(s.save(null, { rule: ruleJson(), reason: 'x' })).rejects.toThrow();
    await expect(s.save(null, { rule: { ...ruleJson(), actions: [{ kind: 'delete_record', params: {} }] }, reason: 'a good reason' })).rejects.toThrow();
    await expect(s.preview({ register_key: 'orders', on: 'created', when: [], actions: [] })).rejects.toThrow();
  });

  it('refuses a save and a preview with 409 conflict while the builder is off', async () => {
    const { db } = fakeDb({ builder: { enabled: false, max_rules_per_register: 50, max_clauses: 10, log_keep_days: 90 } });
    const s = svc(true, db);
    await expect(s.save(null, { rule: ruleJson(), reason: 'a good reason' })).rejects.toMatchObject({ status: 409 });
    await expect(s.preview({ register_key: 'orders', on: 'created', when: [], actions: ruleJson().actions })).rejects.toMatchObject({ status: 409 });
  });

  it('reads the switch for a System Admin only, purges old log rows on open, and validates the switch input', async () => {
    const { db, calls } = fakeDb({});
    await expect(svc(false, db).builder()).rejects.toThrow();
    expect(calls).toHaveLength(0);
    const s = svc(true, db);
    await s.builder();
    expect(calls.some((c) => c.text.includes('automation_log_purge'))).toBe(true);
    const ok = { enabled: true, max_rules_per_register: 50, max_clauses: 10, log_keep_days: 90, reason: 'Start the builder' };
    await expect(s.setBuilder({ ...ok, reason: 'x' })).rejects.toThrow();
    await expect(s.setBuilder({ ...ok, max_clauses: 11 })).rejects.toThrow();
    await expect(s.setBuilder({ ...ok, log_keep_days: 0 })).rejects.toThrow();
    await expect(s.setBuilder({ ...ok, extra: 1 })).rejects.toThrow();
    const saved = (await s.setBuilder(ok)) as Record<string, unknown>;
    expect(saved).toMatchObject({ enabled: true, max_rules_per_register: 50, max_clauses: 10, log_keep_days: 90 });
    expect(saved).not.toHaveProperty('reason');
  });
});
