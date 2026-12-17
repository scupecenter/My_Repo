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

/**
 * Envelope lifecycle vocabulary (migration 12310, items 8/10/5): routing, signer states and
 * quorum are decided here once and enforced again in the database doors, so the API, the
 * provider callback and any future screen read the same rules. Approval levels flow
 * continuously (PRINCE2/PMBOK): raise -> appears to the active signer level -> action ->
 * return to the raising level with a reason -> state and approving entity visible below ->
 * automatic effect (signed version lands in the slot) -> notification with a link.
 */
export const ESIGN_ROUTING_MODES = ['sequential', 'parallel'] as const;
export type EsignRoutingMode = (typeof ESIGN_ROUTING_MODES)[number];

export const ESIGN_SIGNER_STATES = [
  'pending', 'active', 'signed', 'declined', 'expired', 'voided', 'not_required',
] as const;
export type EsignSignerState = (typeof ESIGN_SIGNER_STATES)[number];

export const ESIGN_REQUIREMENTS = ['mandatory', 'optional', 'conditional'] as const;
export type EsignRequirement = (typeof ESIGN_REQUIREMENTS)[number];

/** Assurance: 0 uploader attestation, 1 internal seal + re-authentication, 2 provider esign, 3 PAdES + timestamp. */
export const ESIGN_ASSURANCE_LEVELS = [0, 1, 2, 3] as const;
export type EsignAssuranceLevel = (typeof ESIGN_ASSURANCE_LEVELS)[number];

export const ESIGN_SCOPE_KINDS = ['global', 'party', 'project', 'document_type', 'role'] as const;
export type EsignScopeKind = (typeof ESIGN_SCOPE_KINDS)[number];

export interface EsignSignerProgress {
  seq: number;
  status: EsignSignerState;
}

export function esignQuorumReached(signers: readonly EsignSignerProgress[], quorum: number): boolean {
  return signers.filter((s) => s.status === 'signed').length >= quorum;
}

/** Who may act now: everyone active in parallel; only the lowest pending sequence in sequential. */
export function esignActiveSignerSeqs(
  signers: readonly EsignSignerProgress[],
  routing: EsignRoutingMode,
): number[] {
  if (routing === 'parallel') return signers.filter((s) => s.status === 'active').map((s) => s.seq);
  const active = signers.filter((s) => s.status === 'active').map((s) => s.seq);
  if (active.length > 0) return [Math.min(...active)];
  const pending = signers.filter((s) => s.status === 'pending').map((s) => s.seq);
  return pending.length > 0 ? [Math.min(...pending)] : [];
}

/** A decline closes the envelope only when quorum is unreachable or the chain is sequential. */
export function esignDeclineCloses(
  signers: readonly EsignSignerProgress[],
  quorum: number,
  routing: EsignRoutingMode,
): boolean {
  if (routing === 'sequential') return true;
  const signed = signers.filter((s) => s.status === 'signed').length;
  const open = signers.filter((s) => s.status === 'pending' || s.status === 'active').length;
  return signed + open < quorum;
}

export type EsignJourneyStage =
  | 'raised' | 'with_signers' | 'returned' | 'completed' | 'landed';

/** Where the envelope sits in the approval-level journey, for the level below to read. */
export function esignJourneyStage(status: string, landingStatus: string): EsignJourneyStage {
  if (landingStatus === 'landed') return 'landed';
  if (status === 'completed') return 'completed';
  if (['declined', 'voided', 'expired', 'superseded'].includes(status)) return 'returned';
  if (status === 'draft') return 'raised';
  return 'with_signers';
}
