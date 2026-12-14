/**
 * Qualification eligibility for assignment (PMI/PRINCE2 wave, PLC-078
 * relations + PLC-099 rescheduling anchors). Skills matching already read
 * the Competencies register (8616) and showed expiry, but nothing stopped
 * an expired qualification being requested, committed or reassigned onto
 * critical work. One owner: this allocation carrier. A skill is critical
 * only when the stored pmo.allocation setting names it; the guard is off
 * by default, and the database doors enforce the same verdict.
 */
export type QualificationLevel = "Awareness" | "Practitioner" | "Advanced" | "Trainer";
export interface QualificationSettings {
  qualification_guard_enabled: boolean;
  /** Warn-only: verdicts/warnings are computed and surfaced, never refused. */
  qualification_warn_only: boolean;
  critical_skill_codes: string[];
  qualification_warn_days: number;
  /** Minimum level per skill code; a holder below it is not eligible. */
  qualification_min_levels: Record<string, QualificationLevel>;
  /** Skills whose holder must carry a certificate/proof reference, distinct
   * from level and expiry; no expiry date is then never silently permanent. */
  qualification_proof_required_skills: string[];
}
export const QUALIFICATION_SETTINGS: QualificationSettings = {
  qualification_guard_enabled: false,
  qualification_warn_only: false,
  critical_skill_codes: [],
  qualification_warn_days: 30,
  qualification_min_levels: {},
  qualification_proof_required_skills: [],
};
export interface CompetencyRow {
  competency: string | null;
  level: string | null;
  assessed_date: string | null;
  expiry_date: string | null;
  expired?: boolean;
  /** Certificate/proof reference on the register row, distinct from level. */
  certificate_no?: string | null;
  proof_ref?: string | null;
}
export interface QualificationExemption {
  id?: string;
  person_id?: string | null;
  skill_code: string;
  authority: string;
  reason: string;
  valid_from: string;
  valid_until: string;
  approved_by?: string | null;
}
export interface Eligibility {
  skill_code: string;
  critical: boolean;
  eligible: boolean;
  status: "eligible" | "expiring_soon" | "expired" | "missing" | "not_critical" | "guard_off"
    | "below_min_level" | "proof_missing" | "proof_no_expiry" | "exempt";
  valid_until: string | null;
  errors: string[];
  warnings: string[];
  warn_only: boolean;
  min_level: QualificationLevel | null;
  proof_required: boolean;
  exemption: QualificationExemption | null;
}
const day = (s: string | null | undefined): string | null =>
  s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;

const LEVEL_RANK: Record<string, number> = { Awareness: 1, Practitioner: 2, Advanced: 3, Trainer: 4 };

/** Eligibility of one person for one skill over a dated span. Critical
 * work needs a direct competency valid through the span end, at or above
 * the stored minimum level for the skill, and — where the stored setting
 * requires certificate/proof for the skill — a proof reference with a
 * recorded expiry (no expiry is never silently permanent there). An
 * approved, in-date exemption (authority, reason, duration, audited in
 * the database door) makes the holder eligible as "exempt", never silent.
 * Warn-only mode computes the same verdict but eligible stays true and
 * the refusals move to warnings, so assignment warns instead of blocking.
 * Expiring inside the warn window after the span is eligible with a named
 * warning status, never silent. */
export function qualificationEligibility(input: {
  skill_code: string;
  competencies: CompetencyRow[];
  start_date: string;
  end_date: string;
  settings?: Partial<QualificationSettings>;
  exemption?: QualificationExemption | null;
}): Eligibility {
  const cfg = { ...QUALIFICATION_SETTINGS, ...(input.settings ?? {}) };
  const skill = input.skill_code.toLowerCase();
  const critical = cfg.critical_skill_codes.map((c) => c.toLowerCase()).includes(skill);
  const minLevel = cfg.qualification_min_levels[skill]
    ?? cfg.qualification_min_levels[input.skill_code] ?? null;
  const proofRequired = cfg.qualification_proof_required_skills
    .map((c) => c.toLowerCase()).includes(skill);
  const warnOnly = cfg.qualification_warn_only === true;
  const base = { skill_code: input.skill_code, critical, warn_only: warnOnly,
    min_level: minLevel, proof_required: proofRequired, exemption: null as QualificationExemption | null };
  const direct = input.competencies.filter(
    (c) => (c.competency ?? "").toLowerCase() === skill);
  const hasProof = (c: CompetencyRow) =>
    Boolean((c.certificate_no ?? "").trim() || (c.proof_ref ?? "").trim());
  const levelOk = (c: CompetencyRow) =>
    !minLevel || (LEVEL_RANK[c.level ?? ""] ?? 0) >= LEVEL_RANK[minLevel];
  const covering = direct.filter((c) => {
    const exp = day(c.expiry_date);
    if (!levelOk(c)) return false;
    if (proofRequired && !hasProof(c)) return false;
    if (proofRequired && exp === null) return false;
    return exp === null || exp >= input.end_date;
  });
  const validUntil = covering
    .map((c) => day(c.expiry_date))
    .sort((a, b) => (a === null ? 1 : b === null ? -1 : a < b ? -1 : 1))
    .at(-1) ?? null;
  if (!cfg.qualification_guard_enabled) {
    return { ...base, eligible: true, status: "guard_off", valid_until: validUntil, errors: [], warnings: [] };
  }
  if (!critical) {
    return { ...base, eligible: true, status: "not_critical", valid_until: validUntil, errors: [], warnings: [] };
  }
  const ex = input.exemption ?? null;
  if (ex && ex.skill_code.toLowerCase() === skill
      && day(ex.valid_from) !== null && day(ex.valid_until) !== null
      && (day(ex.valid_from) as string) <= input.start_date
      && (day(ex.valid_until) as string) >= input.end_date
      && ex.authority.trim() && ex.reason.trim()) {
    return { ...base, eligible: true, status: "exempt", valid_until: validUntil,
      errors: [], warnings: [`qualification_exempt:${input.skill_code}:${ex.valid_until}`], exemption: ex };
  }
  const refuse = (status: Eligibility["status"], code: string, until: string | null): Eligibility =>
    warnOnly
      ? { ...base, eligible: true, status, valid_until: until, errors: [], warnings: [code] }
      : { ...base, eligible: false, status, valid_until: until, errors: [code], warnings: [] };
  if (!direct.length) {
    return refuse("missing", `qualification_missing:${input.skill_code}`, null);
  }
  if (!covering.length) {
    const dated = direct.filter((c) => { const e = day(c.expiry_date); return e !== null && e >= input.end_date; });
    if (dated.length && dated.every((c) => !levelOk(c))) {
      return refuse("below_min_level", `qualification_below_min_level:${input.skill_code}:${minLevel}`, validUntil);
    }
    if (proofRequired && dated.length && dated.every((c) => levelOk(c) && !hasProof(c))) {
      return refuse("proof_missing", `qualification_proof_missing:${input.skill_code}`, validUntil);
    }
    if (proofRequired && direct.some((c) => levelOk(c) && hasProof(c) && day(c.expiry_date) === null)) {
      return refuse("proof_no_expiry", `qualification_proof_no_expiry:${input.skill_code}`, null);
    }
    const latest = direct.map((c) => day(c.expiry_date)).filter(Boolean).sort().at(-1) ?? null;
    return refuse("expired", `qualification_expired:${input.skill_code}`, latest);
  }
  const warnUntil = new Date(Date.parse(`${input.end_date}T00:00:00Z`) + cfg.qualification_warn_days * 86_400_000)
    .toISOString().slice(0, 10);
  const soon = validUntil !== null && validUntil <= warnUntil;
  return { ...base, eligible: true,
    status: soon ? "expiring_soon" : "eligible", valid_until: validUntil, errors: [],
    warnings: soon ? [`qualification_expiring_soon:${input.skill_code}:${validUntil}`] : [] };
}

export interface AlternativeCandidate {
  person_id: string | null;
  person_name: string | null;
  level: string | null;
  valid_until: string | null;
  certificate_no?: string | null;
  proof_ref?: string | null;
}

/** Eligible alternatives for a critical skill: other holders whose
 * qualification is valid through the span end (no expiry recorded counts
 * as valid), best level first, then longest validity. An expired holder
 * never appears as an alternative. */
export function eligibleAlternatives(input: {
  candidates: AlternativeCandidate[];
  exclude_person_id?: string | null;
  end_date: string;
  limit?: number;
  min_level?: QualificationLevel | null;
  proof_required?: boolean;
}): AlternativeCandidate[] {
  return input.candidates
    .filter((c) => !input.exclude_person_id || c.person_id !== input.exclude_person_id)
    .filter((c) => !input.min_level
      || (LEVEL_RANK[c.level ?? ""] ?? 0) >= LEVEL_RANK[input.min_level])
    .filter((c) => !input.proof_required
      || Boolean((c.certificate_no ?? "").trim() || (c.proof_ref ?? "").trim()))
    .filter((c) => {
      const exp = day(c.valid_until);
      if (input.proof_required && exp === null) return false;
      return exp === null || exp >= input.end_date;
    })
    .sort((a, b) =>
      (LEVEL_RANK[b.level ?? ""] ?? 0) - (LEVEL_RANK[a.level ?? ""] ?? 0) ||
      String(b.valid_until ?? "9999-12-31").localeCompare(String(a.valid_until ?? "9999-12-31")) ||
      String(a.person_name ?? "").localeCompare(String(b.person_name ?? "")))
    .slice(0, input.limit ?? 10);
}

/** Pre-expiry warning: eligible today, but the qualification ends inside
 * the warn window after the span end, so renewal is due before it lapses. */
export function expiryWarning(v: Eligibility): boolean {
  return v.eligible && v.status === "expiring_soon";
}

/** Pre-assignment warning: any non-clean verdict the assigner must see
 * before committing (warn-only refusals, expiry, exemption). */
export function preAssignmentWarning(v: Eligibility): boolean {
  return v.warnings.length > 0 || v.status === "expiring_soon" || v.status === "exempt";
}
