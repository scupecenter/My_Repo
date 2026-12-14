/**
 * Knowledge governance for AI sources (platform review point 4) inside the
 * knowledge-base carrier: every source that AI may cite carries an owner, an
 * approval, an expiry and a freshness state, and a conflicted or expired
 * source is never citable. Evaluation only: this module writes nothing and
 * creates no second source store; the indexing gate in its own carrier reads
 * the same verdict shape. Off by default, full settings.
 */

export interface KnowledgeGovernanceSettings {
  enabled: boolean;
  /** A source not updated for this many days is stale. */
  stale_after_days: number;
  /** Warn this many days before expiry. */
  expiry_warning_days: number;
  require_owner: boolean;
  require_approval: boolean;
  block_expired_citation: boolean;
  block_conflicted_citation: boolean;
  block_stale_citation: boolean;
  labels: { en: string; ar: string };
}

export const KNOWLEDGE_GOVERNANCE_SETTINGS: KnowledgeGovernanceSettings = {
  enabled: false,
  stale_after_days: 180,
  expiry_warning_days: 30,
  require_owner: true,
  require_approval: true,
  block_expired_citation: true,
  block_conflicted_citation: true,
  block_stale_citation: false,
  labels: { en: "Knowledge governance", ar: "حوكمة مصادر المعرفة" },
};

export interface GovernedSource {
  id: string;
  owner_id: string | null;
  approved_by: string | null;
  approved_at: string | null;
  expires_at: string | null;
  updated_at: string;
  conflicts_with: string[];
}

export type GovernanceStatus = "fresh" | "stale" | "expiring" | "expired" | "conflicted" | "unapproved" | "no_owner";

export interface GovernanceVerdict {
  id: string;
  status: GovernanceStatus;
  citation_allowed: boolean;
  /** Citation freshness in days since the source last changed. */
  age_days: number;
  days_to_expiry: number | null;
  reasons: string[];
}

const dayMs = 86400000;

/** One source verdict: owner, approval, expiry, staleness and conflict, in that precedence. */
export function evaluateSource(
  source: GovernedSource,
  cfg: KnowledgeGovernanceSettings = KNOWLEDGE_GOVERNANCE_SETTINGS,
  now = Date.now(),
): GovernanceVerdict {
  const updated = Date.parse(source.updated_at);
  const ageDays = Number.isNaN(updated) ? Number.POSITIVE_INFINITY : Math.max(0, Math.floor((now - updated) / dayMs));
  const expiry = source.expires_at ? Date.parse(source.expires_at) : Number.NaN;
  const daysToExpiry = Number.isNaN(expiry) ? null : Math.floor((expiry - now) / dayMs);
  const reasons: string[] = [];
  let status: GovernanceStatus = "fresh";
  if (cfg.require_owner && !source.owner_id) { status = "no_owner"; reasons.push("owner_required"); }
  else if (cfg.require_approval && (!source.approved_by || !source.approved_at)) { status = "unapproved"; reasons.push("approval_required"); }
  else if (daysToExpiry !== null && daysToExpiry < 0) { status = "expired"; reasons.push("source_expired"); }
  else if (source.conflicts_with.length > 0) { status = "conflicted"; reasons.push("source_conflict"); }
  else if (ageDays > cfg.stale_after_days) { status = "stale"; reasons.push("source_stale"); }
  else if (daysToExpiry !== null && daysToExpiry <= cfg.expiry_warning_days) { status = "expiring"; reasons.push("expiry_near"); }
  const blocked =
    status === "no_owner" || status === "unapproved"
    || (status === "expired" && cfg.block_expired_citation)
    || (status === "conflicted" && cfg.block_conflicted_citation)
    || (status === "stale" && cfg.block_stale_citation);
  return {
    id: source.id,
    status,
    citation_allowed: cfg.enabled && !blocked,
    age_days: ageDays === Number.POSITIVE_INFINITY ? -1 : ageDays,
    days_to_expiry: daysToExpiry,
    reasons,
  };
}

/** Batch verdicts plus the citable subset; disabled governance cites nothing. */
export function evaluateSources(
  sources: GovernedSource[],
  cfg: KnowledgeGovernanceSettings = KNOWLEDGE_GOVERNANCE_SETTINGS,
  now = Date.now(),
): { enabled: boolean; verdicts: GovernanceVerdict[]; citable_ids: string[] } {
  const verdicts = sources.map((s) => evaluateSource(s, cfg, now));
  return { enabled: cfg.enabled, verdicts, citable_ids: verdicts.filter((v) => v.citation_allowed).map((v) => v.id) };
}
