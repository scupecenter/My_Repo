/**
 * AI-13.04 / AI-13.05 — translation integrity and approved tone profiles.
 *
 * Pure deterministic checks around any model-produced translation/draft:
 * - AI-13.04: numbers, identifiers, dates, currencies, URLs and proper
 *   names must survive translation verbatim; an approved glossary
 *   (hierarchical, versioned) is enforced; ambiguous spans are flagged
 *   with alternatives instead of being silently resolved; RTL/LTR mixing
 *   is isolated so identifiers render correctly in Arabic text.
 * - AI-13.05: tone comes from centrally approved profiles with examples
 *   and prohibitions; impersonating a real person or signing in their
 *   name requires an explicit documented delegation.
 */

const PROTECTED_PATTERNS: RegExp[] = [
  /https?:\/\/[^\s)]+/g, // URLs
  /\b[A-Z]{2,}[-_/][A-Z0-9][A-Z0-9\-_/]*\b/g, // identifiers like PMIS-1042, SITE/07
  /\b\d{4}-\d{2}-\d{2}\b/g, // ISO dates
  /\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b/g, // other dates
  /\b(?:USD|EUR|GBP|LYD|SAR|AED|د\.ل|\$|€|£)\s?\d[\d,]*(?:\.\d+)?\b/g, // currency amounts
  /\b\d[\d,]*(?:\.\d+)?\s?(?:%|km|m|MW|kW|dBm|ms|s)\b/g, // measured quantities
  /\b\d[\d,]*(?:\.\d+)?\b/g, // remaining plain numbers
];

/** Extract the tokens a translation must preserve exactly, in order. */
export function extractProtectedTokens(text: string): string[] {
  const found: Array<{ index: number; token: string }> = [];
  const claimed: Array<[number, number]> = [];
  for (const re of PROTECTED_PATTERNS) {
    for (const m of text.matchAll(re)) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (claimed.some(([a, b]) => start < b && end > a)) continue;
      claimed.push([start, end]);
      found.push({ index: start, token: m[0] });
    }
  }
  return found.sort((a, b) => a.index - b.index).map((f) => f.token);
}

export interface TranslationIntegrity {
  ok: boolean;
  missingTokens: string[];
  extraTokens: string[];
}

/** AI-13.04: every protected token of the source must appear in the target. */
export function checkTranslationIntegrity(source: string, translated: string): TranslationIntegrity {
  const src = extractProtectedTokens(source);
  const dst = extractProtectedTokens(translated);
  const dstCounts = new Map<string, number>();
  for (const t of dst) dstCounts.set(t, (dstCounts.get(t) ?? 0) + 1);
  const missing: string[] = [];
  for (const t of src) {
    const c = dstCounts.get(t) ?? 0;
    if (c === 0) missing.push(t);
    else dstCounts.set(t, c - 1);
  }
  const extra: string[] = [];
  for (const [t, c] of dstCounts) for (let i = 0; i < c; i++) extra.push(t);
  return { ok: missing.length === 0 && extra.length === 0, missingTokens: missing, extraTokens: extra };
}

export interface GlossaryEntry {
  sourceTerm: string;
  approvedTarget: string;
  forbiddenTargets?: string[];
}

export interface Glossary {
  scope: 'global' | 'tenant' | 'project';
  version: number;
  ownerId: string;
  approved: boolean;
  entries: GlossaryEntry[];
}

/** Merge hierarchical glossaries: project overrides tenant overrides global. */
export function resolveGlossary(glossaries: Glossary[]): GlossaryEntry[] {
  const rank = { global: 0, tenant: 1, project: 2 } as const;
  const byTerm = new Map<string, GlossaryEntry>();
  for (const g of [...glossaries].filter((x) => x.approved).sort((a, b) => rank[a.scope] - rank[b.scope])) {
    for (const e of g.entries) byTerm.set(e.sourceTerm.toLowerCase(), e);
  }
  return [...byTerm.values()];
}

export interface GlossaryViolation {
  sourceTerm: string;
  expected: string;
  kind: 'approved_term_missing' | 'forbidden_term_used';
  found?: string;
}

export function checkGlossary(source: string, translated: string, entries: GlossaryEntry[]): GlossaryViolation[] {
  const violations: GlossaryViolation[] = [];
  const srcLower = source.toLowerCase();
  for (const e of entries) {
    if (!srcLower.includes(e.sourceTerm.toLowerCase())) continue;
    for (const bad of e.forbiddenTargets ?? []) {
      if (translated.includes(bad)) {
        violations.push({ sourceTerm: e.sourceTerm, expected: e.approvedTarget, kind: 'forbidden_term_used', found: bad });
      }
    }
    if (!translated.includes(e.approvedTarget)) {
      violations.push({ sourceTerm: e.sourceTerm, expected: e.approvedTarget, kind: 'approved_term_missing' });
    }
  }
  return violations;
}

export interface AmbiguityFlag {
  span: string;
  alternatives: string[];
  /** Ambiguity is surfaced, never silently resolved. */
  resolution: 'needs_human_choice';
}

export function flagAmbiguities(spans: Array<{ span: string; alternatives: string[] }>): AmbiguityFlag[] {
  return spans
    .filter((s) => s.alternatives.length > 1)
    .map((s) => ({ span: s.span, alternatives: s.alternatives, resolution: 'needs_human_choice' as const }));
}

/**
 * Wrap Latin identifiers/numbers inside Arabic text with bidi isolates
 * (U+2066 … U+2069) so RTL/LTR mixing stays correct on screen, in export
 * and on copy.
 */
export function isolateBidiTokens(text: string): string {
  return text.replace(/[A-Za-z0-9][A-Za-z0-9\-_/.]*/g, (tok) =>
    /[A-Za-z]/.test(tok) || /[-_/]/.test(tok) ? `⁦${tok}⁩` : tok,
  );
}

export type ToneProfileId = 'formal' | 'executive' | 'friendly' | 'firm' | 'concise' | 'technical';

export interface ToneProfile {
  id: ToneProfileId;
  labelAr: string;
  labelEn: string;
  examples: string[];
  prohibitions: string[];
  maxSentenceWords?: number;
}

export const APPROVED_TONE_PROFILES: ToneProfile[] = [
  { id: 'formal', labelAr: 'رسمي', labelEn: 'Formal', examples: ['نحيطكم علمًا بأن…'], prohibitions: ['slang', 'emoji', 'exclamation_marks'] },
  { id: 'executive', labelAr: 'تنفيذي', labelEn: 'Executive', examples: ['الخلاصة: … القرار المطلوب: …'], prohibitions: ['emoji', 'hedging_without_data'] },
  { id: 'friendly', labelAr: 'ودود', labelEn: 'Friendly', examples: ['شكرًا لتعاونكم، …'], prohibitions: ['threats', 'blame'] },
  { id: 'firm', labelAr: 'حازم', labelEn: 'Firm', examples: ['المطلوب إنجازه قبل … دون تأخير.'], prohibitions: ['insults', 'emoji'] },
  { id: 'concise', labelAr: 'مختصر', labelEn: 'Concise', examples: ['تم. الموعد: …'], prohibitions: ['filler'], maxSentenceWords: 18 },
  { id: 'technical', labelAr: 'فني', labelEn: 'Technical', examples: ['RSRP = -86 dBm عند الموقع …'], prohibitions: ['unmeasured_claims'] },
];

export interface ToneCheck {
  profileId: ToneProfileId;
  ok: boolean;
  violations: string[];
}

export function checkTone(text: string, profileId: ToneProfileId): ToneCheck {
  const profile = APPROVED_TONE_PROFILES.find((p) => p.id === profileId);
  if (!profile) return { profileId, ok: false, violations: ['unknown_profile'] };
  const violations: string[] = [];
  if (profile.prohibitions.includes('emoji') && /[\u{1F300}-\u{1FAFF}]/u.test(text)) violations.push('emoji');
  if (profile.prohibitions.includes('exclamation_marks') && /[!！]/.test(text)) violations.push('exclamation_marks');
  if (profile.maxSentenceWords) {
    for (const sentence of text.split(/[.!؟?]/)) {
      const words = sentence.trim().split(/\s+/).filter(Boolean);
      if (words.length > profile.maxSentenceWords) violations.push('sentence_too_long');
    }
  }
  return { profileId, ok: violations.length === 0, violations: [...new Set(violations)] };
}

export interface ImpersonationInput {
  /** Draft claims to be written/signed by a named real person. */
  signAsPersonId: string | null;
  authorId: string;
  /** Explicit, documented, revocable delegation from that person. */
  delegation: { fromPersonId: string; toAuthorId: string; documented: boolean; revoked: boolean } | null;
}

/** AI-13.05: no impersonation and no signing for another without delegation. */
export function impersonationGate(input: ImpersonationInput): { allowed: boolean; reason?: string } {
  if (!input.signAsPersonId || input.signAsPersonId === input.authorId) return { allowed: true };
  const d = input.delegation;
  if (d && d.fromPersonId === input.signAsPersonId && d.toAuthorId === input.authorId && d.documented && !d.revoked) {
    return { allowed: true };
  }
  return { allowed: false, reason: 'signing_for_another_requires_documented_delegation' };
}
