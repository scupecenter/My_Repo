/**
 * Qualification eligibility for assignment (PMI/PRINCE2 wave, PLC-078
 * relations + PLC-099 rescheduling anchors). Skills matching already read
 * the Competencies register (8616) and showed expiry, but nothing stopped
 * an expired qualification being requested, committed or reassigned onto
 * critical work. One owner: this allocation carrier. A skill is critical
 * only when the stored pmo.allocation setting names it; the guard is off
 * by default, and the database doors enforce the same verdict.
 */
export interface QualificationSettings {
  qualification_guard_enabled: boolean;
  critical_skill_codes: string[];
  qualification_warn_days: number;
}
export const QUALIFICATION_SETTINGS: QualificationSettings = {
  qualification_guard_enabled: false,
  critical_skill_codes: [],
  qualification_warn_days: 30,
};
export interface CompetencyRow {
  competency: string | null;
  level: string | null;
  assessed_date: string | null;
  expiry_date: string | null;
  expired?: boolean;
}
export interface Eligibility {
  skill_code: string;
  critical: boolean;
  eligible: boolean;
  status: "eligible" | "expiring_soon" | "expired" | "missing" | "not_critical" | "guard_off";
  valid_until: string | null;
  errors: string[];
}
const day = (s: string | null | undefined): string | null =>
  s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;

/** Eligibility of one person for one skill over a dated span. Critical
 * work needs a direct competency valid through the span end (no expiry
 * date means no expiry recorded); expiring inside the warn window after
 * the span is eligible with a named warning status, never silent. */
export function qualificationEligibility(input: {
  skill_code: string;
  competencies: CompetencyRow[];
  start_date: string;
  end_date: string;
  settings?: Partial<QualificationSettings>;
}): Eligibility {
  const cfg = { ...QUALIFICATION_SETTINGS, ...(input.settings ?? {}) };
  const critical = cfg.critical_skill_codes.map((c) => c.toLowerCase()).includes(input.skill_code.toLowerCase());
  const direct = input.competencies.filter(
    (c) => (c.competency ?? "").toLowerCase() === input.skill_code.toLowerCase());
  const covering = direct.filter((c) => {
    const exp = day(c.expiry_date);
    return exp === null || exp >= input.end_date;
  });
  const validUntil = covering
    .map((c) => day(c.expiry_date))
    .sort((a, b) => (a === null ? 1 : b === null ? -1 : a < b ? -1 : 1))
    .at(-1) ?? null;
  if (!cfg.qualification_guard_enabled) {
    return { skill_code: input.skill_code, critical, eligible: true, status: "guard_off", valid_until: validUntil, errors: [] };
  }
  if (!critical) {
    return { skill_code: input.skill_code, critical, eligible: true, status: "not_critical", valid_until: validUntil, errors: [] };
  }
  if (!direct.length) {
    return { skill_code: input.skill_code, critical, eligible: false, status: "missing", valid_until: null,
      errors: [`qualification_missing:${input.skill_code}`] };
  }
  if (!covering.length) {
    const latest = direct.map((c) => day(c.expiry_date)).filter(Boolean).sort().at(-1) ?? null;
    return { skill_code: input.skill_code, critical, eligible: false, status: "expired", valid_until: latest,
      errors: [`qualification_expired:${input.skill_code}`] };
  }
  const warnUntil = new Date(Date.parse(`${input.end_date}T00:00:00Z`) + cfg.qualification_warn_days * 86_400_000)
    .toISOString().slice(0, 10);
  const soon = validUntil !== null && validUntil <= warnUntil;
  return { skill_code: input.skill_code, critical, eligible: true,
    status: soon ? "expiring_soon" : "eligible", valid_until: validUntil, errors: [] };
}

export interface AlternativeCandidate {
  person_id: string | null;
  person_name: string | null;
  level: string | null;
  valid_until: string | null;
}
const LEVEL_RANK: Record<string, number> = { Awareness: 1, Practitioner: 2, Advanced: 3, Trainer: 4 };

/** Eligible alternatives for a critical skill: other holders whose
 * qualification is valid through the span end (no expiry recorded counts
 * as valid), best level first, then longest validity. An expired holder
 * never appears as an alternative. */
export function eligibleAlternatives(input: {
  candidates: AlternativeCandidate[];
  exclude_person_id?: string | null;
  end_date: string;
  limit?: number;
}): AlternativeCandidate[] {
  return input.candidates
    .filter((c) => !input.exclude_person_id || c.person_id !== input.exclude_person_id)
    .filter((c) => {
      const exp = day(c.valid_until);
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
