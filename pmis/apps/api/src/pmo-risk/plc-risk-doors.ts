/**
 * Project Life Cycle (PLC) risk doors and surfaces — carrier #3869.
 *
 * The rule slice in plc-risk.ts decides; this module names the doors
 * those decisions may be reached through and the surfaces a PLC risk
 * may appear on, so the API, web, mobile, dashboard, report, Ask and
 * external-read surfaces cannot drift apart:
 *
 * - every door is preview/read only in this wave: it writes nothing.
 *   The writing SQL doors follow in the same carrier, behind the same
 *   permission names, and re-check current permission at apply time;
 * - AI/Ask reaches only the gate-assessment read and the proposal
 *   draft (PLC-106..116): there is no AI door to realise, close,
 *   approve, activate, send, delete or grant anything;
 * - external data is read-only, per-connector and off by default
 *   (PLC-117..125); no door here writes outside the system;
 * - mobile/Connect/field is a full read surface, but offline it is
 *   drafts and evidence only (PLC-131, PLC-136..138): no offline
 *   realisation, closure verification or gate decision;
 * - the PLC context (project, PLC version, stage, WBS package) is
 *   visible on every surface row by reference (PLC-129, PLC-132),
 *   never as a parallel copy of the truth, and sensitive evidence is
 *   masked without its own permission (PLC-134, PLC-140);
 * - notifications are emitted as one contract event only; #3889 owns
 *   sending, dedupe per recipient/root/channel/template (PLC-130).
 *
 * Settings are full and explicit: unknown keys refuse, and the AI,
 * external-read, export and notification doors are off by default
 * until an admin enables them. No migration is added here, so no
 * migration number is claimed or collided with by this slice.
 */
import {
  assertPlcRiskContext,
  plcBandRank,
  plcRiskBand,
  plcRiskScore,
  type PlcGateRiskVerdict,
  type PlcRiskRecord,
  type PlcRiskResponse,
} from './plc-risk';
import type { RiskBand } from './pmo-risk.rules';

function fail(message: string): never {
  throw new Error(`plc risk door: ${message}`);
}

function required(value: string | null | undefined, label: string): string {
  if (!value || !value.trim()) fail(`${label} is required`);
  return value;
}

/* ------------------------------------------------------------------ */
/* Doors: one catalogue for API, web, mobile, Ask and external read   */
/* ------------------------------------------------------------------ */

export type PlcRiskSurface =
  | 'web'
  | 'mobile'
  | 'connect'
  | 'dashboard'
  | 'report'
  | 'api'
  | 'ask'
  | 'external';

export type PlcRiskActorKind = 'human' | 'ai' | 'external';

export type PlcRiskDoorKey =
  | 'gate_assessment'
  | 'realise_preview'
  | 'close_verification_preview'
  | 'ai_proposal'
  | 'external_read'
  | 'export'
  | 'notification_emit';

export interface PlcRiskDoorDef {
  key: PlcRiskDoorKey;
  /** PLC items this door serves; the Master PLC tab stays the ledger. */
  items: string;
  permission: string;
  surfaces: readonly PlcRiskSurface[];
  actorKinds: readonly PlcRiskActorKind[];
  /** This wave writes nothing; the SQL writing doors follow here. */
  writes: false;
  previewOnly: true;
  /** Offline may capture a draft/evidence, never decide (PLC-136). */
  offline: 'none' | 'draft_evidence';
  auditEvent: string;
  settingKey: keyof PlcRiskDoorSettings;
}

export const PLC_RISK_DOORS: readonly PlcRiskDoorDef[] = [
  {
    key: 'gate_assessment',
    items: 'PLC-023, PLC-025, PLC-129',
    permission: 'plc.risk.gate.read',
    surfaces: ['web', 'mobile', 'connect', 'dashboard', 'report', 'api', 'ask'],
    actorKinds: ['human', 'ai'],
    writes: false,
    previewOnly: true,
    offline: 'none',
    auditEvent: 'plc.risk.gate_assessed',
    settingKey: 'gate_assessment_enabled',
  },
  {
    key: 'realise_preview',
    items: 'PLC-078, PLC-132',
    permission: 'plc.risk.realise',
    surfaces: ['web', 'mobile', 'api'],
    actorKinds: ['human'],
    writes: false,
    previewOnly: true,
    offline: 'draft_evidence',
    auditEvent: 'plc.risk.realise_previewed',
    settingKey: 'realise_preview_enabled',
  },
  {
    key: 'close_verification_preview',
    items: 'PLC-078, PLC-132',
    permission: 'plc.risk.verify',
    surfaces: ['web', 'mobile', 'api'],
    actorKinds: ['human'],
    writes: false,
    previewOnly: true,
    offline: 'draft_evidence',
    auditEvent: 'plc.risk.close_previewed',
    settingKey: 'close_preview_enabled',
  },
  {
    key: 'ai_proposal',
    items: 'PLC-106..116, PLC-132',
    permission: 'plc.risk.propose',
    surfaces: ['web', 'mobile', 'connect', 'api', 'ask'],
    actorKinds: ['human', 'ai'],
    writes: false,
    previewOnly: true,
    offline: 'draft_evidence',
    auditEvent: 'plc.risk.ai_proposal_drafted',
    settingKey: 'ai_proposal_enabled',
  },
  {
    key: 'external_read',
    items: 'PLC-117..125',
    permission: 'plc.risk.external_read',
    surfaces: ['api', 'external'],
    actorKinds: ['human', 'external'],
    writes: false,
    previewOnly: true,
    offline: 'none',
    auditEvent: 'plc.risk.external_read',
    settingKey: 'external_read_enabled',
  },
  {
    key: 'export',
    items: 'PLC-130, PLC-140',
    permission: 'plc.risk.export',
    surfaces: ['web', 'report', 'api'],
    actorKinds: ['human'],
    writes: false,
    previewOnly: true,
    offline: 'none',
    auditEvent: 'plc.risk.exported',
    settingKey: 'export_enabled',
  },
  {
    key: 'notification_emit',
    items: 'PLC-082, PLC-090, PLC-130',
    permission: 'plc.risk.notify',
    surfaces: ['api'],
    actorKinds: ['human'],
    writes: false,
    previewOnly: true,
    offline: 'none',
    auditEvent: 'plc.risk.notification_contract_emitted',
    settingKey: 'notification_emit_enabled',
  },
] as const;

export function plcRiskDoor(key: PlcRiskDoorKey): PlcRiskDoorDef {
  const def = PLC_RISK_DOORS.find((d) => d.key === key);
  if (!def) fail(`unknown door ${String(key)}`);
  return def;
}

/* ------------------------------------------------------------------ */
/* Full settings: explicit, unknown keys refuse, risky doors off      */
/* ------------------------------------------------------------------ */

import {
  INITIATION_RISK_SETTINGS_DEFAULTS, effectiveInitiationRiskSettings,
  validateInitiationRiskSettings, type InitiationRiskSettings,
} from './initiation-risk.rules';

export interface PlcRiskDoorSettings {
  gate_assessment_enabled: boolean;
  realise_preview_enabled: boolean;
  close_preview_enabled: boolean;
  /** AI/Ask proposal + diff + draft only; off until an admin enables. */
  ai_proposal_enabled: boolean;
  /** Governed external read only; off until a connector is enabled. */
  external_read_enabled: boolean;
  export_enabled: boolean;
  /** Sensitive export needs its own switch and permission (PLC-140). */
  sensitive_export_enabled: boolean;
  mobile_draft_enabled: boolean;
  /** #3889 owns sending; this only emits the contract event. */
  notification_emit_enabled: boolean;
  /** Stored initiation Risk/Issue settings (12221), inside pmo.risk.plc. */
  initiation: InitiationRiskSettings;
}

export const PLC_RISK_DOOR_SETTINGS_DEFAULTS: PlcRiskDoorSettings = {
  gate_assessment_enabled: true,
  realise_preview_enabled: true,
  close_preview_enabled: true,
  ai_proposal_enabled: false,
  external_read_enabled: false,
  export_enabled: false,
  sensitive_export_enabled: false,
  mobile_draft_enabled: true,
  notification_emit_enabled: false,
  initiation: { ...INITIATION_RISK_SETTINGS_DEFAULTS },
};

/** Returns the bad keys of a settings patch (empty = valid). */
export function validatePlcRiskDoorSettings(patch: unknown): string[] {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    return ['__root__'];
  }
  const bad: string[] = [];
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (!(key in PLC_RISK_DOOR_SETTINGS_DEFAULTS)) bad.push(key);
    else if (key === 'initiation') {
      for (const k of validateInitiationRiskSettings(value)) bad.push(`initiation.${k}`);
    } else if (typeof value !== 'boolean') bad.push(key);
  }
  return bad;
}

export function effectivePlcRiskDoorSettings(
  stored: unknown,
): PlcRiskDoorSettings {
  const out: PlcRiskDoorSettings = { ...PLC_RISK_DOOR_SETTINGS_DEFAULTS };
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) {
    return out;
  }
  const row = stored as Record<string, unknown>;
  for (const key of Object.keys(out) as (keyof PlcRiskDoorSettings)[]) {
    if (key !== 'initiation' && typeof row[key] === 'boolean') {
      (out as unknown as Record<string, unknown>)[key] = row[key];
    }
  }
  out.initiation = effectiveInitiationRiskSettings(row.initiation);
  return out;
}

/**
 * Save merge (contract: missing keys keep their effective values). The
 * panel sends only the nine door switches, so expanding a save patch
 * over the defaults would silently reset a stored custom `initiation`
 * (and any absent switch) to the seed values. Overlay the patch on the
 * currently stored settings instead: an absent `initiation` keeps the
 * stored object whole, a partial `initiation` keeps its absent
 * sub-keys, and unknown or wrongly-typed entries never overwrite the
 * stored value (the save door refuses them before this runs).
 */
export function mergePlcRiskDoorSettings(
  current: unknown,
  patch: unknown,
): PlcRiskDoorSettings {
  const out = effectivePlcRiskDoorSettings(current);
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    return out;
  }
  const row = patch as Record<string, unknown>;
  for (const key of Object.keys(out) as (keyof PlcRiskDoorSettings)[]) {
    if (key !== 'initiation' && typeof row[key] === 'boolean') {
      (out as unknown as Record<string, unknown>)[key] = row[key];
    }
  }
  const initiation = row.initiation;
  if (initiation && typeof initiation === 'object' && !Array.isArray(initiation)) {
    const kept: Record<string, unknown> = { ...out.initiation };
    for (const [key, value] of Object.entries(initiation as Record<string, unknown>)) {
      if (key in kept && typeof value === typeof kept[key]) kept[key] = value;
    }
    out.initiation = effectiveInitiationRiskSettings(kept);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Door access: actor kind, surface, setting, permission, offline     */
/* ------------------------------------------------------------------ */

export interface PlcRiskDoorAccess {
  door: PlcRiskDoorDef;
  /** 'draft' offline: captured for later human review, never applied. */
  mode: 'preview' | 'read' | 'draft';
  writes: false;
  auditEvent: string;
}

export function assertPlcRiskDoorAccess(input: {
  door: PlcRiskDoorKey;
  surface: PlcRiskSurface;
  actorKind: PlcRiskActorKind;
  permissions: readonly string[];
  offline?: boolean;
  settings?: Partial<PlcRiskDoorSettings>;
}): PlcRiskDoorAccess {
  const def = plcRiskDoor(input.door);
  // `settings` is the STORED settings document (audit 3): the caller
  // reads pmo.risk.plc and passes it whole; a caller must never
  // fabricate a switch (e.g. ai_proposal_enabled: true) or a permission
  // locally. Absent keys fall back to the seed defaults inside
  // effectivePlcRiskDoorSettings, exactly as the stored row does.
  const settings = effectivePlcRiskDoorSettings(input.settings ?? {});
  if (!settings[def.settingKey]) {
    fail(`the ${def.key} door is disabled in settings; an admin enables it first`);
  }
  if (input.actorKind === 'ai' && def.key !== 'gate_assessment' && def.key !== 'ai_proposal') {
    fail(`AI/Ask has no ${def.key} door; it proposes a draft and a human decides`);
  }
  if (input.actorKind === 'external' && def.key !== 'external_read') {
    fail('external actors are read-only in the first release; no external write door exists');
  }
  if (!def.actorKinds.includes(input.actorKind)) {
    fail(`a ${input.actorKind} actor may not use the ${def.key} door`);
  }
  if (!def.surfaces.includes(input.surface)) {
    fail(`the ${def.key} door does not appear on the ${input.surface} surface`);
  }
  if (!input.permissions.includes(def.permission)) {
    fail(`missing current permission ${def.permission}; membership alone grants nothing`);
  }
  if (input.offline) {
    if (!settings.mobile_draft_enabled) fail('mobile offline drafts are disabled in settings');
    if (def.offline !== 'draft_evidence') {
      fail(`the ${def.key} door is never offline; offline is drafts and evidence only`);
    }
    return { door: def, mode: 'draft', writes: false, auditEvent: def.auditEvent };
  }
  return {
    door: def,
    mode: def.key === 'gate_assessment' || def.key === 'external_read' ? 'read' : 'preview',
    writes: false,
    auditEvent: def.auditEvent,
  };
}

/* ------------------------------------------------------------------ */
/* Surface projection: context by reference, evidence masked           */
/* ------------------------------------------------------------------ */

export interface PlcRiskSurfaceRow {
  risk_id: string;
  title: string;
  project_id: string;
  plc_version_id: string;
  stage_id: string;
  wbs_package_id: string | null;
  score: number;
  band: RiskBand;
  status: PlcRiskRecord['status'];
  owner_id: string;
  origin_issue_id: string | null;
  /** Masked to null without plc.risk.read_sensitive (PLC-134). */
  evidence_ref: string | null;
  evidence_masked: boolean;
  residual_band: RiskBand | null;
  /** Residual risk stays visible after closure; it is not erased. */
  residual_visible: true;
  /** Stage/gate/WBS context shows on every linked surface (PLC-132). */
  context_visible: true;
  surface: PlcRiskSurface;
}

export function projectPlcRiskForSurface(input: {
  risk: PlcRiskRecord & {
    evidenceRef?: string | null;
    residualBand?: RiskBand | null;
  };
  surface: PlcRiskSurface;
  permissions: readonly string[];
}): PlcRiskSurfaceRow {
  const { risk } = input;
  assertPlcRiskContext(risk);
  required(risk.riskId, 'risk id');
  required(risk.ownerId, 'risk owner — no risk without an owner');
  const mayReadSensitive = input.permissions.includes('plc.risk.read_sensitive');
  const evidenceRef = risk.evidenceRef ?? null;
  return {
    risk_id: risk.riskId,
    title: required(risk.title, 'risk title'),
    project_id: risk.projectId,
    plc_version_id: risk.plcVersionId,
    stage_id: risk.stageId,
    wbs_package_id: risk.wbsPackageId ?? null,
    score: plcRiskScore(risk.probability, risk.impact),
    band: plcRiskBand(risk.probability, risk.impact),
    status: risk.status,
    owner_id: risk.ownerId,
    origin_issue_id: risk.realisedIssueId ?? null,
    evidence_ref: mayReadSensitive ? evidenceRef : null,
    evidence_masked: evidenceRef !== null && !mayReadSensitive,
    residual_band: risk.residualBand ?? null,
    residual_visible: true,
    context_visible: true,
    surface: input.surface,
  };
}

/**
 * Dashboard/PMO/portfolio rows (PLC-129): blocking first, then overdue
 * responses, then excepted, then band and score — the order a gate
 * review reads them in. One row per risk; versions never mix because
 * every row carries its own PLC version reference.
 */
export function plcRiskDashboardRows(input: {
  risks: readonly (PlcRiskRecord & { responses: readonly PlcRiskResponse[] })[];
  verdict: PlcGateRiskVerdict;
  surface?: PlcRiskSurface;
  permissions: readonly string[];
}): (PlcRiskSurfaceRow & {
  blocking: boolean;
  excepted: boolean;
  overdue_response: boolean;
})[] {
  const blocking = new Set(input.verdict.blockingRiskIds);
  const excepted = new Set(input.verdict.exceptedRiskIds);
  const overdue = new Set(input.verdict.overdueResponseRiskIds);
  return input.risks
    .map((risk) => ({
      ...projectPlcRiskForSurface({
        risk,
        surface: input.surface ?? 'dashboard',
        permissions: input.permissions,
      }),
      blocking: blocking.has(risk.riskId),
      excepted: excepted.has(risk.riskId),
      overdue_response: overdue.has(risk.riskId),
    }))
    .sort(
      (a, b) =>
        // Blocking first, then overdue, then excepted: an overdue response
        // also blocks the gate, so rank the non-overdue blockers ahead of
        // the overdue rows instead of letting the overdue flag break the tie.
        Number(b.blocking && !b.overdue_response) - Number(a.blocking && !a.overdue_response) ||
        Number(b.overdue_response) - Number(a.overdue_response) ||
        Number(b.blocking) - Number(a.blocking) ||
        Number(b.excepted) - Number(a.excepted) ||
        plcBandRank(b.band) - plcBandRank(a.band) ||
        b.score - a.score ||
        a.risk_id.localeCompare(b.risk_id),
    );
}

/* ------------------------------------------------------------------ */
/* One event, one audit record, notification contract only (PLC-090)  */
/* ------------------------------------------------------------------ */

export type PlcRiskEventType =
  | 'realised'
  | 'closed_verified'
  | 'gate_blocked'
  | 'gate_excepted'
  | 'escalated';

export interface PlcRiskEvent {
  event_type: PlcRiskEventType;
  /** Deterministic: a retried emit is the same event, never a second. */
  idempotency_key: string;
  correlation_id: string;
  project_id: string;
  plc_version_id: string;
  stage_id: string;
  wbs_package_id: string | null;
  risk_id: string;
  actor_id: string;
  occurred_at: string;
  audit_required: true;
  /** #3889 owns sending; this carrier only emits the contract. */
  notification: {
    owner: '#3889';
    send_here: false;
    dedupe_per: 'recipient+root+channel+template';
  };
  external_write: false;
}

export function buildPlcRiskEvent(input: {
  type: PlcRiskEventType;
  risk: PlcRiskRecord;
  actorId: string;
  occurredAt: string;
  correlationId: string;
}): PlcRiskEvent {
  assertPlcRiskContext(input.risk);
  required(input.risk.riskId, 'risk id');
  return {
    event_type: input.type,
    idempotency_key: `plc-risk:${input.type}:${input.risk.riskId}:v${input.risk.contentVersion}`,
    correlation_id: required(input.correlationId, 'correlation id'),
    project_id: input.risk.projectId,
    plc_version_id: input.risk.plcVersionId,
    stage_id: input.risk.stageId,
    wbs_package_id: input.risk.wbsPackageId ?? null,
    risk_id: input.risk.riskId,
    actor_id: required(input.actorId, 'actor id'),
    occurred_at: required(input.occurredAt, 'occurred at'),
    audit_required: true,
    notification: {
      owner: '#3889',
      send_here: false,
      dedupe_per: 'recipient+root+channel+template',
    },
    external_write: false,
  };
}

/* ------------------------------------------------------------------ */
/* Mobile offline draft: encrypted, expiring, never a decision        */
/* ------------------------------------------------------------------ */

export interface PlcRiskMobileDraft {
  kind: 'realise_evidence' | 'close_evidence' | 'ai_proposal';
  draft_only: true;
  may_realise: false;
  may_close: false;
  may_approve_gate: false;
  /** On reconnect the version and current permission re-check first. */
  revalidate_on_sync: true;
  user_id: string;
  device_id: string;
  expires_at: string;
  fingerprint: string;
}

export function assertPlcRiskMobileDraft(input: {
  kind: PlcRiskMobileDraft['kind'];
  encrypted: boolean;
  userId: string;
  deviceId: string;
  expiresAt: string;
  nowIso: string;
  fingerprint: string;
  settings?: Partial<PlcRiskDoorSettings>;
}): PlcRiskMobileDraft {
  const settings = effectivePlcRiskDoorSettings(input.settings ?? {});
  if (!settings.mobile_draft_enabled) fail('mobile offline drafts are disabled in settings');
  if (!input.encrypted) fail('an offline draft is encrypted per user and device, or it is not kept');
  required(input.userId, 'draft user');
  required(input.deviceId, 'draft device');
  required(input.fingerprint, 'draft fingerprint');
  if (Number.isNaN(Date.parse(input.expiresAt)) || Number.isNaN(Date.parse(input.nowIso))) {
    fail('draft expiry and now must be ISO dates');
  }
  if (input.expiresAt <= input.nowIso) fail('the offline draft has expired; it is not synced');
  return {
    kind: input.kind,
    draft_only: true,
    may_realise: false,
    may_close: false,
    may_approve_gate: false,
    revalidate_on_sync: true,
    user_id: input.userId,
    device_id: input.deviceId,
    expires_at: input.expiresAt,
    fingerprint: input.fingerprint,
  };
}
