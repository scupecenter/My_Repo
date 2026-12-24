import { describe, expect, it } from 'vitest';
import { memoryStore } from './fieldOutbox';
import { syncOutbox } from './fieldSync';
import {
  createOfflineFirstSender,
  offlineSyncCounts,
  queueDailyPlanSite,
  queueRegisterCreate,
  queueRegisterEdit,
  type OfflineFirstClient,
  type OfflineOpPayload,
} from './offlineFirst';

/**
 * Item 85: the web offline-first queue (daily_plan + quality inspection in
 * airplane mode, one sync, no duplicate, conflict to review) over the existing
 * encrypted outbox store and sync rules, with a fake replay door that dedupes
 * on client_op_id exactly like the 999655 ledger.
 */
const LIM = { max_queue: 50, max_photo_mb: 8 };

function fakeReplayDoor() {
  const ledger = new Map<string, { client_op_id: string; state: string; reason?: string }>();
  const applied: OfflineOpPayload[] = [];
  let online = true;
  const client: OfflineFirstClient = {
    post: async <T,>(_path: string, opts?: { body?: unknown }): Promise<T> => {
      if (!online) throw new Error('offline');
      const { ops } = opts?.body as { ops: OfflineOpPayload[] };
      const items = ops.map((op) => {
        const seen = ledger.get(op.client_op_id);
        if (seen) return { ...seen, replayed: true };
        const item = op.kind === 'register_edit' && op.base_version !== 3
          ? { client_op_id: op.client_op_id, state: 'conflict', reason: 'conflict_manual_review' }
          : { client_op_id: op.client_op_id, state: 'done' };
        if (item.state === 'done') applied.push(op);
        ledger.set(op.client_op_id, item);
        return { ...item, replayed: false };
      });
      return { items } as T;
    },
  };
  return { client, applied, setOnline: (v: boolean) => { online = v; } };
}

describe('offline-first web queue (item 85)', () => {
  it('airplane mode queues daily plan + inspection, syncs once without duplicates', async () => {
    const store = memoryStore();
    const door = fakeReplayDoor();
    door.setOnline(false);
    expect(await queueDailyPlanSite(store, LIM, 'plan',
      { region_id: 7, date: '2026-12-25', site_code: 'S1', plan_version: 2 })).toBe(true);
    expect(await queueRegisterCreate(store, LIM, 'inspection', 'quality',
      { record_type: 'inspection', data: { result: 'pass' } })).toBe(true);
    const queued = await store.list();
    expect(queued).toHaveLength(2);
    for (const a of queued) {
      expect((a.payload as { op: OfflineOpPayload }).op.client_op_id).toBe(a.id);
    }
    const stopped = await syncOutbox(store, createOfflineFirstSender(door.client));
    expect(stopped.stopped).toBe('offline');
    expect(offlineSyncCounts(await store.list()).waiting).toBe(2);

    door.setOnline(true);
    const first = await syncOutbox(store, createOfflineFirstSender(door.client));
    expect(first.sent).toBe(2);
    expect(door.applied).toHaveLength(2);
    const second = await syncOutbox(store, createOfflineFirstSender(door.client));
    expect(second.sent).toBe(0);
    expect(door.applied).toHaveLength(2);
  });

  it('a conflict needs attention for review and applies nothing', async () => {
    const store = memoryStore();
    const door = fakeReplayDoor();
    await queueRegisterEdit(store, LIM, 'edit', 'quality', 'rec-1', 2, { data: { result: 'fail' } });
    const r = await syncOutbox(store, createOfflineFirstSender(door.client));
    expect(r.attention).toBe(1);
    expect(door.applied).toHaveLength(0);
    expect(offlineSyncCounts(await store.list()).conflicts).toBe(1);
  });
});
