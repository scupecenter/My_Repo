/**
 * Shared contract definitions (engine package H, migrations 9930-9934).
 *
 * One declaration feeds every layer: the API validates with the same rules through the
 * contract registry (contract_schemas / contract_validate), web, mobile and Connect import
 * this package, OpenAPI fragments and database CHECK expressions are generated from the same
 * field list, and enum values exist once. Pure functions only: no framework, no I/O.
 */

export type Locale = 'en' | 'ar';
export type Rag = 'green' | 'amber' | 'red' | 'grey';
/** Platform contract (docs/reference/platform-contracts.md): RAG enum source; the SQL
 * CHECK (9931), contract registry enum (9932) and API schema carry identical values. */
export const RAG_VALUES: readonly Rag[] = ['green', 'amber', 'red', 'grey'];

export type AttachmentStatus = 'quarantined' | 'ready' | 'rejected' | 'expired' | 'legal_hold';
/** Platform contract (docs/reference/platform-contracts.md): attachment status machine
 * values; the attachments CHECK (9934) carries identical values. */
export const ATTACHMENT_STATUSES: readonly AttachmentStatus[] = [
  'quarantined',
  'ready',
  'rejected',
  'expired',
  'legal_hold',
];

export type SearchScopeKind = 'global' | 'list' | 'chat' | 'settings' | 'mobile';
/** Platform contract (docs/reference/platform-contracts.md): search corpus scope kinds;
 * the API engines schema enum carries identical values. */
export const SEARCH_SCOPE_KINDS: readonly SearchScopeKind[] = [
  'global',
  'list',
  'chat',
  'settings',
  'mobile',
];

/** Arabic/English normalisation, the client twin of the database search_norm (migration 0099). */
const DROP = /^[ً-ٰٟـ‌-‏]$/;
const LETTERS: Record<string, string> = {
  'أ': 'ا',
  'إ': 'ا',
  'آ': 'ا',
  'ٱ': 'ا',
  'ى': 'ي',
  'ة': 'ه',
  'ؤ': 'و',
  'ئ': 'ي',
};
const DIGITS = '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹';

export function normalizeSearchText(raw: string): string {
  let out = '';
  for (const cp of raw) {
    if (DROP.test(cp)) continue;
    let c = cp.normalize('NFD').replace(/\p{M}/gu, '');
    const d = c.length === 1 ? DIGITS.indexOf(c) : -1;
    if (d >= 0) c = String(d % 10);
    c = LETTERS[c] ?? c;
    out += c.toLowerCase();
  }
  return out;
}

/** LIKE pattern for a normalised term: wildcards escaped, substring match (ESCAPE '\'). */
export function likePattern(term: string): string {
  return `%${normalizeSearchText(term).replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}

export interface ScoreBand {
  min: number;
  band: string;
  rag: Rag;
}
export const DEFAULT_SCORE_BANDS: readonly ScoreBand[] = [
  { min: 85, band: 'excellent', rag: 'green' },
  { min: 70, band: 'good', rag: 'green' },
  { min: 50, band: 'fair', rag: 'amber' },
  { min: 0, band: 'poor', rag: 'red' },
];

/** The one banding/RAG rule, twin of score_band (migration 9931). */
export function bandFor(total: number | null, bands: readonly ScoreBand[] = DEFAULT_SCORE_BANDS): { band: string | null; rag: Rag } {
  if (total === null) return { band: null, rag: 'grey' };
  const hit = [...bands].filter((b) => b.min <= total).sort((a, b) => b.min - a.min)[0];
  return hit ? { band: hit.band, rag: hit.rag } : { band: null, rag: 'grey' };
}

export interface ScoreFactorDef {
  code: string;
  measure_key: string;
  weight: number;
  good: number;
  bad: number;
  min_sample?: number;
}
export interface ScoreInput {
  code: string;
  value: number | null;
  sample?: number;
}

/** Weighted mean over mapped factors; missing or under-sampled factors are left out and the rest re-weighted. */
export function evaluateScore(
  factors: readonly ScoreFactorDef[],
  inputs: readonly ScoreInput[],
  bands: readonly ScoreBand[] = DEFAULT_SCORE_BANDS,
): { total: number | null; band: string | null; rag: Rag; coverage_pct: number } {
  let used = 0;
  let totalWeight = 0;
  let weighted = 0;
  for (const f of factors) {
    totalWeight += f.weight;
    const input = inputs.find((i) => i.code === f.code);
    if (!input || input.value === null || (input.sample ?? 0) < (f.min_sample ?? 0)) continue;
    const mapped = Math.max(0, Math.min(100, ((input.value - f.bad) * 100) / (f.good - f.bad)));
    used += f.weight;
    weighted += mapped * f.weight;
  }
  const coverage = totalWeight > 0 ? Math.round((used * 10000) / totalWeight) / 100 : 0;
  const total = used > 0 ? Math.round((weighted / used) * 100) / 100 : null;
  return { total, ...bandFor(total, bands), coverage_pct: coverage };
}

export type ContractFieldType = 'string' | 'int' | 'number' | 'bool' | 'array' | 'object';
export interface ContractField {
  name: string;
  type: ContractFieldType;
  required?: boolean;
  enum?: string[];
  min?: number;
  max?: number;
  min_length?: number;
  max_length?: number;
  pattern?: string;
}
export interface ContractSchemaDef {
  fields: ContractField[];
}
export interface FieldError {
  path: string;
  code: string;
  message: string;
}

/** Runtime validator, twin of contract_validate (migration 9932): same errors, same codes. */
export function validateContract(
  schema: ContractSchemaDef,
  payload: Record<string, unknown>,
  strictUnknownFields = true,
): { valid: boolean; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const known = new Set(schema.fields.map((f) => f.name));
  for (const f of schema.fields) {
    const value = payload[f.name];
    if (value === undefined || value === null) {
      if (f.required) errors.push({ path: `/${f.name}`, code: 'required', message: 'This field is required.' });
      continue;
    }
    const typeOk =
      (f.type === 'string' && typeof value === 'string') ||
      (f.type === 'bool' && typeof value === 'boolean') ||
      (f.type === 'array' && Array.isArray(value)) ||
      (f.type === 'object' && typeof value === 'object' && !Array.isArray(value)) ||
      (f.type === 'number' && typeof value === 'number') ||
      (f.type === 'int' && typeof value === 'number' && Number.isInteger(value));
    if (!typeOk) {
      errors.push({ path: `/${f.name}`, code: 'invalid_type', message: `Expected ${f.type}.` });
      continue;
    }
    if (f.enum && !f.enum.includes(String(value))) {
      errors.push({ path: `/${f.name}`, code: 'invalid_enum_value', message: 'Not one of the allowed values.' });
    }
    if (typeof value === 'number' && f.min !== undefined && value < f.min) {
      errors.push({ path: `/${f.name}`, code: 'too_small', message: 'Below the minimum.' });
    }
    if (typeof value === 'number' && f.max !== undefined && value > f.max) {
      errors.push({ path: `/${f.name}`, code: 'too_big', message: 'Above the maximum.' });
    }
    if (typeof value === 'string' && f.min_length !== undefined && value.length < f.min_length) {
      errors.push({ path: `/${f.name}`, code: 'too_small', message: 'Too short.' });
    }
    if (typeof value === 'string' && f.max_length !== undefined && value.length > f.max_length) {
      errors.push({ path: `/${f.name}`, code: 'too_big', message: 'Too long.' });
    }
    if (typeof value === 'string' && f.pattern && !new RegExp(f.pattern).test(value)) {
      errors.push({ path: `/${f.name}`, code: 'invalid_string', message: 'Does not match the required pattern.' });
    }
  }
  if (strictUnknownFields) {
    for (const k of Object.keys(payload)) {
      if (!known.has(k)) errors.push({ path: `/${k}`, code: 'unknown_field', message: 'Unknown field.' });
    }
  }
  return { valid: errors.length === 0, errors };
}

/** Generated artefacts of one schema: OpenAPI fragment, database CHECK, enum lists. */
export function contractArtifacts(key: string, schema: ContractSchemaDef): {
  openapi_fragment: string;
  db_check_sql: string;
  enums: Record<string, string[]>;
} {
  const title = key
    .split(/[._]/)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join(' ');
  const required = schema.fields.filter((f) => f.required).map((f) => f.name);
  let oa = `    ${title}:\n      type: object\n      additionalProperties: false\n`;
  if (required.length) oa += `      required: [${required.join(', ')}]\n`;
  oa += '      properties:\n';
  const checks: string[] = [];
  const enums: Record<string, string[]> = {};
  for (const f of schema.fields) {
    const type =
      f.type === 'int' ? 'integer' : f.type === 'bool' ? 'boolean' : f.type;
    let line = `        ${f.name}: { type: ${type}`;
    if (f.enum) {
      line += `, enum: [${f.enum.join(', ')}]`;
      enums[f.name] = f.enum;
      checks.push(`${f.name} IN (${f.enum.map((e) => `'${e.replace(/'/g, "''")}'`).join(', ')})`);
    }
    if (f.min !== undefined) {
      line += `, minimum: ${f.min}`;
      checks.push(`${f.name} >= ${f.min}`);
    }
    if (f.max !== undefined) {
      line += `, maximum: ${f.max}`;
      checks.push(`${f.name} <= ${f.max}`);
    }
    if (f.min_length !== undefined) line += `, minLength: ${f.min_length}`;
    if (f.max_length !== undefined) line += `, maxLength: ${f.max_length}`;
    if (f.pattern) line += `, pattern: '${f.pattern.replace(/'/g, "''")}'`;
    oa += `${line} }\n`;
  }
  return {
    openapi_fragment: oa,
    db_check_sql: checks.length ? `CHECK (${checks.join(' AND ')})` : '',
    enums,
  };
}

export interface LabelEntry {
  key: string;
  en: string;
  ar: string;
}

/** Label fallback, twin of label_resolve (migration 9933): locale, then English, then the key. */
export function resolveLabel(
  catalogue: ReadonlyMap<string, LabelEntry> | Record<string, LabelEntry>,
  key: string,
  locale: Locale,
): { key: string; locale: Locale; text: string; found: boolean; missing_arabic: boolean } {
  const entry = typeof (catalogue as ReadonlyMap<string, LabelEntry>).get === 'function'
    ? (catalogue as ReadonlyMap<string, LabelEntry>).get(key)
    : (catalogue as Record<string, LabelEntry>)[key];
  if (!entry) return { key, locale, text: key, found: false, missing_arabic: locale === 'ar' };
  return {
    key,
    locale,
    text: locale === 'ar' ? entry.ar.trim() || entry.en : entry.en,
    found: true,
    missing_arabic: entry.ar.trim() === '',
  };
}

/** The one fallback for user-entered bilingual names, twin of label_entity_name. */
export function entityName(nameEn: string | null | undefined, nameAr: string | null | undefined, locale: Locale): string {
  const en = (nameEn ?? '').trim();
  const ar = (nameAr ?? '').trim();
  return locale === 'ar' ? ar || en : en || ar;
}

export interface AttachmentProfileDef {
  key: string;
  module: string;
  owner_types: string[];
  mime_types: string[];
  extensions: string[];
  max_bytes: number;
  require_virus_scan: boolean;
  strip_exif: boolean;
  retention_days: number;
  download_audit: boolean;
}

/** Profile check, twin of attachment_register validation (migration 9934). */
export function checkAttachment(
  profile: AttachmentProfileDef,
  file: { owner_type: string; original_name: string; mime_type: string; size_bytes: number },
): FieldError[] {
  const errors: FieldError[] = [];
  const ext = (file.original_name.split('.').pop() ?? '').toLowerCase();
  if (profile.owner_types.length && !profile.owner_types.includes(file.owner_type)) {
    errors.push({ path: '/owner_type', code: 'invalid', message: 'This profile does not accept that owner type.' });
  }
  if (profile.mime_types.length && !profile.mime_types.includes(file.mime_type.toLowerCase())) {
    errors.push({ path: '/mime_type', code: 'invalid', message: 'This profile does not accept that file type.' });
  }
  if (profile.extensions.length && !profile.extensions.includes(ext)) {
    errors.push({ path: '/original_name', code: 'invalid', message: 'This profile does not accept that file extension.' });
  }
  if (file.size_bytes < 0 || file.size_bytes > profile.max_bytes) {
    errors.push({ path: '/size_bytes', code: 'too_big', message: 'The file is larger than this profile allows.' });
  }
  return errors;
}

export { DEFAULT_DISPLAY_NAME, EPM_EXPANSION, SYSTEM_COOKIE_PREFIX, SYSTEM_ENV_PREFIX, SYSTEM_HEADER_PREFIX, SYSTEM_IDENTIFIER, SYSTEM_STORAGE_PREFIX, type SystemIdentifier } from './shared/system-identifier';
