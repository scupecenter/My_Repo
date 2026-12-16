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
type QualificationMode = "off" | "warn" | "block";
interface CriticalSkillRequirement {
  skill_code: string;
  min_level: QualificationLevel | null;
  mandatory_certificate: boolean;
  certificate_code: string | null;
  require_evidence: boolean;
  require_expiry: boolean;
}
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
  /** off/warn/block view of guard+warn_only; kept in sync by settings doors. */
  qualification_mode: QualificationMode;
  /** Per-skill requirement view of min_levels/proof/certificate codes. */
  critical_skill_requirements: CriticalSkillRequirement[];
  /** Exact mandatory certificate code per skill, distinct from any proof. */
  qualification_certificate_codes: Record<string, string>;
  qualification_waiver_enabled: boolean;
  qualification_waiver_max_days: number;
  qualification_notify_enabled: boolean;
}
const QUALIFICATION_SETTINGS: QualificationSettings = {
  qualification_guard_enabled: false,
  qualification_warn_only: false,
  critical_skill_codes: [],
  qualification_warn_days: 30,
  qualification_min_levels: {},
  qualification_proof_required_skills: [],
  qualification_mode: "off",
  critical_skill_requirements: [],
  qualification_certificate_codes: {},
  qualification_waiver_enabled: true,
  qualification_waiver_max_days: 366,
  qualification_notify_enabled: false,
};
/** One effective settings view from either stored shape: guard+warn_only
 * (off/warn/block) and min_levels/proof/certificate maps are the same
 * requirement as critical_skill_requirements; neither shape is dropped. */
export function effectiveQualificationSettings(
  input?: Partial<QualificationSettings> | null,
): QualificationSettings {
  const cfg = { ...QUALIFICATION_SETTINGS, ...(input ?? {}) };
  const mode: QualificationMode = input?.qualification_mode
    ?? (!cfg.qualification_guard_enabled ? "off" : cfg.qualification_warn_only ? "warn" : "block");
  const reqs = new Map<string, CriticalSkillRequirement>();
  const put = (r: Partial<CriticalSkillRequirement> & { skill_code: string }) => {
    const code = r.skill_code.toLowerCase();
    const cur = reqs.get(code) ?? { skill_code: code, min_level: null,
      mandatory_certificate: false, certificate_code: null, require_evidence: false, require_expiry: false };
    reqs.set(code, { ...cur, ...r, skill_code: code,
      min_level: r.min_level ?? cur.min_level,
      mandatory_certificate: Boolean(cur.mandatory_certificate || r.mandatory_certificate || r.certificate_code),
      certificate_code: r.certificate_code?.toLowerCase() ?? cur.certificate_code,
      require_evidence: Boolean(cur.require_evidence || r.require_evidence || r.mandatory_certificate || r.certificate_code),
      require_expiry: Boolean(cur.require_expiry || r.require_expiry || r.mandatory_certificate || r.certificate_code) });
  };
  for (const r of cfg.critical_skill_requirements ?? []) put(r);
  for (const [code, lvl] of Object.entries(cfg.qualification_min_levels ?? {})) put({ skill_code: code, min_level: lvl });
  for (const code of cfg.qualification_proof_required_skills ?? []) put({ skill_code: code, mandatory_certificate: true });
  for (const [code, cert] of Object.entries(cfg.qualification_certificate_codes ?? {})) put({ skill_code: code, certificate_code: cert });
  const requirements = [...reqs.values()].sort((a, b) => a.skill_code.localeCompare(b.skill_code));
  const codes = [...new Set([...(cfg.critical_skill_codes ?? []).map((c) => c.toLowerCase()),
    ...requirements.map((r) => r.skill_code)])].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
  return { ...cfg, qualification_mode: mode,
    qualification_guard_enabled: mode !== "off", qualification_warn_only: mode === "warn",
    critical_skill_codes: codes, critical_skill_requirements: requirements,
    qualification_min_levels: Object.fromEntries(requirements.filter((r) => r.min_level).map((r) => [r.skill_code, r.min_level as QualificationLevel])),
    qualification_proof_required_skills: requirements.filter((r) => r.mandatory_certificate).map((r) => r.skill_code),
    qualification_certificate_codes: Object.fromEntries(requirements.filter((r) => r.certificate_code).map((r) => [r.skill_code, r.certificate_code as string])) };
}
export interface CompetencyRow {
  competency: string | null;
  level: string | null;
  assessed_date: string | null;
  expiry_date: string | null;
  expired?: boolean;
  /** Certificate/proof reference on the register row, distinct from level. */
  certificate_no?: string | null;
  proof_ref?: string | null;
  certificate_code?: string | null;
  certificate_name?: string | null;
  evidence_ref?: string | null;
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
  status?: string | null;
  revoked_at?: string | null;
}
export interface Eligibility {
  skill_code: string;
  critical: boolean;
  eligible: boolean;
  status: "eligible" | "expiring_soon" | "expired" | "missing" | "not_critical" | "guard_off"
    | "below_min_level" | "proof_missing" | "proof_no_expiry" | "exempt"
    | "certificate_missing" | "evidence_missing" | "expiry_missing" | "waived";
  valid_until: string | null;
  errors: string[];
  warnings: string[];
  warn_only: boolean;
  min_level: QualificationLevel | null;
  proof_required: boolean;
  exemption: QualificationExemption | null;
  mode: QualificationMode;
  blocked: boolean;
  warning: boolean;
  level: string | null;
  certificate_code: string | null;
  evidence_ref: string | null;
  waiver: QualificationExemption | null;
  requirement: CriticalSkillRequirement | null;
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
  waiver?: QualificationExemption | null;
}): Eligibility {
  const cfg = effectiveQualificationSettings(input.settings);
  const skill = input.skill_code.toLowerCase();
  const critical = cfg.critical_skill_codes.map((c) => c.toLowerCase()).includes(skill);
  const minLevel = cfg.qualification_min_levels[skill]
    ?? cfg.qualification_min_levels[input.skill_code] ?? null;
  const requirement = cfg.critical_skill_requirements.find((r) => r.skill_code === skill) ?? null;
  const proofRequired = Boolean(requirement?.mandatory_certificate);
  const warnOnly = cfg.qualification_mode === "warn";
  const base = { skill_code: input.skill_code, critical, warn_only: warnOnly,
    min_level: minLevel, proof_required: proofRequired, exemption: null as QualificationExemption | null,
    mode: cfg.qualification_mode, blocked: false, warning: false,
    level: null as string | null, certificate_code: requirement?.certificate_code ?? null,
    evidence_ref: null as string | null, waiver: null as QualificationExemption | null, requirement };
  const direct = input.competencies.filter(
    (c) => (c.competency ?? "").toLowerCase() === skill);
  const certOf = (c: CompetencyRow) => (c.certificate_code ?? c.certificate_no ?? "").trim().toLowerCase() || null;
  const evidenceOf = (c: CompetencyRow) => (c.evidence_ref ?? c.proof_ref ?? c.certificate_no ?? "").trim() || null;
  const hasProof = (c: CompetencyRow) => Boolean(certOf(c) || evidenceOf(c) || (c.certificate_name ?? "").trim());
  const certOk = (c: CompetencyRow) => !requirement?.certificate_code || certOf(c) === requirement.certificate_code;
  const evidenceOk = (c: CompetencyRow) => !requirement?.require_evidence || Boolean(evidenceOf(c));
  const levelOk = (c: CompetencyRow) =>
    !minLevel || (LEVEL_RANK[c.level ?? ""] ?? 0) >= (LEVEL_RANK[minLevel] ?? 0);
  const covering = direct.filter((c) => {
    const exp = day(c.expiry_date);
    if (!levelOk(c)) return false;
    if (proofRequired && !hasProof(c)) return false;
    if (!certOk(c) || !evidenceOk(c)) return false;
    if ((proofRequired || requirement?.require_expiry) && exp === null) return false;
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
  const ex = input.exemption ?? input.waiver ?? null;
  if (cfg.qualification_waiver_enabled && ex && ex.skill_code.toLowerCase() === skill
      && !ex.revoked_at && ex.status !== "revoked"
      && day(ex.valid_from) !== null && day(ex.valid_until) !== null
      && (day(ex.valid_from) as string) <= input.start_date
      && (day(ex.valid_until) as string) >= input.end_date
      && ex.authority.trim() && ex.reason.trim()) {
    return { ...base, eligible: true, status: "exempt", valid_until: validUntil, warning: true,
      errors: [], warnings: [`qualification_exempt:${input.skill_code}:${ex.valid_until}`], exemption: ex, waiver: ex };
  }
  const refuse = (status: Eligibility["status"], code: string, until: string | null): Eligibility =>
    warnOnly
      ? { ...base, eligible: true, status, valid_until: until, warning: true, errors: [], warnings: [code] }
      : { ...base, eligible: false, status, valid_until: until, blocked: true, errors: [code], warnings: [] };
  if (!direct.length) {
    return refuse("missing", `qualification_missing:${input.skill_code}`, null);
  }
  if (!covering.length) {
    const dated = direct.filter((c) => { const e = day(c.expiry_date); return e !== null && e >= input.end_date; });
    if (minLevel && direct.every((c) => !levelOk(c))) {
      return refuse("below_min_level", `qualification_below_min_level:${input.skill_code}:${minLevel}`, validUntil);
    }
    if (requirement?.certificate_code && dated.length && dated.every((c) => levelOk(c) && !certOk(c))) {
      return refuse("certificate_missing", `qualification_certificate_missing:${input.skill_code}:${requirement.certificate_code}`, validUntil);
    }
    if (proofRequired && dated.length && dated.every((c) => levelOk(c) && !hasProof(c))) {
      return refuse("proof_missing", `qualification_proof_missing:${input.skill_code}`, validUntil);
    }
    if (requirement?.require_evidence && dated.length && dated.every((c) => levelOk(c) && certOk(c) && !evidenceOk(c))) {
      return refuse("evidence_missing", `qualification_evidence_missing:${input.skill_code}`, validUntil);
    }
    if ((proofRequired || requirement?.require_expiry) && direct.some((c) => levelOk(c) && certOk(c) && evidenceOk(c) && day(c.expiry_date) === null)) {
      return refuse(proofRequired ? "proof_no_expiry" : "expiry_missing",
        `qualification_${proofRequired ? "proof_no_expiry" : "expiry_missing"}:${input.skill_code}`, null);
    }
    const latest = direct.map((c) => day(c.expiry_date)).filter(Boolean).sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).at(-1) ?? null;
    return refuse("expired", `qualification_expired:${input.skill_code}`, latest);
  }
  const warnUntil = new Date(Date.parse(`${input.end_date}T00:00:00Z`) + cfg.qualification_warn_days * 86_400_000)
    .toISOString().slice(0, 10);
  const soon = validUntil !== null && validUntil <= warnUntil;
  const best = [...covering].sort((a, b) => (LEVEL_RANK[b.level ?? ""] ?? 0) - (LEVEL_RANK[a.level ?? ""] ?? 0))[0];
  return { ...base, eligible: true, warning: soon, level: best?.level ?? null,
    certificate_code: best ? certOf(best) : base.certificate_code,
    evidence_ref: best ? evidenceOf(best) : null,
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
  certificate_code?: string | null;
  evidence_ref?: string | null;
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
  certificate_code?: string | null;
  require_evidence?: boolean;
  require_expiry?: boolean;
}): AlternativeCandidate[] {
  return input.candidates
    .filter((c) => !input.exclude_person_id || c.person_id !== input.exclude_person_id)
    .filter((c) => !input.min_level
      || (LEVEL_RANK[c.level ?? ""] ?? 0) >= (LEVEL_RANK[input.min_level] ?? 0))
    .filter((c) => !input.proof_required
      || Boolean((c.certificate_code ?? c.certificate_no ?? "").trim() || (c.evidence_ref ?? c.proof_ref ?? "").trim()))
    .filter((c) => !input.certificate_code
      || (c.certificate_code ?? c.certificate_no ?? "").trim().toLowerCase() === input.certificate_code.toLowerCase())
    .filter((c) => !input.require_evidence
      || Boolean((c.evidence_ref ?? c.proof_ref ?? c.certificate_no ?? "").trim()))
    .filter((c) => {
      const exp = day(c.valid_until);
      if ((input.proof_required || input.require_expiry) && exp === null) return false;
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
  return v.warning || v.warnings.length > 0 || v.status === "expiring_soon" || v.status === "exempt" || v.status === "waived";
}
