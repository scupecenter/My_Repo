/**
 * G-2 follow-ups of the Acceptance Tests register (migration 1421). Pure rules, no database. The three features are switches of the interface features
 * setting (`ui.features`, section `acceptance`), every one off by default:
 *   fail_opens_snag    a saved test with result Fail opens a QC snag (under the rights of the person who saves it) and keeps its id in `snag_record_id`;
 *   gate_requires_pass the gates named in `gate_codes` stay blocked until the site has an approved acceptance test with result Pass (read in gate_eval);
 *   pass_rate_in_report the first-time pass rate joins the contractor performance report (amber and red below the given percentages).
 */
export interface AcceptanceSettings {
  fail_opens_snag: boolean;
  snag_type_id: string;
  snag_severity: string;
  snag_scope: 'CW' | 'TE';
  gate_requires_pass: boolean;
  gate_codes: string[];
  pass_rate_in_report: boolean;
  pass_rate_amber: number;
  pass_rate_red: number;
}

export const ACCEPTANCE_SEED: AcceptanceSettings = {
  fail_opens_snag: false, snag_type_id: '', snag_severity: '', snag_scope: 'TE',
  gate_requires_pass: false, gate_codes: [], pass_rate_in_report: false, pass_rate_amber: 90, pass_rate_red: 75,
};

/** The section as the server sent it, completed with the seed (a missing or malformed value is the seed, so a feature stays off). */
export function acceptanceSettings(section: unknown): AcceptanceSettings {
  const o = section && typeof section === 'object' && !Array.isArray(section) ? (section as Record<string, unknown>) : {};
  const bool = (k: keyof AcceptanceSettings) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : (ACCEPTANCE_SEED[k] as boolean));
  const str = (k: keyof AcceptanceSettings) => (typeof o[k] === 'string' ? (o[k] as string).trim() : (ACCEPTANCE_SEED[k] as string));
  const num = (k: keyof AcceptanceSettings) => (typeof o[k] === 'number' && Number.isFinite(o[k]) ? (o[k] as number) : (ACCEPTANCE_SEED[k] as number));
  return {
    fail_opens_snag: bool('fail_opens_snag'), snag_type_id: str('snag_type_id'), snag_severity: str('snag_severity'),
    snag_scope: o.snag_scope === 'CW' ? 'CW' : 'TE',
    gate_requires_pass: bool('gate_requires_pass'),
    gate_codes: Array.isArray(o.gate_codes) ? o.gate_codes.filter((c): c is string => typeof c === 'string' && c.trim() !== '').map((c) => c.trim()) : [],
    pass_rate_in_report: bool('pass_rate_in_report'), pass_rate_amber: num('pass_rate_amber'), pass_rate_red: num('pass_rate_red'),
  };
}

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

/** True when a saved test must open a snag: the switch is on, the snag type and severity are set, the result is Fail and no snag is linked yet. */
export function shouldOpenSnag(s: AcceptanceSettings, data: Record<string, unknown>): boolean {
  return s.fail_opens_snag && s.snag_type_id !== '' && s.snag_severity !== '' && text(data.result) === 'Fail' && text(data.snag_record_id) === '';
}

/** The title and description of the snag a failed test opens. */
export function snagText(data: Record<string, unknown>): { title: string; description: string } {
  const no = text(data.test_no) || '?';
  const type = text(data.test_type);
  const title = `Acceptance test failed: ${no}${type ? ` (${type})` : ''}`.slice(0, 200);
  const parts = [`Test ${no}${type ? `, ${type}` : ''}`];
  if (text(data.sector)) parts.push(`Sector / equipment: ${text(data.sector)}`);
  if (text(data.measured_value) !== '') parts.push(`Measured: ${text(data.measured_value)} (limits ${text(data.limit_min) || '-'} to ${text(data.limit_max) || '-'})`);
  if (text(data.evidence_ref)) parts.push(`Evidence: ${text(data.evidence_ref)}`);
  return { title, description: parts.join('. ').slice(0, 2000) };
}

export type PassLevel = 'ok' | 'amber' | 'red' | 'insufficient';

/** First-time pass rate: the share of first attempts (tests that are not a retest) that passed. Below the least sample it is "insufficient", like the other measures. */
export function passRateLevel(passed: number, total: number, amber: number, red: number, minSample: number): { pct: number | null; level: PassLevel } {
  if (total <= 0) return { pct: null, level: 'insufficient' };
  const pct = Math.round((passed * 1000) / total) / 10;
  if (total < minSample) return { pct, level: 'insufficient' };
  return { pct, level: pct < red ? 'red' : pct < amber ? 'amber' : 'ok' };
}

/**
 * Item 24 (migration 1585): an acceptance test linked to a contract line (a Contract Quantities record, contract_boq) takes the contractor of that line, only into an
 * EMPTY field, so a value typed by hand is never replaced. Returns the fields to write (empty object when nothing is to be filled).
 */
export function contractFill(test: Record<string, unknown>, line: Record<string, unknown> | null): Record<string, string> {
  if (!line || text(test.contract_boq_record_id) === '') return {};
  const out: Record<string, string> = {};
  if (text(test.contractor_record_id) === '' && text(line.contractor_record_id) !== '') out.contractor_record_id = text(line.contractor_record_id);
  return out;
}
