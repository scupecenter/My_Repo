import { describe, expect, it } from 'vitest';
import type { AutomationEvent } from '../src/automation/automation-action';
import { AssignAction, CreateRecordAction, TransitionAction, WebhookAction, buildAdapters, type AutomationDb } from '../src/automation/automation-adapters';

const REC = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const ev: AutomationEvent = { register_key: 'orders', record_id: REC, kind: 'created', before: {}, after: { state: 'entry', code: 'PO-7' } };
const fake = () => { const calls: [string, unknown[]][] = []; const db: AutomationDb = { async call(fn, args) { calls.push([fn, args]); return true; } }; return { db, calls }; };

describe('automation actions completion (8105)', () => {
  it('registers all seven adapters on the one engine', () => {
    expect([...buildAdapters(fake().db).keys()].sort()).toEqual(['assign', 'create_record', 'notify', 'propose_version', 'set_field', 'transition', 'webhook']);
  });
  it('assign validates the user and applies with an idempotency key', async () => {
    const { db, calls } = fake(); const a = new AssignAction(db);
    expect(a.validate({ user_id: 'x' })).toHaveLength(1);
    const [p] = await a.plan({ user_id: USER }, ev); await a.apply(p!);
    expect(calls[0]?.[0]).toBe('automation_assign'); expect(String(calls[0]?.[1][2])).toContain('assign-');
  });
  it('transition is submit only', async () => {
    const a = new TransitionAction(fake().db);
    expect(a.validate({ action: 'approve' })).toHaveLength(1);
    expect(await a.plan({ action: 'submit' }, ev)).toHaveLength(1);
  });
  it('create_record fills templates and webhook requires https', async () => {
    const { db, calls } = fake();
    const c = new CreateRecordAction(db);
    const [p] = await c.plan({ register_key: 'issues', data: { title: 'From {code}' } }, ev); await c.apply(p!);
    expect(calls[0]?.[1][2]).toContain('From PO-7');
    expect(new WebhookAction(db).validate({ url: 'http://example.com/hook' })).toHaveLength(1);
    expect(new WebhookAction(db).validate({ url: 'https://example.com/hook' })).toEqual([]);
  });
  it('webhook refuses a URL with a user name or password, whatever the host looks like', () => {
    const w = new WebhookAction(fake().db);
    expect(w.validate({ url: 'https://allowed.example:x@attacker.test/' })).toHaveLength(1);
    expect(w.validate({ url: 'https://user:pw@allowed.example/' })).toHaveLength(1);
    expect(w.validate({ url: 'https://allowed.example\\@attacker.test/' })).toHaveLength(1);
    expect(w.validate({ url: 'https://allowed.example:8443/hook' })).toEqual([]);
  });
});
