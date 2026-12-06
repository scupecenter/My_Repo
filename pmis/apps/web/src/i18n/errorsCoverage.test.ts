import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from './en.json';
import ar from './ar.json';

/**
 * CI guard (I18N-ERRORS-ALL): every user-facing error code the API or the SQL layer can raise has an errors.<code>
 * message in both locales, so no screen ever falls back to showing the raw code.
 * API codes come from `new ProblemException(status, 'code', ...)`, `problems.<fn>('code', ...)` with a message argument
 * (a one-argument call names a resource, not a code), and `code: '...'` members of problem `errors` arrays.
 * SQL codes are the first argument of the catalogue error functions; site_new_err/_col_err/imp_cell_err take a column
 * name instead of a code and are deliberately not matched.
 */
const ROOT = join(__dirname, '..', '..', '..', '..');

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === 'node_modules' ? [] : files(p, ext);
    return ext.test(n) ? [p] : [];
  });
}

export function apiCodes(): Set<string> {
  const pat = /ProblemException\(\s*\d+\s*,\s*'([a-z][a-z0-9_]*)'|problems\.[a-zA-Z]+\(\s*'([a-z][a-z0-9_]*)'\s*,|code:\s*'([a-z][a-z0-9_]*)'/g;
  const out = new Set<string>();
  for (const f of files(join(ROOT, 'apps', 'api', 'src'), /\.ts$/)) {
    for (const m of readFileSync(f, 'utf8').matchAll(pat)) out.add((m[1] ?? m[2] ?? m[3]) as string);
  }
  return out;
}

export function sqlCodes(): Set<string> {
  const pat = /(?:wf_err|calc_err|data_reset_err|lib_err|rcol_err|notif_int_err|reg_err_item)\(\s*'([a-z][a-z0-9_]*)'/g;
  const out = new Set<string>();
  for (const f of files(join(ROOT, 'db', 'sql'), /\.sql$/)) {
    for (const m of readFileSync(f, 'utf8').matchAll(pat)) out.add(m[1] as string);
  }
  return out;
}

describe('errors.* code coverage', () => {
  it('extracts a meaningful number of codes', () => {
    expect(apiCodes().size).toBeGreaterThan(100);
    expect(sqlCodes().size).toBeGreaterThan(30);
  });
  it('every API and SQL error code has an English and an Arabic message', () => {
    const codes = [...apiCodes(), ...sqlCodes()].sort();
    const errEn = en.errors as Record<string, string>;
    const errAr = ar.errors as Record<string, string>;
    expect(codes.filter((c) => !(c in errEn))).toEqual([]);
    expect(codes.filter((c) => !(c in errAr))).toEqual([]);
  });
});
