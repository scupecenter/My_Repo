import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * K-3 (NAMES-ADDS-107): the product wording uses generic names only — no old
 * party name (GSDN, Al-Jeel, GECOL, HLC, the transliterated الجيكول or الفايبر,
 * or either Arabic company name) in the
 * words the user sees. Keys are code identifiers and are out of scope: only
 * VALUES are checked. Functional identifiers (register keys, scope values,
 * enums, error codes, paths, schema names) live in code, not in locale
 * values, so they never appear here.
 */
const OLD = /gsdn|al-?jeel|gecol|hlc|الجيكول|الفايبر|الشركة العامة للكهرباء|شركة هاتف ليبيا|كهرباء الشركة العامة/i;

function values(node: unknown, path: string, out: { path: string; value: string }[]): void {
  if (typeof node === 'string') { out.push({ path, value: node }); return; }
  if (Array.isArray(node)) { node.forEach((v, i) => values(v, `${path}[${i}]`, out)); return; }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) values(v, path ? `${path}.${k}` : k, out);
  }
}

const dir = dirname(fileURLToPath(import.meta.url));

describe('i18n: no old party names in the words the user sees (K-3)', () => {
  it.each(['en', 'ar'])('%s locale values carry no old party name', (lang) => {
    const locale = JSON.parse(readFileSync(join(dir, `${lang}.json`), 'utf-8'));
    const found: { path: string; value: string }[] = [];
    values(locale, '', found);
    expect(found.filter(({ value }) => OLD.test(value))).toEqual([]);
  });
});
