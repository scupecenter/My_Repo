import { describe, expect, it } from 'vitest';
import { REPORT22_OPS, runReport22 } from '../src/ai-design48/report22.dispatch';
import type { Ai48Ctx, Ai48Store } from '../src/ai-design48/persisted';

const ITEMS = ['AI-03.01', 'AI-03.02', 'AI-03.03', 'AI-03.04', 'AI-03.05', 'AI-03.06', 'AI-03.07', 'AI-03.08',
  'AI-03.09', 'AI-03.10', 'AI-03.11', 'AI-03.12', 'AI-03.13', 'AI-03.14', 'AI-03.15', 'AI-03.16',
  'PLATREV-20', 'PLATREV-21', 'PLATREV-23', 'PLATREV-24', 'PLATREV-25', 'PLATREV-30'];

/** Acceptance surface contract: every one of the 22 items has a typed
 * operation and no scope/permissions field is ever asked from the client. */
describe('ai48 report22 operations', () => {
  it('covers every item with typed fields and no forged-scope field', () => {
    const covered = new Set(REPORT22_OPS.map((o) => o.item));
    for (const item of ITEMS) expect(covered.has(item)).toBe(true);
    expect(REPORT22_OPS).toHaveLength(22);
    for (const op of REPORT22_OPS) {
      for (const field of op.fields) {
        expect(['scope', 'permissions', 'tenantId', 'userId', 'roles', 'regions']).not.toContain(field.name);
      }
    }
  });

  it('run diff, data-edit gate and six independent permissions behave', async () => {
    const saved: Array<Record<string, unknown>> = [];
    const store = {
      require: () => undefined,
      saveRecord: async (input: Record<string, unknown>) => { saved.push(input); return { id: 'r1', ...input }; },
    } as unknown as Ai48Store;
    const ctx = { auth: {}, scope: { user_id: 'u1', roles: [], regions: null, is_admin: false },
      grants: ['reports.view', 'reports.publish'] } as unknown as Ai48Ctx;

    const diff = await runReport22(store, ctx, 'run-diff',
      { runACsv: 'a:1,b:2,c:3', runBCsv: 'b:2,c:4,d:5' }, {}) as { added: string[]; removed: string[]; changed: unknown[] };
    expect(diff.added).toEqual(['d']);
    expect(diff.removed).toEqual(['a']);
    expect(diff.changed).toHaveLength(1);

    const proposal = await runReport22(store, ctx, 'data-edit-proposal',
      { targetRef: 'site-1', beforeCsv: 'status=old', afterCsv: 'status=new', reason: 'field update' }, {},
    ) as { proposal: { appliedDirectly: boolean; diff: unknown[] } };
    expect(proposal.proposal.appliedDirectly).toBe(false);
    expect(proposal.proposal.diff).toHaveLength(1);
    expect(saved.at(-1)?.status).toBe('awaiting-approval');

    const six = await runReport22(store, ctx, 'six-permissions', {}, {},
    ) as { permissions: Array<{ permission: string; granted: boolean }>; publishIsNotApproveData: boolean };
    expect(six.permissions).toHaveLength(6);
    expect(six.permissions.find((p) => p.permission === 'publish')?.granted).toBe(true);
    expect(six.permissions.find((p) => p.permission === 'approve_data')?.granted).toBe(false);
    expect(six.publishIsNotApproveData).toBe(true);
  });
});
