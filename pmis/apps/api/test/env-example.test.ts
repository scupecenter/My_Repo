import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Settings drift guard: every variable the API reads (declared in config.ts, or read from process.env in the code) must appear in
 * apps/api/.env.example (active or commented) and in the environment table of infra/RUNBOOK.md (section 10).
 */
const API = join(__dirname, '..');
const SRC = join(API, 'src');

/** Read by the CLI (first admin) or the runtime, not settings of the service. */
const NOT_SETTINGS = new Set(['PATH', 'PMIS_EMAIL', 'PMIS_EMPLOYEE_ID', 'PMIS_PHONE', 'SHAM_EMAIL', 'SHAM_EMPLOYEE_ID', 'SHAM_PHONE']);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}

function declaredAndRead(): string[] {
  const cfg = readFileSync(join(SRC, 'config', 'config.ts'), 'utf8');
  const block = cfg.slice(cfg.indexOf('z.object({'), cfg.indexOf('export interface ScanConfig'));
  const keys = new Set<string>([...block.matchAll(/^\s{2}([A-Z][A-Z0-9_]+):\s*z\./gm)].map((m) => m[1] as string));
  for (const f of files(SRC)) {
    const t = readFileSync(f, 'utf8');
    for (const m of t.matchAll(/process\.env\.([A-Z][A-Z0-9_]+)/g)) keys.add(m[1] as string);
    for (const m of t.matchAll(/process\.env\[['"]([A-Z][A-Z0-9_]+)['"]\]/g)) keys.add(m[1] as string);
    for (const m of t.matchAll(/envInt\('([A-Z][A-Z0-9_]+)'/g)) keys.add(m[1] as string);
    for (const m of t.matchAll(/readEnvWithFallback\(\s*'([A-Z][A-Z0-9_]+)'(?:\s*,\s*'([A-Z][A-Z0-9_]+)')?/g)) {
      keys.add(m[1] as string);
      if (m[2]) keys.add(m[2] as string);
    }
  }
  return [...keys].filter((k) => !NOT_SETTINGS.has(k)).sort();
}

describe('environment variables are documented', () => {
  const keys = declaredAndRead();
  const example = readFileSync(join(API, '.env.example'), 'utf8');
  const runbook = readFileSync(join(API, '..', '..', 'infra', 'RUNBOOK.md'), 'utf8');

  it('finds the variables the code reads', () => {
    expect(keys.length).toBeGreaterThan(30);
    expect(keys).toContain('VAPID_PUBLIC_KEY');
    expect(keys).toContain('PMIS_IMPORT_MAX_ROWS');
  });

  it('every one is in .env.example', () => {
    const missing = keys.filter((k) => !new RegExp(`^#?\\s*${k}=`, 'm').test(example));
    expect(missing, `missing from apps/api/.env.example: ${missing.join(', ')}`).toEqual([]);
  });

  it('every one is in the RUNBOOK environment table', () => {
    const missing = keys.filter((k) => !runbook.includes(`| \`${k}\` |`));
    expect(missing, `missing from infra/RUNBOOK.md section 10: ${missing.join(', ')}`).toEqual([]);
  });
});
