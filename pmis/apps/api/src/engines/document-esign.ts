/**
 * Package I — one documents / e-sign vocabulary.
 *
 * Documents live in document_slots (one slot, one owner, one current file
 * group; #2082 adds the party owner, #3366 binds slots to a workflow
 * level/point). E-sign envelopes (#3901 provider auth on the FT-39 engine)
 * must name WHAT is being signed by reference to that same world, not by
 * free text: `slot:<uuid>` (a document slot — the signed file lands as a
 * new version of the slot's file group) or `record:<register>:<uuid>` (a
 * register record). Legacy free-text refs stay readable and are classified
 * `legacy`, never silently treated as a slot. Envelope states move forward
 * only; a provider callback can never move a signed envelope back.
 */
export const SLOT_OWNER_KINDS = ['task', 'register_record', 'daily_plan_row', 'status_update', 'party'] as const;
export type SlotOwnerKind = (typeof SLOT_OWNER_KINDS)[number];

export const ESIGN_STATES = ['draft', 'sent', 'signed', 'declined', 'expired', 'voided', 'failed'] as const;
export type EsignState = (typeof ESIGN_STATES)[number];

/** Forward-only transitions. Terminal: signed, declined, expired, voided. */
export const ESIGN_TRANSITIONS: Record<EsignState, readonly EsignState[]> = {
  draft: ['sent', 'voided', 'failed'],
  sent: ['signed', 'declined', 'expired', 'voided', 'failed'],
  failed: ['draft', 'voided'],
  signed: [],
  declined: [],
  expired: [],
  voided: [],
};

export function canTransitionEsign(from: EsignState, to: EsignState): boolean {
  return ESIGN_TRANSITIONS[from].includes(to);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type DocumentRef =
  | { kind: 'slot'; slotId: string }
  | { kind: 'record'; register: string; recordId: string }
  | { kind: 'legacy'; ref: string };

export function parseDocumentRef(ref: string): DocumentRef {
  const slot = /^slot:(.+)$/.exec(ref);
  if (slot && UUID.test(slot[1]!)) return { kind: 'slot', slotId: slot[1]!.toLowerCase() };
  const rec = /^record:([a-z][a-z0-9_]{0,63}):(.+)$/.exec(ref);
  if (rec && UUID.test(rec[2]!)) return { kind: 'record', register: rec[1]!, recordId: rec[2]!.toLowerCase() };
  return { kind: 'legacy', ref };
}

export function formatDocumentRef(ref: DocumentRef): string {
  if (ref.kind === 'slot') return `slot:${ref.slotId}`;
  if (ref.kind === 'record') return `record:${ref.register}:${ref.recordId}`;
  return ref.ref;
}

/** A slot has exactly one owner; party slots are global, the rest are site-scoped (the #2082 rule). */
export function slotOwnerError(owners: Partial<Record<SlotOwnerKind, string | null | undefined>>): string | null {
  const set = SLOT_OWNER_KINDS.filter((k) => owners[k]);
  if (set.length !== 1) return `slot_owner_count:${set.length}`;
  return null;
}
export const slotIsGlobal = (kind: SlotOwnerKind): boolean => kind === 'party';
