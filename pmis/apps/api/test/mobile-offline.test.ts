import { describe, expect, it } from 'vitest';
import {
  decideConflict,
  resolveOfflineSyncSettings,
  OFFLINE_SYNC_DEFAULTS,
} from '../src/mobile-offline/mobile-offline.rules';
import { MobileOfflineService } from '../src/mobile-offline/mobile-offline.service';

/**
 * Item 85 (migration 999655): offline-first replay rules and service, light
 * fakes only (no database). The ledger fake mirrors the SQL claim/finalize
 * contract: client_op_id dedupe, conflict finalize opens the review task.
 */
describe('mobile offline rules (999655)', () => {
  it('flag is OFF by default and malformed settings never turn it on', () => {
    expect(OFFLINE_SYNC_DEFAULTS.enabled).toBe(false);
    expect(resolveOfflineSyncSettings(null).enabled).toBe(false);
    expect(resolveOfflineSyncSettings({ enabled: 'yes' }).enabled).toBe(false);
    expect(resolveOfflineSyncSettings({ conflict_policy: 'client_wins' }).conflict_policy)
      .toBe('manual_review');
  });

  it('conflict policy: manual by default, server/last-write only with auto-resolve', () => {
    const op = { base_version: 2, client_updated_at: '2026-12-24T12:00:00Z' };
    const server = { version: 3, updated_at: '2026-12-24T11:00:00Z' };
    expect(decideConflict(OFFLINE_SYNC_DEFAULTS, op, server).outcome).toBe('manual_review');
    expect(decideConflict(
      { ...OFFLINE_SYNC_DEFAULTS, conflict_policy: 'server_wins' }, op, server).outcome,
    ).toBe('manual_review'); // auto_resolve still off
    expect(decideConflict(
      { ...OFFLINE_SYNC_DEFAULTS, conflict_policy: 'server_wins', auto_resolve: true }, op, server).outcome,
    ).toBe('server_wins');
    expect(decideConflict(
      { ...OFFLINE_SYNC_DEFAULTS, conflict_policy: 'last_write_wins', auto_resolve: true }, op, server).outcome,
    ).toBe('apply'); // client write is newer
    expect(decideConflict(
      { ...OFFLINE_SYNC_DEFAULTS, conflict_policy: 'last_write_wins', auto_resolve: true },
      { ...op, client_updated_at: server.updated_at }, server).outcome,
    ).toBe('manual_review'); // tie never guesses
    expect(decideConflict(OFFLINE_SYNC_DEFAULTS, { base_version: 3 }, server).outcome).toBe('apply');
  });
});

function fakeService(enabled: boolean) {
  const ledger = new Map<string, Record<string, unknown>>();
  const finalized: Record<string, unknown>[] = [];
  const creates: unknown[] = [];
  const db = {
    async rows(sql: { strings: string[]; values: unknown[] }) {
      const text = sql.strings.join('?');
      const v = sql.values;
      if (text.includes('mobile_offline_sync_settings')) {
        return [{ r: { ...OFFLINE_SYNC_DEFAULTS, enabled } }];
      }
      if (text.includes('mobile_offline_op_claim')) {
        const clientOpId = String(v[1]);
        const seen = ledger.get(clientOpId);
        if (seen) return [{ r: { ...seen, replayed: true } }];
        const claim = { op_id: `op-${clientOpId}`, client_op_id: clientOpId, state: 'applying', replayed: false };
        ledger.set(clientOpId, claim);
        return [{ r: claim }];
      }
      if (text.includes('mobile_offline_op_finalize')) {
        const done = {
          op_id: String(v[0]), state: String(v[1]), reason: v[2] ?? undefined,
          target_kind: v[4], target_id: v[5], replayed: false,
        };
        finalized.push(done);
        ledger.set(String(v[0]).replace('op-', ''), done);
        return [{ r: done }];
      }
      if (text.includes('mobile_offline_batch_completed')) return [{ r: { status: 'queued' } }];
      throw new Error(`unexpected sql: ${text}`);
    },
    async guarded<T>(fn: () => Promise<T>): Promise<T> { return fn(); },
  };
  const registers = {
    async create(_auth: unknown, key: string, input: unknown) {
      creates.push({ key, input });
      return { id: 'rec-new', version: 1 };
    },
    async get() { return { id: 'rec-1', version: 3, state: 'entry', data: { result: 'pass' }, updated_at: '2026-12-24T11:00:00Z' }; },
    async update() { throw new Error('must not write on conflict'); },
  };
  const dailyPlan = {
    async addSite() { return { id: 'plan-1' }; },
    async saveRow() { return { ok: true }; },
  };
  const svc = new MobileOfflineService(
    db as never, registers as never, dailyPlan as never);
  return { svc, creates, finalized };
}

const auth = { user: { id: 'u1' } } as never;

describe('mobile offline replay service (999655)', () => {
  it('refuses while the flag is OFF', async () => {
    const { svc } = fakeService(false);
    await expect(svc.replay(auth, {
      batch_id: 'b1',
      ops: [{ client_op_id: 'op-1', kind: 'register_create', register_key: 'quality', payload: {} }],
    })).rejects.toMatchObject({ code: 'action_forbidden' });
  });

  it('airplane batch syncs once; a replay of the same client_op_id duplicates nothing', async () => {
    const { svc, creates } = fakeService(true);
    const body = {
      device_id: 'dev-1', batch_id: 'b1',
      ops: [
        { client_op_id: 'op-plan', kind: 'daily_plan_add_site', base_version: 2,
          payload: { region_id: 7, date: '2026-12-25', site_code: 'S1' } },
        { client_op_id: 'op-insp', kind: 'register_create', register_key: 'quality',
          payload: { input: { record_type: 'inspection', data: { result: 'pass' } } } },
      ],
    };
    const first = await svc.replay(auth, body) as { counts: Record<string, number> };
    expect(first.counts.done).toBe(2);
    expect(creates).toHaveLength(1);
    const second = await svc.replay(auth, { ...body, batch_id: 'b2' }) as { counts: Record<string, number> };
    expect(second.counts.replayed).toBe(2);
    expect(creates).toHaveLength(1); // still one inspection record
  });

  it('a version conflict finalizes as conflict for review, with no target write', async () => {
    const { svc, finalized } = fakeService(true);
    const r = await svc.replay(auth, {
      batch_id: 'b3',
      ops: [{ client_op_id: 'op-edit', kind: 'register_edit', register_key: 'quality',
        target_record_id: 'rec-1', base_version: 2, payload: { patch: { data: { result: 'fail' } } } }],
    }) as { counts: Record<string, number> };
    expect(r.counts.conflict).toBe(1);
    expect(finalized[0]).toMatchObject({
      state: 'conflict', reason: 'conflict_manual_review',
      target_kind: 'register_record', target_id: 'rec-1',
    });
  });
});
