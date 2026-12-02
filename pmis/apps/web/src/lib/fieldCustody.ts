import { api } from '@/api/client';
import type { FieldAction } from './fieldOutbox';
import { registerFieldSender, type SendOutcome } from './fieldSync';

/**
 * Field queue kind `equipment_custody`: check a Tools and Equipment item out to the person who pressed the button, or check it in to the store.
 * It is a PATCH of the register record through the normal route (the server checks the person's rights as for any edit); nothing here is a new door.
 * The action's group is the record id; its payload holds what the sender needs: { op, person, code }.
 */
export const CUSTODY_KIND = 'equipment_custody';
type Person = { id: string; display_name: string; employee_id?: string | null };
type EquipmentRecord = { id: string; version: number; data: { custodian?: Person | null; equipment_status?: string | null } };
export interface CustodyPayload extends Record<string, unknown> { op: 'check_out' | 'check_in'; person?: Person; code?: string }

const dayOf = (iso: string): string => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export async function sendCustody(a: FieldAction): Promise<SendOutcome> {
  const p = (a.payload ?? {}) as Partial<CustodyPayload>;
  const id = a.groupId ?? '';
  if (!id || (p.op !== 'check_out' && p.op !== 'check_in')) return { kind: 'refused', reason: 'unknown_kind', message: a.kind };
  const path = `/registers/tools_equipment/records/${id}`;
  const rec = await api.get<EquipmentRecord>(path);
  const holder = rec.data.custodian ?? null;
  if (p.op === 'check_out') {
    if (!p.person) return { kind: 'skip', note: 'no person' };
    if (holder?.id === p.person.id && rec.data.equipment_status === 'InUse') return { kind: 'skip', note: 'already_yours' };
    if (holder && holder.id !== p.person.id) return { kind: 'refused', reason: 'held_by_other', message: holder.display_name };
    await api.patch(path, { version: rec.version, idempotencyKey: a.id, body: { data: { custodian: p.person, custody_date: dayOf(a.createdAt), equipment_status: 'InUse' } } });
    return { kind: 'ok' };
  }
  if (!holder && rec.data.equipment_status === 'InStore') return { kind: 'skip', note: 'already_in_store' };
  await api.patch(path, { version: rec.version, idempotencyKey: a.id, body: { data: { custodian: null, custody_date: null, equipment_status: 'InStore' } } });
  return { kind: 'ok' };
}

/** Registers the sender. Called by the Field screen; apiSender maps a thrown ApiError to the shared outcome. */
export const registerCustody = (): void => registerFieldSender(CUSTODY_KIND, sendCustody);
