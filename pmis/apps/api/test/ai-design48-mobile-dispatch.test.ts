import { describe, expect, it } from 'vitest';
import { MOBILE_OPS, runMobile } from '../src/ai-design48/mobile.dispatch';
import type { Ai48Ctx, Ai48Store } from '../src/ai-design48/persisted';

const ITEMS = ["MOB-01","MOB-02","MOB-03","MOB-04","MOB-05","MOB-06","MOB-07","MOB-08","MOB-09","MOB-10","MOB-11","MOB-12","MOB-14","MOB-15","MOB-16","MOB-17","MOB-18","SURF-09","AI-14.01","AI-14.02","AI-14.03","AI-14.04","AI-14.05","AI-14.07","AI-14.08","AI-14.09","AI-14.10"];
const saved: Array<Record<string, unknown>> = [];
const store = {
  require: () => undefined,
  saveRecord: async (r: Record<string, unknown>) => { saved.push(r); return { id: 'rec-1', ...r }; },
  listRecords: async () => [],
  getRecord: async () => { throw new Error('not found'); },
} as unknown as Ai48Store;
const ctx = { scope: { user_id: 'u1', roles: ['pm'], regions: null, is_admin: false }, grants: ['ai.view', 'ai.edit'] } as unknown as Ai48Ctx;
const settings: Record<string, unknown> = { voiceEnabled: true, voiceConfirmPhrase: 'confirm' };

/** Acceptance contract: every MOB/AI-14 item has a typed op, no forged-scope field. */
describe('ai48 mobile operations', () => {
  it('covers every item with typed fields and no forged-scope field', () => {
    const covered = new Set(MOBILE_OPS.map((o) => o.item));
    for (const item of ITEMS) expect(covered.has(item)).toBe(true);
    for (const op of MOBILE_OPS) for (const field of op.fields) {
      expect(['scope', 'permissions', 'tenantId', 'userId', 'roles', 'regions']).not.toContain(field.name);
    }
  });
  it('voice writes need explicit confirmation; unconfirmed never executes', async () => {
    const no = await runMobile(store, ctx, 'voice-confirm', { action: 'send report', diffSummary: '1 row', recordCount: 1, confirmation: 'ok' }, settings) as { confirmed: boolean; executed: boolean };
    expect(no.confirmed).toBe(false); expect(no.executed).toBe(false);
    const yes = await runMobile(store, ctx, 'voice-confirm', { action: 'send report', diffSummary: '1 row', recordCount: 1, confirmation: 'confirm' }, settings) as { confirmed: boolean; executed: boolean };
    expect(yes.confirmed).toBe(true); expect(yes.executed).toBe(false);
  });
  it('highly-sensitive voice stays local and device limits deny oversize', async () => {
    const p = await runMobile(store, ctx, 'voice-provider', { sensitivity: 'highly-sensitive', channel: 'mobile' }, settings) as { provider: string };
    expect(p.provider).toBe('local-only');
    const d = await runMobile(store, ctx, 'device-limits', { bytes: 999_000_000, count: 1, sensitivity: 'normal' }, settings) as { allowed: boolean };
    expect(d.allowed).toBe(false);
  });
  it('record QC quarantines missing required fields without silent edit', async () => {
    const q = await runMobile(store, ctx, 'record-qc', { recordKind: 'site', values: 'code=S1' }, settings) as { quarantined: boolean; silentEdit: boolean };
    expect(q.quarantined).toBe(true); expect(q.silentEdit).toBe(false);
  });
  it('ask-mobile warns when no citation is attached', async () => {
    const a = await runMobile(store, ctx, 'ask-mobile', { question: 'how many sites are late this month', context: 'project PMIS', citations: '' }, settings) as { qcWarnings: string[] };
    expect(a.qcWarnings.length).toBeGreaterThan(0);
  });
});
