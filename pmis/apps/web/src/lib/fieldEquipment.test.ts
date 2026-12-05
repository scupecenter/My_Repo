import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { custodyAction, custodyData, custodyPayload, EQUIP_KIND, type CustodyPayload } from './fieldEquipment';
import { enqueue, memoryStore, type FieldAction } from './fieldOutbox';
import { apiSender, syncOutbox } from './fieldSync';

// WH-5: the equipment outbox. A check-out or check-in follows the register rules: edit only in entry, a new version of an approved record, then submit.
const LIM = { max_queue: 5, max_photo_mb: 1 };
let n = 0;
const tick = () => new Date(Date.UTC(2026, 11, 1, 12, 0, n++));
const OUT: CustodyPayload = { recordId: 'r1', equipmentNo: 'EQ-1', mode: 'out', userId: 'u1', date: '2026-12-01' };
const IN: CustodyPayload = { ...OUT, mode: 'in' };
const REG = '*/registers/tools_equipment/records';

function calls() {
  const log: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  return { log, bodies };
}

describe('field equipment outbox', () => {
  it('builds one group per item and the data a check-out or check-in must write', () => {
    const a = custodyAction(OUT, 'Total station');
    expect(a).toMatchObject({ kind: EQUIP_KIND, groupId: 'eq-r1', label: 'EQ-1 Total station' });
    expect(custodyPayload({ ...a, id: 'x', createdAt: '', state: 'waiting', tries: 0 } as FieldAction)).toEqual(OUT);
    expect(custodyPayload({ ...a, payload: { recordId: 'r1', mode: 'sideways' }, id: 'x', createdAt: '', state: 'waiting', tries: 0 } as FieldAction)).toBeNull();
    expect(custodyData(OUT)).toEqual({ equipment_status: 'InUse', custodian: 'u1', custody_date: '2026-12-01' });
    expect(custodyData(IN)).toEqual({ equipment_status: 'InStore', custodian: null });
  });

  it('an approved item gets a new version, the edit and the submit, in that order', async () => {
    const { log, bodies } = calls();
    server.use(
      http.get(`${REG}/r1/versions`, () => HttpResponse.json({ items: [{ id: 'r1', version: 3, state: 'approved', data: { equipment_status: 'InStore' } }] })),
      http.post(`${REG}/r1/versions`, ({ request }) => { log.push(`versions If-Match ${request.headers.get('If-Match')}`); return HttpResponse.json({ id: 'r2', version: 1, state: 'entry', data: { equipment_status: 'InStore' } }, { status: 201 }); }),
      http.patch(`${REG}/r2`, async ({ request }) => { log.push(`patch If-Match ${request.headers.get('If-Match')}`); bodies.push((await request.json()) as Record<string, unknown>); return HttpResponse.json({ id: 'r2', version: 2, state: 'entry', data: {} }); }),
      http.post(`${REG}/r2/submit`, ({ request }) => { log.push(`submit If-Match ${request.headers.get('If-Match')}`); return HttpResponse.json({ id: 'r2', version: 3, state: 'in_review' }); }),
    );
    const s = memoryStore();
    await enqueue(s, custodyAction(OUT, 'TS'), LIM, tick);
    expect(await syncOutbox(s, apiSender)).toEqual({ sent: 1, attention: 0, stopped: null });
    expect(log).toEqual(['versions If-Match "3"', 'patch If-Match "1"', 'submit If-Match "2"']);
    expect(bodies[0]).toEqual({ data: { equipment_status: 'InUse', custodian: 'u1', custody_date: '2026-12-01' } });
  });

  it('a replay after a lost answer writes nothing twice: an item already in the wanted state and submitted is done', async () => {
    const { log } = calls();
    server.use(
      http.get(`${REG}/r1/versions`, () => HttpResponse.json({ items: [{ id: 'r2', version: 3, state: 'in_review', data: { equipment_status: 'InUse', custodian: 'u1' } }, { id: 'r1', version: 3, state: 'approved', data: {} }] })),
      http.patch(`${REG}/*`, () => { log.push('patch'); return HttpResponse.json({}); }),
      http.post(`${REG}/*`, () => { log.push('post'); return HttpResponse.json({}); }),
    );
    const s = memoryStore();
    await enqueue(s, custodyAction(OUT, 'TS'), LIM, tick);
    expect(await syncOutbox(s, apiSender)).toEqual({ sent: 1, attention: 0, stopped: null });
    expect(log).toEqual([]);
    expect((await s.list())[0]!.message).toBe('already_set');
  });

  it('an item left in entry after the edit (the submit was lost) is only submitted', async () => {
    const { log } = calls();
    server.use(
      http.get(`${REG}/r1/versions`, () => HttpResponse.json({ items: [{ id: 'r2', version: 2, state: 'entry', data: { equipment_status: 'InStore' } }] })),
      http.patch(`${REG}/*`, () => { log.push('patch'); return HttpResponse.json({}); }),
      http.post(`${REG}/r2/submit`, () => { log.push('submit'); return HttpResponse.json({ id: 'r2', version: 3, state: 'in_review' }); }),
    );
    const s = memoryStore();
    await enqueue(s, custodyAction(IN, 'TS'), LIM, tick);
    await syncOutbox(s, apiSender);
    expect(log).toEqual(['submit']);
  });

  it('a change already waiting for approval needs attention; a refusal holds the later changes of that item only', async () => {
    server.use(
      http.get(`${REG}/r1/versions`, () => HttpResponse.json({ items: [{ id: 'r1', version: 5, state: 'in_approval', data: {} }] })),
      http.get(`${REG}/r9/versions`, () => HttpResponse.json({ items: [{ id: 'r9', version: 1, state: 'entry', data: { equipment_status: 'InUse', custodian: 'u1' } }] })),
      http.post(`${REG}/r9/submit`, () => HttpResponse.json({ id: 'r9', version: 2, state: 'in_review' })),
    );
    const s = memoryStore();
    await enqueue(s, custodyAction(OUT, 'A'), LIM, tick);
    await enqueue(s, custodyAction(IN, 'A'), LIM, tick);
    await enqueue(s, custodyAction({ ...OUT, recordId: 'r9' }, 'B'), LIM, tick);
    expect(await syncOutbox(s, apiSender)).toEqual({ sent: 1, attention: 2, stopped: null });
    const l = await s.list();
    expect(l.map((x) => x.state)).toEqual(['attention', 'attention', 'done']);
    expect(l[0]!.reason).toBe('already_changed');
    expect(l[1]!.reason).toBe('earlier_failed');
  });

  it('keeps the action waiting when the network fails', async () => {
    server.use(http.get(`${REG}/r1/versions`, () => HttpResponse.error()));
    const s = memoryStore();
    await enqueue(s, custodyAction(OUT, 'A'), LIM, tick);
    expect((await syncOutbox(s, apiSender)).stopped).toBe('offline');
  });
});
