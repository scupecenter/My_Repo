/**
 * PLC-117..PLC-125: external data while creating a draft — governed READ ONLY.
 * Outside the PLC core; no external write exists in the first release and no
 * setting can create one. Every connector and every source is enabled
 * separately and is off by default; a failed/absent source yields a labelled
 * gap, never an invented value, a gate, a baseline or an approved figure.
 */

export type PlcDataClass = 'public' | 'internal' | 'confidential' | 'personal' | 'financial' | 'sensitive_location';
export interface PlcConnector {
  key: string; name: string; owner: string; environment: string; tenant_id: string;
  enabled: boolean; sources: Record<string, boolean>; read_scope: string[];
  destination_allowlist: string[]; classification: PlcDataClass; retention_hours: number;
}
export const PLC_EXTERNAL_DEFAULTS = { enabled: false, read_only: true, external_write: false, training_allowed: false } as const;
/** PLC-117/118: per-connector + per-source enablement, owner/scope/allowlist. */
export function plcConnectorProblems(c: Partial<PlcConnector>): string[] {
  const out: string[] = [];
  for (const k of ['key', 'name', 'owner', 'environment', 'tenant_id'] as const) if (!c[k]) out.push(`missing:${k}`);
  if (!c.read_scope?.length) out.push('read_scope_required');
  if (!c.destination_allowlist?.length) out.push('allowlist_required');
  if (!(typeof c.retention_hours === 'number' && c.retention_hours > 0 && c.retention_hours <= 720)) out.push('retention_out_of_bounds');
  return out;
}
export function plcSourceEnabled(globalEnabled: boolean, c: PlcConnector, source: string): boolean {
  return globalEnabled && c.enabled && c.sources[source] === true && plcConnectorProblems(c).length === 0;
}

/** PLC-120: confidential/personal/financial/precise-location never egress by
 *  default; an explicit per-class admin allowance is required. */
export function plcEgressAllowed(cls: PlcDataClass, allowances: Partial<Record<PlcDataClass, boolean>>): boolean {
  if (cls === 'public' || cls === 'internal') return allowances[cls] !== false;
  return allowances[cls] === true;
}
const SECRET_RE = /(api[_-]?key|secret|password|token|bearer\s|-----BEGIN)/i;
/** PLC-119: minimise, drop unneeded fields, mask, DLP/secret scan, and show
 *  exactly what leaves and to where before any egress. */
export function plcEgressPlan(fields: { name: string; value: string; class: PlcDataClass; needed: boolean }[],
  destination: string, allowlist: string[], allowances: Partial<Record<PlcDataClass, boolean>>):
  { ok: boolean; send: { name: string; value: string }[]; dropped: string[]; problems: string[] } {
  const problems: string[] = []; const send: { name: string; value: string }[] = []; const dropped: string[] = [];
  if (!allowlist.includes(destination)) problems.push('destination_not_allowlisted');
  for (const f of fields) {
    if (!f.needed || !plcEgressAllowed(f.class, allowances)) { dropped.push(f.name); continue; }
    if (SECRET_RE.test(f.value) || SECRET_RE.test(f.name)) { problems.push(`secret_blocked:${f.name}`); dropped.push(f.name); continue; }
    send.push({ name: f.name, value: f.class === 'public' ? f.value : '•••' });
  }
  return { ok: problems.length === 0, send: problems.length === 0 ? send : [], dropped, problems };
}

export interface PlcExternalFact {
  value: unknown; source: string; ref: string | null; retrieved_at: string; valid_until: string;
  freshness_limit_hours: number; source_confidence: number; extraction_confidence: number;
}
/** PLC-121: source, reference, retrieval/validity, freshness limit, confidences. */
export function plcFactUsable(f: PlcExternalFact, now: Date): { usable: boolean; problems: string[] } {
  const problems: string[] = [];
  if (!f.source || !f.ref) problems.push('source_ref_required');
  const ageH = (now.getTime() - Date.parse(f.retrieved_at)) / 3_600_000;
  if (!(ageH >= 0) || ageH > f.freshness_limit_hours) problems.push('stale');
  if (Date.parse(f.valid_until) <= now.getTime()) problems.push('validity_expired');
  if (!(f.source_confidence >= 0 && f.source_confidence <= 1) || !(f.extraction_confidence >= 0 && f.extraction_confidence <= 1)) problems.push('confidence_out_of_range');
  return { usable: problems.length === 0, problems };
}
/** PLC-122: conflicting sources show both values; absence shows unavailable;
 *  nothing is invented and no winner is picked silently. */
export function plcReconcile(facts: PlcExternalFact[], now: Date):
  { state: 'unavailable' | 'single' | 'conflict'; values: unknown[]; usable: PlcExternalFact[] } {
  const usable = facts.filter((f) => plcFactUsable(f, now).usable);
  const values = [...new Set(usable.map((f) => JSON.stringify(f.value)))].map((v) => JSON.parse(v) as unknown);
  return { state: usable.length === 0 ? 'unavailable' : values.length > 1 ? 'conflict' : 'single', values, usable };
}

/** PLC-123: cache isolated by tenant/project/permission/source/version, TTL by
 *  freshness, invalidated on permission revocation. */
export function plcCacheKey(p: { tenant_id: string; project_id: string; permission_fingerprint: string; source: string; version: string }): string {
  return [p.tenant_id, p.project_id, p.permission_fingerprint, p.source, p.version].map(encodeURIComponent).join(':');
}
export function plcCacheFresh(entry: { stored_at: string; ttl_hours: number; revoked?: boolean }, now: Date): boolean {
  return !entry.revoked && (now.getTime() - Date.parse(entry.stored_at)) / 3_600_000 <= entry.ttl_hours;
}

/** PLC-124: encryption in transit/at rest, short content retention, metadata-only
 *  audit, no training, tenant-isolated embeddings. */
export const PLC_EXTERNAL_STORAGE = { tls_required: true, at_rest_encryption: true, audit_metadata_only: true, training_allowed: false, embedding_tenant_isolated: true, max_content_retention_hours: 720 } as const;

/** PLC-125: kill switches at every level; failure is a gap with manual fallback,
 *  never an estimate. */
export function plcKillSwitchActive(s: { global?: boolean; tenant?: boolean; project?: boolean; connector?: boolean; model?: boolean; capability?: boolean }): boolean {
  return Object.values(s).some((v) => v === true);
}
export function plcSourceFailure(source: string): { state: 'unavailable'; source: string; estimate: null; fallback: 'manual_entry' } {
  return { state: 'unavailable', source, estimate: null, fallback: 'manual_entry' };
}

export interface PlcExternalSettings {
  enabled: boolean; connectors: PlcConnector[];
  allowances: Partial<Record<PlcDataClass, boolean>>;
  kill_switches: { global?: boolean; tenant?: boolean; project?: boolean; connector?: boolean; model?: boolean; capability?: boolean };
  rate_limit_per_hour: number; timeout_seconds: number; cost_cap_per_day: number;
}
/** PLC-117/118/120/125: stored settings, off by default, no connector, no
 *  sensitive-class allowance, every kill switch armed only by an admin. */
export const PLC_EXTERNAL_SETTINGS_DEFAULT: PlcExternalSettings = {
  enabled: false, connectors: [],
  allowances: { confidential: false, personal: false, financial: false, sensitive_location: false },
  kill_switches: { global: false, tenant: false, project: false, connector: false, model: false, capability: false },
  rate_limit_per_hour: 60, timeout_seconds: 30, cost_cap_per_day: 0,
};
export interface PlcExternalAssessInput {
  connector_key: string; source: string; destination: string;
  fields: { name: string; value: string; class: PlcDataClass; needed: boolean }[];
  facts: PlcExternalFact[];
  cache?: { project_id: string; permission_fingerprint: string; version: string; stored_at: string; ttl_hours: number; revoked?: boolean };
}
/**
 * PLC-117..125 wiring assess (compute-only): connector, allowlist, allowances
 * and kill switches come from the STORED settings only - the caller cannot
 * supply or widen any of them. Nothing is fetched, sent, written or stored;
 * caller-supplied facts are labelled as such and reconciled, never invented.
 * Disabled settings, an active kill switch, an unknown connector or a source
 * that is not separately enabled all refuse (closed by default).
 */
export function plcExternalAssess(s: PlcExternalSettings, input: PlcExternalAssessInput, now: Date) {
  const problems: string[] = [];
  if (!s.enabled) problems.push('external_disabled');
  const kill = plcKillSwitchActive(s.kill_switches ?? {});
  if (kill) problems.push('kill_switch_active');
  const conn = (s.connectors ?? []).find((x) => x.key === input.connector_key) ?? null;
  if (!conn) problems.push('connector_unknown');
  const sourceEnabled = conn !== null && plcSourceEnabled(s.enabled && !kill, conn, input.source);
  if (conn && !sourceEnabled && s.enabled && !kill) problems.push('source_not_enabled');
  const egress = conn ? plcEgressPlan(input.fields, input.destination, conn.destination_allowlist, s.allowances ?? {}) : null;
  const facts = plcReconcile(input.facts, now);
  const cache = conn && input.cache ? {
    key: plcCacheKey({ tenant_id: conn.tenant_id, project_id: input.cache.project_id,
      permission_fingerprint: input.cache.permission_fingerprint, source: input.source, version: input.cache.version }),
    fresh: plcCacheFresh(input.cache, now),
  } : null;
  return {
    ok: problems.length === 0 && egress !== null && egress.ok,
    executed: false, fetched: false, stored: false,
    read_only: true, external_write: false, training_allowed: false,
    connector: conn ? { key: conn.key, name: conn.name, owner: conn.owner, environment: conn.environment,
      classification: conn.classification, retention_hours: conn.retention_hours } : null,
    source: input.source, source_enabled: sourceEnabled, kill_switch_active: kill,
    problems, egress,
    facts: { state: facts.state, values: facts.values, usable_count: facts.usable.length,
      origin: 'caller_supplied_preview' as const },
    failure: facts.state === 'unavailable' ? plcSourceFailure(input.source) : null,
    manual_fallback: true, cache,
    limits: { rate_limit_per_hour: s.rate_limit_per_hour, timeout_seconds: s.timeout_seconds,
      cost_cap_per_day: s.cost_cap_per_day },
    storage: PLC_EXTERNAL_STORAGE,
  };
}
