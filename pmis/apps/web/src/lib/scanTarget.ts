/**
 * What a scan means (item 3/5 of the 2026-12-01 list): the scanned text is a code, and a code names one record. The match is exact, never a prefix:
 * scanning ANT-9 must not offer ANT-900. A label may carry the code as the last part of a link or as `kind:code`; both read as the code.
 * Pure: the caller passes the candidates it has (the device copy), so it works offline. Typing in a search box is a different thing and stays a search.
 */
export interface ScanCandidate<T> { code: string; /** other exact names of the same record (serial no., label address) */ aliases?: string[]; record: T }

export type ScanResult<T> =
  | { kind: 'match'; record: T }
  | { kind: 'ambiguous'; records: T[] }
  | { kind: 'none'; code: string };

/** The code inside a scanned text: trimmed, a link reduced to its last path part or `record` query value, a `kind:code` label reduced to the code. */
export function scanCode(raw: string): string {
  let s = raw.trim().slice(0, 200);
  try {
    if (/^https?:\/\//i.test(s)) {
      const u = new URL(s);
      s = u.searchParams.get('record') ?? u.searchParams.get('code') ?? decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() ?? '');
    }
  } catch { /* not a link: keep the text */ }
  const m = /^[a-z_]{2,20}:([^\s:/][^\s]*)$/i.exec(s);
  return (m ? m[1]! : s).trim();
}

const norm = (v: string): string => v.trim().toLowerCase();

export function scanTarget<T>(raw: string, candidates: readonly ScanCandidate<T>[]): ScanResult<T> {
  const code = scanCode(raw);
  if (!code) return { kind: 'none', code };
  const want = norm(code);
  const byCode = candidates.filter((c) => norm(c.code) === want);
  const hits = byCode.length ? byCode : candidates.filter((c) => c.aliases?.some((a) => norm(a) === want));
  if (hits.length === 1) return { kind: 'match', record: hits[0]!.record };
  if (hits.length > 1) return { kind: 'ambiguous', records: hits.map((h) => h.record) };
  return { kind: 'none', code };
}

/** The text for a result that is not a match (translation keys of the scan group). */
export const scanMessageKey = (r: ScanResult<unknown>): 'scan.not_found' | 'scan.ambiguous' | null => (r.kind === 'none' ? 'scan.not_found' : r.kind === 'ambiguous' ? 'scan.ambiguous' : null);
