/**
 * Item 14: dates a form can work out from other dates. Pure helpers, no network. A derived value only fills a field that is empty or still carries an earlier
 * derived value; once the person types in the field it is theirs and is never replaced. The server is never told: the value is saved like any typed date.
 */
export type DerivedCfg = { warranty_end: boolean; equipment_next_due: boolean; equipment_interval_months: number; template_tokens: boolean };
export const DERIVED_OFF: DerivedCfg = { warranty_end: false, equipment_next_due: false, equipment_interval_months: 12, template_tokens: false };

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n: number) => String(n).padStart(2, '0');
const fmt = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parse = (s: unknown): Date | null => {
  if (typeof s !== 'string' || !ISO.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || fmt(d) !== s ? null : d;
};

/** Adds whole months; a day that does not exist in the target month ends on that month's last day (31 Jan + 1 month = 28 or 29 Feb). */
export function addMonths(iso: string, months: number): string | null {
  const d = parse(iso);
  if (!d || !Number.isInteger(months) || months < 0 || months > 1200) return null;
  const day = d.getUTCDate();
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return fmt(t);
}

export function addDays(iso: string, days: number): string | null {
  const d = parse(iso);
  if (!d || !Number.isInteger(days) || Math.abs(days) > 36500) return null;
  d.setUTCDate(d.getUTCDate() + days);
  return fmt(d);
}

type Data = Record<string, unknown>;
export type Derivation = { target: string; value: string; from: string[] };

/** The values the rules of `registerKey` would put in `data`. Only registers and fields named here are touched. */
export function derive(registerKey: string, data: Data, cfg: DerivedCfg): Derivation[] {
  if (registerKey === 'warranty_dlp' && cfg.warranty_end) {
    const months = typeof data.months === 'number' ? data.months : Number(data.months);
    const v = data.months === '' || data.months == null || !Number.isFinite(months) ? null : addMonths(String(data.start_date ?? ''), months);
    return v ? [{ target: 'end_date', value: v, from: ['start_date', 'months'] }] : [];
  }
  if (registerKey === 'tools_equipment' && cfg.equipment_next_due) {
    const v = addMonths(String(data.last_checked_date ?? ''), cfg.equipment_interval_months);
    return v ? [{ target: 'next_due_date', value: v, from: ['last_checked_date'] }] : [];
  }
  return [];
}

/**
 * Template tokens: a value that is exactly {{today}}, {{today+7}}, {{today-3}} or {{me}} is replaced when a template is applied. Anything else, including a
 * token that does not parse, is kept as typed. `today` is the caller's local date as YYYY-MM-DD.
 */
export function resolveTokens<T extends Record<string, unknown>>(data: T, ctx: { today: string; me: string | null }): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (typeof v !== 'string') { out[k] = v; continue; }
    const m = /^\{\{\s*(today(?:\s*[+-]\s*\d{1,4})?|me)\s*\}\}$/.exec(v);
    if (!m) { out[k] = v; continue; }
    if (m[1] === 'me') { out[k] = ctx.me ?? v; continue; }
    const n = /([+-])\s*(\d{1,4})/.exec(m[1]);
    out[k] = (n ? addDays(ctx.today, Number(n[2]) * (n[1] === '-' ? -1 : 1)) : ctx.today) ?? v;
  }
  return out as T;
}
