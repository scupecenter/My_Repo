/**
 * E-signature provider contract (packages 24 + 48): the pure, testable half of
 * the one e-sign connector. DocuSign, Dropbox Sign and generic providers keep
 * the envelope push in ExternalIntegrationsService; Adobe Acrobat Sign
 * (package 48) is native here: REST v6 agreement payloads, participant sets,
 * form fields, cursor pagination, webhook/status normalisation, the field
 * mapping (standard + custom fields), the conflict policy, the configuration
 * fingerprint behind the fresh-test gate, and the retry/backoff/dead-letter
 * decision every provider operation shares. No secret ever enters these
 * helpers except as an opaque string that is hashed, never returned.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const ESIGN_PROVIDERS = ['docusign', 'dropbox_sign', 'adobe_sign', 'generic'] as const;
export type EsignProvider = (typeof ESIGN_PROVIDERS)[number];

export const ADOBE_SIGN_DEFAULT_BASE = 'https://api.na1.adobesign.com/api/rest/v6';
export const ADOBE_SIGN_EVENTS = [
  'AGREEMENT_CREATED', 'AGREEMENT_ACTION_REQUESTED', 'AGREEMENT_ACTION_COMPLETED',
  'AGREEMENT_WORKFLOW_COMPLETED', 'AGREEMENT_REJECTED', 'AGREEMENT_RECALLED',
  'AGREEMENT_EXPIRED', 'AGREEMENT_EMAIL_VIEWED', 'AGREEMENT_DOCUMENTS_VIEWED',
  'AGREEMENT_ACTION_DELEGATED', 'AGREEMENT_ACTION_REPLACED_SIGNER', 'AGREEMENT_EMAIL_BOUNCED',
] as const;

/** Adobe agreement status -> the one local envelope status vocabulary. */
export const ADOBE_STATUS_MAP: Record<string, string> = {
  AUTHORING: 'draft', DRAFT: 'draft', OUT_FOR_SIGNATURE: 'sent',
  OUT_FOR_DELIVERY: 'delivered', WAITING_FOR_AUTHORING: 'draft',
  SIGNED: 'completed', APPROVED: 'completed', DELIVERED: 'delivered',
  CANCELLED: 'voided', EXPIRED: 'expired', ARCHIVED: 'completed',
  REJECTED: 'declined', FORM_FILLED: 'partially_signed',
  WIDGET_WAITING_FOR_VERIFICATION: 'sent', WAITING_FOR_NOTARIZATION: 'sent',
  WAITING_FOR_PAYMENT: 'sent', WAITING_FOR_VERIFICATION: 'sent',
};

/** Adobe webhook event -> local callback status (esign_callback vocabulary). */
export const ADOBE_EVENT_MAP: Record<string, string> = {
  AGREEMENT_CREATED: 'sent',
  AGREEMENT_ACTION_REQUESTED: 'delivered',
  AGREEMENT_ACTION_COMPLETED: 'signer_signed',
  AGREEMENT_WORKFLOW_COMPLETED: 'completed',
  AGREEMENT_REJECTED: 'signer_declined',
  AGREEMENT_RECALLED: 'voided',
  AGREEMENT_EXPIRED: 'expired',
  AGREEMENT_EMAIL_VIEWED: 'delivered',
  AGREEMENT_DOCUMENTS_VIEWED: 'delivered',
  AGREEMENT_ACTION_DELEGATED: 'delivered',
  AGREEMENT_ACTION_REPLACED_SIGNER: 'delivered',
  AGREEMENT_EMAIL_BOUNCED: 'delivered',
};

type Json = Record<string, unknown>;

/** Canonical JSON: sorted keys at every depth, proof/server-only keys dropped. */
export function canonicalConfig(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalConfig).join(',')}]`;
  const entries = Object.entries(value as Json)
    .filter(([k, v]) => !k.startsWith('_') && v !== undefined && v !== '')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalConfig(v)}`).join(',')}}`;
}

/**
 * Configuration fingerprint: HMAC over the canonical config plus a hash of the
 * sealed secret (never the secret itself in any stored value). Any edit to any
 * config field or the secret changes the fingerprint, so a test proof bound to
 * it is invalidated by construction at every door.
 */
export function esignConfigFingerprint(key: Buffer, config: Json, secret: string | null): string {
  const secretHash = createHash('sha256').update(secret ?? '').digest('hex');
  return createHmac('sha256', key)
    .update(['esign-config-fingerprint-v1', canonicalConfig(config), secretHash].join('\n'))
    .digest('hex');
}

export const ESIGN_ACTIVATION_PROOF_KEY = '_esign_activation_proof';
export const ESIGN_ACTIVATION_PROOF_TTL_MS = 10 * 60 * 1000;

export function esignActivationProof(key: Buffer, config: Json, secret: string | null,
  exp: number): Json {
  return { v: 1, exp, fingerprint: esignConfigFingerprint(key, config, secret) };
}

export function esignActivationProofValid(key: Buffer, proof: unknown, config: Json,
  secret: string | null, now: number = Date.now()): boolean {
  if (!proof || typeof proof !== 'object' || Array.isArray(proof)) return false;
  const { v, exp, fingerprint } = proof as { v?: unknown; exp?: unknown; fingerprint?: unknown };
  if (v !== 1 || typeof exp !== 'number' || !Number.isFinite(exp)
    || typeof fingerprint !== 'string') return false;
  if (exp <= now || exp - now > ESIGN_ACTIVATION_PROOF_TTL_MS + 5 * 60 * 1000) return false;
  const expected = Buffer.from(esignConfigFingerprint(key, config, secret), 'hex');
  const given = Buffer.from(fingerprint, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function withoutEsignActivationProof(config: Json): Json {
  if (!(ESIGN_ACTIVATION_PROOF_KEY in config)) return config;
  const { [ESIGN_ACTIVATION_PROOF_KEY]: _proof, ...rest } = config;
  return rest;
}

/**
 * Field mapping: local field -> provider field, standard and custom alike
 * (custom_* local keys are first-class). Prototype-chain names are refused on
 * both sides; values are collected in a Map so a mapped name never writes onto
 * a plain object by computed assignment.
 */
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
export function applyFieldMapping(mapping: Record<string, string> | undefined,
  local: Json): { providerFields: Json; missing: string[] } {
  const out = new Map<string, unknown>();
  const missing: string[] = [];
  for (const [source, target] of Object.entries(mapping ?? {})) {
    if (FORBIDDEN.has(source) || FORBIDDEN.has(target)) continue;
    const value = local[source];
    if (value === undefined || value === null || value === '') { missing.push(source); continue; }
    out.set(target, value);
  }
  return { providerFields: Object.fromEntries(out), missing };
}

/** Reverse mapping for inbound provider fields (provider -> local). */
export function reverseFieldMapping(mapping: Record<string, string> | undefined,
  providerFields: Json): Json {
  const out = new Map<string, unknown>();
  for (const [source, target] of Object.entries(mapping ?? {})) {
    if (FORBIDDEN.has(source) || FORBIDDEN.has(target)) continue;
    if (providerFields[target] !== undefined) out.set(source, providerFields[target]);
  }
  return Object.fromEntries(out);
}

export type EsignConflictPolicy = 'manual' | 'external_wins' | 'local_wins';
/**
 * Conflict decision for an inbound status/field set against the local envelope.
 * Terminal local states never move (the database enforces the same); a provider
 * status that would move the envelope backwards is a conflict decided by the
 * configured policy: manual holds it for a person, external_wins applies it,
 * local_wins drops it. Forward moves always apply.
 */
const RANK: Record<string, number> = {
  draft: 0, sent: 1, delivered: 2, partially_signed: 3,
  completed: 4, declined: 4, voided: 4, expired: 4, superseded: 4,
};
export function esignConflictDecision(policy: EsignConflictPolicy, localStatus: string,
  incomingStatus: string): 'apply' | 'hold_manual' | 'drop_local_wins' {
  const local = RANK[localStatus] ?? 0;
  const incoming = RANK[incomingStatus] ?? 0;
  if (incoming >= local) return 'apply';
  if (policy === 'external_wins') return 'apply';
  if (policy === 'local_wins') return 'drop_local_wins';
  return 'hold_manual';
}

/** Retry/backoff/dead-letter decision shared by every provider operation. */
export function esignRetryDecision(attempt: number, httpStatus: number | null,
  config: Json): { retry: boolean; deadLetter: boolean; delaySeconds: number } {
  const maxAttempts = typeof config.esign_retry_max === 'number'
    ? Math.min(10, Math.max(1, config.esign_retry_max)) : 5;
  const base = typeof config.esign_retry_base_seconds === 'number'
    ? Math.min(3600, Math.max(1, config.esign_retry_base_seconds)) : 30;
  const retryable = httpStatus === null || httpStatus === 408 || httpStatus === 429
    || httpStatus >= 500;
  if (!retryable) return { retry: false, deadLetter: true, delaySeconds: 0 };
  if (attempt >= maxAttempts) return { retry: false, deadLetter: true, delaySeconds: 0 };
  return { retry: true, deadLetter: false, delaySeconds: Math.min(3600, base * 2 ** (attempt - 1)) };
}

/** Dedupe/idempotency key for one provider operation on one envelope. */
export function esignOperationKey(provider: string, operation: string,
  envelopeId: string): string {
  return createHash('sha256')
    .update(['esign-operation-v1', provider, operation, envelopeId].join('\n')).digest('hex');
}

/** Redact anything secret-shaped before a payload or log line is stored. */
export function redactEsignPayload(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactEsignPayload);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Json).map(([k, v]) => [
      k,
      /secret|token|password|authorization|api[_-]?key|private[_-]?key/i.test(k)
        ? '[redacted]' : redactEsignPayload(v),
    ]));
  }
  return value;
}

export interface AdobeSigner { name?: string; email: string; role?: string }

/**
 * Adobe Acrobat Sign REST v6 agreement creation payload. Participant sets carry
 * the routing order (sequential = one set per signer in order, parallel = one
 * set), the file is a transient document or a library document, custom fields
 * ride as merge field info, and the local envelope id is the external id so an
 * inbound event always lands on the same local entity.
 */
export function adobeAgreementPayload(input: {
  envelopeId: string; subject: string; signers: AdobeSigner[];
  routingMode: string; transientDocumentId?: string; libraryDocumentId?: string;
  providerFields: Json; config: Json; expiryDays?: number | null;
}): Json {
  const roleOf = (s: AdobeSigner): string => {
    const r = (s.role ?? 'signer').toLowerCase();
    if (r.includes('approv')) return 'APPROVER';
    if (r.includes('cc') || r.includes('copy') || r.includes('certified')) return 'CERTIFIED_RECIPIENT';
    if (r.includes('form') || r.includes('fill')) return 'FORM_FILLER';
    if (r.includes('delegat')) return 'DELEGATE_TO_SIGNER';
    return 'SIGNER';
  };
  const member = (s: AdobeSigner): Json => ({
    email: s.email, ...(s.name ? { name: s.name } : {}),
  });
  const participantSetsInfo = input.routingMode === 'sequential'
    ? input.signers.map((s, i) => ({
      memberInfos: [member(s)], order: i + 1, role: roleOf(s),
    }))
    : [{
      memberInfos: input.signers.map(member), order: 1,
      role: roleOf(input.signers[0] ?? { email: '' }),
    }];
  const mergeFieldInfo = Object.entries(input.providerFields)
    .filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v))
    .map(([fieldName, defaultValue]) => ({ fieldName, defaultValue: String(defaultValue) }));
  return {
    fileInfos: [input.libraryDocumentId
      ? { libraryDocumentId: input.libraryDocumentId }
      : { transientDocumentId: input.transientDocumentId }],
    name: input.subject,
    participantSetsInfo,
    signatureType: typeof input.config.esign_adobe_signature_type === 'string'
      ? input.config.esign_adobe_signature_type : 'ESIGN',
    state: 'IN_PROCESS',
    externalId: input.envelopeId,
    ...(typeof input.config.esign_adobe_locale === 'string'
      ? { locale: input.config.esign_adobe_locale } : {}),
    ...(typeof input.config.esign_adobe_group_id === 'string'
      ? { groupId: input.config.esign_adobe_group_id } : {}),
    ...(typeof input.config.esign_adobe_workflow_id === 'string'
      ? { workflowId: input.config.esign_adobe_workflow_id } : {}),
    ...(input.expiryDays ? { expirationTime: new Date(Date.now() + input.expiryDays * 86_400_000).toISOString() } : {}),
    ...(mergeFieldInfo.length ? { mergeFieldInfo } : {}),
  };
}

/** Normalise one Adobe webhook body into the local callback vocabulary. */
export function normalizeAdobeWebhook(body: Json): {
  status: string | null; externalId: string | null; eventId: string | null;
  signerEmail: string | null; providerFields: Json;
} {
  const event = typeof body.event === 'string' ? body.event : '';
  const agreement = (body.agreement && typeof body.agreement === 'object')
    ? body.agreement as Json : {};
  const participant = (body.participant && typeof body.participant === 'object')
    ? body.participant as Json : {};
  const fields = Array.isArray(agreement.formFields) ? agreement.formFields : [];
  const providerFields = Object.fromEntries(fields
    .filter((f): f is Json => !!f && typeof f === 'object')
    .filter((f) => typeof f.name === 'string')
    .map((f) => [f.name as string, f.value ?? null]));
  return {
    status: ADOBE_EVENT_MAP[event] ?? null,
    externalId: typeof agreement.id === 'string' ? agreement.id
      : typeof body.agreementId === 'string' ? body.agreementId : null,
    eventId: typeof body.webhookNotificationId === 'string' ? body.webhookNotificationId : null,
    signerEmail: typeof participant.email === 'string' ? participant.email : null,
    providerFields,
  };
}

/** One page of an Adobe cursor-paginated list response. */
export function adobePage(body: Json, listKey: string): { items: Json[]; nextCursor: string | null } {
  const items = Array.isArray(body[listKey])
    ? (body[listKey] as unknown[]).filter((i): i is Json => !!i && typeof i === 'object')
    : [];
  const page = (body.page && typeof body.page === 'object') ? body.page as Json : {};
  return {
    items,
    nextCursor: typeof page.nextCursor === 'string' && page.nextCursor ? page.nextCursor : null,
  };
}
