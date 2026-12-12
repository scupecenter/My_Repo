// WBS structures (migration 9921): pure coding and RACI rules shared by the API and the web.
export interface CodingSettings { separator: string; pad: number; auto_code: boolean; max_depth: number }
export const DEFAULT_CODING: CodingSettings = { separator: '.', pad: 2, auto_code: false, max_depth: 6 };

export function nextWbsCode(parentCode: string | null, childCount: number, coding: CodingSettings = DEFAULT_CODING): string {
  const seg = String(childCount + 1).padStart(Math.max(1, Math.min(4, coding.pad)), '0');
  return parentCode ? `${parentCode}${coding.separator}${seg}` : seg;
}

export function wbsDepth(code: string, coding: CodingSettings = DEFAULT_CODING): number {
  return code.split(coding.separator).filter(Boolean).length;
}

export type RaciRole = 'R' | 'A' | 'C' | 'I';
export interface RaciEntry { user_id: string; role: RaciRole }

/** Exactly one Accountable, at least one Responsible, no duplicate user+role. */
export function raciErrors(entries: RaciEntry[]): string[] {
  const errs: string[] = [];
  if (entries.filter((e) => e.role === 'A').length !== 1) errs.push('exactly_one_accountable');
  if (entries.filter((e) => e.role === 'R').length < 1) errs.push('responsible_required');
  const seen = new Set<string>();
  for (const e of entries) {
    const k = `${e.user_id}:${e.role}`;
    if (seen.has(k)) errs.push('duplicate_entry');
    seen.add(k);
  }
  return errs;
}
