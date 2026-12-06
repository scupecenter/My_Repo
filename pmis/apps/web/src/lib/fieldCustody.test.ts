import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { enqueue, memoryStore, type FieldAction } from './fieldOutbox';
import { apiSender, clearFieldSenders, syncOutbox } from './fieldSync';
import { CUSTODY_KIND, registerCustody } from './fieldCustody';

const me = { id: 'u1', display_name: 'Mona' };
const other = { id: 'u2', display_name: 'Omar' };
const LIM = { max_queue: 10, max_photo_mb: 5 };
const action = (op: 'check_out' | 'check_in'): Omit<FieldAction, 'id' | 'createdAt' | 'state' | 'tries'> => ({ kind: CUSTODY_KIND, groupId: 'r1', label: 'EQ-1', payload: { op, person: me, code: 'EQ-1' } });
const url = `${API_BASE}/registers/tools_equipment/records/r1`;

async function run(op: 'check_out' | 'check_in', rec: object) {
  const patches: { body: unknown; version: string | null; key: string | null }[] = [];
  server.use(
    http.get(url, () => HttpResponse.json({ id: 'r1', version: 4, ...rec })),
    http.patch(url, async ({ request }) => { patches.push({ body: await request.json(), version: request.headers.get('If-Match'), key: request.headers.get('Idempotency-Key') }); return HttpResponse.json({ id: 'r1' }); }),
  );
  const store = memoryStore();
  await enqueue(store, action(op), LIM, () => new Date(2026, 11, 1, 9, 0, 0));
  const r = await syncOutbox(store, apiSender);
  return { r, patches, a: (await store.list())[0]! };
}

describe('equipment custody in the Field queue', () => {
  beforeEach(() => { clearFieldSenders(); registerCustody(); });
  it('check-out of a free item patches custodian, date (the day it was pressed) and status, with the record version and the action id', async () => {
    const { r, patches, a } = await run('check_out', { data: { equipment_status: 'InStore', custodian: null } });
    expect(r.sent).toBe(1);
    expect(patches).toHaveLength(1);
    expect(patches[0]!.body).toEqual({ data: { custodian: me, custody_date: '2026-12-01', equipment_status: 'InUse' } });
    expect(patches[0]!.version).toContain('4');
    expect(patches[0]!.key).toBe(a.id);
  });
  it('check-out of an item someone else now holds changes nothing and needs attention', async () => {
    const { r, patches, a } = await run('check_out', { data: { equipment_status: 'InUse', custodian: other } });
    expect(patches).toHaveLength(0);
    expect(r.attention).toBe(1);
    expect(a).toMatchObject({ state: 'attention', reason: 'held_by_other', message: 'Omar' });
  });
  it('already in the wanted state is done without a write', async () => {
    expect((await run('check_out', { data: { equipment_status: 'InUse', custodian: me } })).patches).toHaveLength(0);
    const back = await run('check_in', { data: { equipment_status: 'InStore', custodian: null } });
    expect(back.patches).toHaveLength(0);
    expect(back.a.state).toBe('done');
  });
  it('check-in clears the custody and sets the status back to in store; a refused write (412) needs attention', async () => {
    const ok = await run('check_in', { data: { equipment_status: 'InUse', custodian: me } });
    expect(ok.patches[0]!.body).toEqual({ data: { custodian: null, custody_date: null, equipment_status: 'InStore' } });
    server.use(
      http.get(url, () => HttpResponse.json({ id: 'r1', version: 4, data: { equipment_status: 'InUse', custodian: me } })),
      http.patch(url, () => HttpResponse.json({ type: 'x', title: 'changed', status: 412, code: 'precondition_failed' }, { status: 412, headers: { 'Content-Type': 'application/problem+json' } })),
    );
    const store = memoryStore();
    await enqueue(store, action('check_in'), LIM);
    expect((await syncOutbox(store, apiSender)).attention).toBe(1);
    expect((await store.list())[0]).toMatchObject({ state: 'attention', reason: 'precondition_failed' });
  });
});
