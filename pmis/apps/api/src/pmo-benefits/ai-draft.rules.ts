/**
 * AI draft for a business case, a plan or a document (single owner: this
 * carrier, beside the business case it drafts). A draft is a proposal
 * only: it names the exact place it would land, the values, attributes
 * and relations it proposes, its owner, dates and evidence, and every
 * source it read. It carries a field-level diff against the current
 * values. Nothing is committed, sent or approved by the draft itself:
 * review and approval are separate acts by authorised people (the
 * approver is never the creator), applying happens only after approval,
 * and an applied draft can be undone back to the snapshot it replaced.
 * Creation is idempotent on the caller's key plus a content fingerprint.
 */
type AiDraftKind = "business_case" | "plan" | "document";
export type AiDraftStatus =
  "draft" | "in_review" | "approved" | "rejected" | "applied" | "undone";
interface AiDraftSource { ref: string; title?: string; read_at?: string }
export interface AiDraft {
  kind: AiDraftKind;
  /** Exact place the draft would land, e.g. pmo_business_cases/{id} or a document path. */
  place: string;
  target_ref?: string | null;
  values: Record<string, unknown>;
  attributes?: Record<string, unknown>;
  relations?: { type: string; ref: string }[];
  owner_id: string;
  due_date?: string | null;
  evidence?: string[];
  sources: AiDraftSource[];
  /** Authorised context only: the caller names what the draft may read. */
  context_refs: string[];
  idempotency_key: string;
}

export function aiDraftErrors(d: AiDraft): string[] {
  const errors: string[] = [];
  if (!["business_case", "plan", "document"].includes(d.kind)) errors.push("kind_invalid");
  if (d.place.trim().length < 3) errors.push("place_required");
  if (!d.values || Object.keys(d.values).length === 0) errors.push("values_required");
  if (!d.owner_id.trim()) errors.push("owner_required");
  if (!d.context_refs?.length) errors.push("authorised_context_required");
  if (!d.sources?.length || d.sources.some((s) => s.ref.trim().length < 3)) errors.push("sources_required");
  // Every proposed value must be traceable: a source outside the authorised
  // context is refused, never silently read.
  for (const s of d.sources ?? []) {
    if (d.context_refs?.length && !d.context_refs.includes(s.ref)) {
      errors.push(`source_outside_authorised_context:${s.ref}`);
    }
  }
  if ((d.evidence ?? []).some((e) => e.trim().length < 3)) errors.push("evidence_invalid");
  for (const r of d.relations ?? []) {
    if (!r.type.trim() || r.ref.trim().length < 3) errors.push("relation_invalid");
  }
  if (d.idempotency_key.trim().length < 8) errors.push("idempotency_key_required");
  return [...new Set(errors)];
}

/** Deterministic content fingerprint (FNV-1a over canonical JSON). */
export function aiDraftFingerprint(d: AiDraft): string {
  const canonical = JSON.stringify(d, Object.keys(d).sort((a, b) => a.localeCompare(b)));
  let h = 0x811c9dc5;
  for (let i = 0; i < canonical.length; i += 1) {
    h ^= canonical.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export interface AiDraftDiffEntry {
  field: string; before: unknown; after: unknown;
  change: "added" | "changed" | "removed";
}
/** Field-level diff of the proposed values against the current values. */
export function aiDraftDiff(
  current: Record<string, unknown>, proposed: Record<string, unknown>,
): AiDraftDiffEntry[] {
  const out: AiDraftDiffEntry[] = [];
  for (const field of [...new Set([...Object.keys(current), ...Object.keys(proposed)])].sort((a, b) => a.localeCompare(b))) {
    const before = current[field];
    const after = proposed[field];
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    out.push({
      field, before: before ?? null, after: after ?? null,
      change: before === undefined ? "added" : after === undefined ? "removed" : "changed",
    });
  }
  return out;
}

const TRANSITIONS: Record<AiDraftStatus, AiDraftStatus[]> = {
  draft: ["in_review", "rejected"],
  in_review: ["approved", "rejected", "draft"],
  approved: ["applied"],
  rejected: [],
  applied: ["undone"],
  undone: [],
};
/** Transition guard: no commitment, sending or approval before an
 * authorised person acts; the approver/applier is never the creator. */
export function aiDraftTransitionErrors(input: {
  from: AiDraftStatus; to: AiDraftStatus; actor_id: string; created_by: string;
  can_review: boolean; can_approve: boolean;
}): string[] {
  const errors: string[] = [];
  if (!TRANSITIONS[input.from].includes(input.to)) {
    errors.push(`transition_not_allowed:${input.from}->${input.to}`);
  }
  if (input.to === "in_review" && !input.can_review) errors.push("review_permission_required");
  if ((input.to === "approved" || input.to === "applied" || input.to === "undone") && !input.can_approve) {
    errors.push("approve_permission_required");
  }
  if ((input.to === "approved" || input.to === "applied") && input.actor_id === input.created_by) {
    errors.push("approver_is_creator");
  }
  return errors;
}
