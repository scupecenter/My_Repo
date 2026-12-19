import { createHash } from 'node:crypto';

/**
 * Trust core (migration 12312, items 1, 2, 3, 5, 9, 18, 23 and Steering 10).
 * One policy and one evidence register; key purposes stay separate and are
 * described by status only here -- no key material ever enters this module,
 * the policy table or the evidence log. The SQL doors in 12312 mirror these
 * pure rules so the database, not only the API, fails closed.
 */
export type Assurance = 0 | 1 | 2 | 3;
export type Requirement = 'mandatory' | 'optional' | 'conditional';
export type EvidenceState = 'active' | 'revoked' | 'void' | 'superseded' | 'expired' | 'tampered' | 'marked_only' | 'none';

export interface TrustScope {
  entity_key?: string | null;
  project_key?: string | null;
  doc_type_code?: string | null;
  role_code?: string | null;
  /** Every role code the actor holds; a role-scoped policy matches any of them. */
  role_codes?: string[];
}

export interface TrustPolicy extends TrustScope {
  id: string;
  enabled: boolean;
  requirement: Requirement;
  assurance: Assurance;
  allow_exception: boolean;
  allow_override: boolean;
  exception_max_days: number;
  second_approver_required: boolean;
  settings: Record<string, unknown>;
  seq: number;
}

export interface ResolvedPolicy {
  policy: TrustPolicy;
  /** Visible source of the value: which scope won, never a silent default. */
  source: 'entity' | 'project' | 'doc_type' | 'role' | 'global' | 'default';
  specificity: number;
}

export const DEFAULT_POLICY: TrustPolicy = {
  id: 'default', enabled: true, requirement: 'optional', assurance: 1,
  allow_exception: false, allow_override: false, exception_max_days: 30,
  second_approver_required: true, settings: {}, seq: 0,
  entity_key: null, project_key: null, doc_type_code: null, role_code: null,
};

const WEIGHTS: [keyof TrustScope, number][] = [
  ['entity_key', 8], ['project_key', 4], ['doc_type_code', 2], ['role_code', 1],
];

export function resolvePolicy(policies: TrustPolicy[], scope: TrustScope): ResolvedPolicy {
  let best: ResolvedPolicy | null = null;
  for (const p of policies) {
    if (!p.enabled) continue;
    let specificity = 0;
    let matches = true;
    for (const [key, weight] of WEIGHTS) {
      const want = p[key] ?? null;
      if (want === null) continue;
      const have = key === 'role_code' && scope.role_codes ? [scope.role_code ?? null, ...scope.role_codes] : [scope[key] ?? null];
      if (!have.includes(want)) { matches = false; break; }
      specificity += weight;
    }
    if (!matches) continue;
    if (!best || specificity > best.specificity || (specificity === best.specificity && p.seq > best.policy.seq)) {
      const source = p.entity_key ? 'entity' : p.project_key ? 'project' : p.doc_type_code ? 'doc_type' : p.role_code ? 'role' : 'global';
      best = { policy: p, source, specificity };
    }
  }
  return best ?? { policy: DEFAULT_POLICY, source: 'default', specificity: 0 };
}

export interface TrustEvidence {
  state: EvidenceState;
  assurance: Assurance;
  frozen_sha256: string | null;
  current_sha256: string | null;
  expires_at: string | null;
}

export interface TrustException {
  kind: 'exception' | 'override';
  reason: string;
  requested_by: string;
  second_approver_id: string | null;
  expires_at: string;
  /** Only an active exception counts: pending awaits the designated second
   * approver deciding in person; rejected/expired never pass. */
  status: 'pending' | 'active' | 'rejected';
  second_approved_at?: string | null;
}

export interface GateResult {
  satisfied: boolean;
  reason: string;
  via: 'evidence' | 'exception' | 'override' | 'not_required' | null;
  required_assurance: Assurance;
  achieved_assurance: Assurance;
  /** An exception/override that was used stays visible; it is never silent. */
  visible_exception: boolean;
}

const INVALID: EvidenceState[] = ['revoked', 'void', 'superseded', 'expired', 'tampered'];

export function evaluateGate(
  resolved: ResolvedPolicy,
  evidence: TrustEvidence,
  exception: TrustException | null,
  now: Date,
  conditionMet = true,
  trustEnabled = true,
): GateResult {
  const p = resolved.policy;
  const base = { required_assurance: p.assurance, achieved_assurance: evidence.assurance, visible_exception: false };
  if (!p.enabled) return { ...base, satisfied: true, reason: 'policy_disabled', via: 'not_required' };
  if (p.requirement === 'optional') return { ...base, satisfied: true, reason: 'optional', via: 'not_required' };
  if (p.requirement === 'conditional' && !conditionMet) return { ...base, satisfied: true, reason: 'condition_not_met', via: 'not_required' };
  // The activation switch is real: a mandatory policy with trust not activated
  // fails closed instead of silently passing or silently enforcing.
  if (!trustEnabled) return { ...base, satisfied: false, reason: 'trust_not_activated', via: null };
  // Mandatory from here: fail closed. Invalid evidence is never flipped valid
  // by an exception or an override, however senior the approver is.
  if (INVALID.includes(evidence.state)) return { ...base, satisfied: false, reason: `evidence_${evidence.state}`, via: null };
  if (evidence.expires_at && new Date(evidence.expires_at) <= now) return { ...base, satisfied: false, reason: 'evidence_expired', via: null };
  if (evidence.frozen_sha256 && evidence.current_sha256 && evidence.frozen_sha256 !== evidence.current_sha256) {
    return { ...base, satisfied: false, reason: 'evidence_tampered', via: null };
  }
  // Assurance 0 is the uploader's own declaration (0555). It is accepted only
  // where signing is optional; it never opens a mandatory gate and a replaced
  // file (a different frozen hash, checked above) inherits nothing.
  if (evidence.state === 'marked_only' || evidence.assurance === 0) {
    return { ...base, satisfied: false, reason: 'assurance_0_declaration_only', via: null };
  }
  if (evidence.state === 'active' && evidence.assurance >= p.assurance) {
    return { ...base, satisfied: true, reason: 'evidence_active', via: 'evidence' };
  }
  // Missing or insufficient assurance may be excepted/overridden, visibly,
  // for a bounded time, with a second approver when the policy requires one.
  if (exception) {
    const allowed = exception.kind === 'exception' ? p.allow_exception : p.allow_override;
    const unexpired = new Date(exception.expires_at) > now;
    const secondOk = !p.second_approver_required
      || (!!exception.second_approver_id && exception.second_approver_id !== exception.requested_by
        && !!exception.second_approved_at);
    if (exception.status !== 'active') {
      return { ...base, satisfied: false, reason: `${exception.kind}_${exception.status}`, via: null };
    }
    if (allowed && unexpired && secondOk && exception.reason.trim().length >= 3) {
      return { ...base, satisfied: true, reason: `${exception.kind}_visible`, via: exception.kind, visible_exception: true };
    }
    return { ...base, satisfied: false, reason: !unexpired ? `${exception.kind}_expired` : `${exception.kind}_not_allowed`, via: null };
  }
  return { ...base, satisfied: false, reason: evidence.state === 'none' ? 'evidence_missing' : 'assurance_insufficient', via: null };
}

/** Independent verification of a frozen copy: one changed byte fails. */
export function verifyFrozenCopy(bytes: Buffer, expectedSha256: string): { ok: boolean; sha256: string } {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  return { ok: sha256 === expectedSha256, sha256 };
}

export interface EvidenceEntry {
  seq: number;
  event_type: string;
  subject: string;
  actor_id: string | null;
  source_sha256: string | null;
  copy_sha256: string | null;
  payload: Record<string, unknown>;
  /** Canonical payload text as stored by SQL (12312); preferred when present. */
  payload_text?: string;
  prev_hash: string;
  entry_hash: string;
}

export const GENESIS_HASH = '0'.repeat(64);

export function canonicalEntry(e: Omit<EvidenceEntry, 'entry_hash'>): string {
  const payload = e.payload_text ?? JSON.stringify(e.payload, Object.keys(e.payload).sort());
  return [e.prev_hash, e.seq, e.event_type, e.subject, e.actor_id ?? '', e.source_sha256 ?? '', e.copy_sha256 ?? '', payload].join('|');
}

export function entryHash(e: Omit<EvidenceEntry, 'entry_hash'>): string {
  return createHash('sha256').update(canonicalEntry(e)).digest('hex');
}

/** Export verification: a broken link or a tampered row is detected, by seq. */
export function verifyChain(entries: EvidenceEntry[]): { ok: boolean; broken_seq: number | null } {
  let prev = GENESIS_HASH;
  for (const e of [...entries].sort((a, b) => a.seq - b.seq)) {
    if (e.prev_hash !== prev || entryHash(e) !== e.entry_hash) return { ok: false, broken_seq: e.seq };
    prev = e.entry_hash;
  }
  return { ok: true, broken_seq: null };
}

/** Item 1: purposes are separate; description and status only, no secrets.
 * One status vocabulary everywhere: this list, the SQL check in 12312, the API
 * body and the settings screen all use exactly these four states. */
export const KEY_PURPOSE_STATUSES = ['active', 'rotating', 'retired', 'compromised'] as const;
export type KeyPurposeStatus = (typeof KEY_PURPOSE_STATUSES)[number];
export interface KeyPurpose {
  purpose: string;
  owner_module: string;
  status: KeyPurposeStatus;
  description: string;
}

export const KEY_PURPOSES: KeyPurpose[] = [
  { purpose: 'document_signoff', owner_module: 'documents', status: 'active', description: 'Internal stamp and frozen-copy evidence; no signing key is stored.' },
  { purpose: 'esign_provider', owner_module: 'integrations', status: 'active', description: 'External e-sign provider credentials, held by the provider integration only.' },
  { purpose: 'report_seal', owner_module: 'report_center', status: 'active', description: 'Sealing issued reports; separate from document sign-off.' },
  { purpose: 'update_signing', owner_module: 'installer', status: 'active', description: 'Signed updates; the private key stays outside the system.' },
  { purpose: 'licence', owner_module: 'installer', status: 'active', description: 'Licence issuance; separate from update signing.' },
  { purpose: 'excel_hmac', owner_module: 'excel', status: 'active', description: 'Workbook integrity HMAC; not a document signature.' },
  { purpose: 'qr_verify', owner_module: 'documents', status: 'active', description: 'Signed verification QR payloads; separate from sign-off.' },
];

/** Rotating one purpose touches that purpose only (item 1 acceptance). */
export function rotatePurpose(purposes: KeyPurpose[], purpose: string): KeyPurpose[] {
  return purposes.map((p) => (p.purpose === purpose ? { ...p, status: 'rotating' as const } : p));
}

/** Item 23: one fixed trust-event catalogue over the central notifications. */
export interface TrustEventKind {
  event_type: string;
  notification_kind: string;
  /** Mandatory kinds cannot be muted by personal preferences. */
  mandatory: boolean;
}

export const TRUST_EVENTS: TrustEventKind[] = [
  { event_type: 'signed', notification_kind: 'trust_signed', mandatory: false },
  { event_type: 'revoked', notification_kind: 'trust_revoked', mandatory: true },
  { event_type: 'voided', notification_kind: 'trust_voided', mandatory: true },
  { event_type: 'superseded', notification_kind: 'trust_superseded', mandatory: true },
  { event_type: 'expired', notification_kind: 'trust_expired', mandatory: true },
  { event_type: 're_requested', notification_kind: 'trust_re_requested', mandatory: true },
  { event_type: 'exception_granted', notification_kind: 'trust_exception', mandatory: true },
  { event_type: 'override_used', notification_kind: 'trust_override', mandatory: true },
  { event_type: 'policy_changed', notification_kind: 'trust_policy_changed', mandatory: false },
  { event_type: 'verification_failed', notification_kind: 'trust_verification_failed', mandatory: true },
  { event_type: 'subject_suspended', notification_kind: 'trust_subject_suspended', mandatory: true },
  { event_type: 'chain_anchored', notification_kind: 'trust_chain_anchored', mandatory: false },
];
