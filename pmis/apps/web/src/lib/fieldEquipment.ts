import { api } from '@/api/client';
import type { FieldAction, FieldActionKind } from './fieldOutbox';
import { registerFieldSender } from './fieldSync';

/**
 * Field mode equipment outbox (WH-5, contract 0.15.1597). A check-out or check-in of a Tools & Equipment item is a queued action of kind "equip_custody". It changes
 * the custodian and the status of the item through the record endpoints of the register, so the register rules hold as online: a record is edited only in entry, an
 * approved one first gets a new version, and the change is submitted for the two approval levels. The sender looks at the item again each time it runs (the newest
 * version), so a replay after a lost answer never writes a second change. The server checks the rights again; nothing here is a permission.
 */
export const EQUIP_KIND: FieldActionKind = 'equip_custody';
const REG = '/registers/tools_equipment/records';

export type CustodyMode = 'out' | 'in';
export interface CustodyPayload { recordId: string; equipmentNo: string; mode: CustodyMode; userId: string; date: string }

export function custodyAction(p: CustodyPayload, name: string): Omit<FieldAction, 'id' | 'createdAt' | 'state' | 'tries'> {
  // one group per item: its changes go in the order made and stop together when one needs attention
  return { kind: EQUIP_KIND, groupId: `eq-${p.recordId}`, label: `${p.equipmentNo} ${name}`.trim(), payload: { ...p } };
}

export function custodyPayload(a: FieldAction): CustodyPayload | null {
  const p = a.payload as Partial<CustodyPayload> | undefined;
  return p && typeof p.recordId === 'string' && (p.mode === 'out' || p.mode === 'in') && typeof p.userId === 'string' && typeof p.date === 'string'
    ? { recordId: p.recordId, equipmentNo: String(p.equipmentNo ?? ''), mode: p.mode, userId: p.userId, date: p.date } : null;
}

/** What the record data must say after the change. A check-in clears the custodian (an empty value removes the key on the server). */
export function custodyData(p: CustodyPayload): Record<string, unknown> {
  return p.mode === 'out' ? { equipment_status: 'InUse', custodian: p.userId, custody_date: p.date } : { equipment_status: 'InStore', custodian: null };
}
const isSet = (data: Record<string, unknown> | undefined, p: CustodyPayload): boolean =>
  p.mode === 'out' ? data?.equipment_status === 'InUse' && data?.custodian === p.userId : data?.equipment_status === 'InStore' && !data?.custodian;

interface Rec { id: string; version: number; state: string; data?: Record<string, unknown> }

registerFieldSender(EQUIP_KIND, async (a) => {
  const p = custodyPayload(a);
  if (!p) return { kind: 'skip', note: 'no item' };
  const versions = (await api.get<{ items: Rec[] }>(`${REG}/${p.recordId}/versions`)).items;
  const latest = versions[0];
  if (!latest || latest.state === 'voided') return { kind: 'refused', reason: 'already_changed', message: latest?.state ?? 'gone' };
  const done = isSet(latest.data, p);
  if (done && latest.state !== 'entry') return { kind: 'skip', note: 'already_set' };
  // someone else's change is waiting for approval: the person decides
  if (latest.state === 'in_review' || latest.state === 'in_approval') return { kind: 'refused', reason: 'already_changed', message: latest.state };
  let cur: Rec = latest;
  if (cur.state === 'approved') cur = await api.post<Rec>(`${REG}/${cur.id}/versions`, { version: cur.version });
  if (!isSet(cur.data, p)) cur = await api.patch<Rec>(`${REG}/${cur.id}`, { version: cur.version, body: { data: custodyData(p) } });
  await api.post(`${REG}/${cur.id}/submit`, { version: cur.version, body: {} });
  return { kind: 'ok' };
});
