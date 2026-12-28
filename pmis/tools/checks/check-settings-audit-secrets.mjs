#!/usr/bin/env node
// SET-05 guard: settings audit rows must never carry an unmasked credential.
// Live mode (DATABASE_URL set): runs settings_credential_rotation_health()
// through psql and fails listing audit ids/keys only (never a value), so the
// admin rotates those credentials; audit rows themselves are append-only and
// are never rewritten. Static mode: proves the health door and the sensitive
// review ship in the wave-0 migration and its byte-identical mirror.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const HEALTH_SQL = 'SELECT public.settings_credential_rotation_health()';
export const MIGRATION = 'apps/api/prisma/migrations/99999984_wave0_definer_grants_settings_mask/migration.sql';
export const MIRROR = 'db/sql/99999984_wave0_definer_grants_settings_mask.sql';

export function staticProblems(read = (p) => readFileSync(join(root, p), 'utf8')) {
  const problems = [];
  const sql = read(MIGRATION);
  if (sql !== read(MIRROR)) problems.push('settings mask migration and mirror differ');
  for (const needle of ['settings_credential_rotation_health', 'settings_json_has_unmasked_credential',
    'settings_audit_mask(before', 'SET sensitive = true']) {
    if (!sql.includes(needle)) problems.push(`migration is missing ${needle}`);
  }
  if (/UPDATE\s+public\.audit_log/i.test(sql)) problems.push('migration rewrites audit_log rows');
  return problems;
}

function main() {
  const problems = staticProblems();
  if (problems.length) { problems.forEach((p) => console.error(p)); process.exit(1); }
  const url = process.env.DATABASE_URL;
  if (!url) { console.log('settings audit secrets static ok'); return; }
  const out = execFileSync('psql', [url, '-At', '-v', 'ON_ERROR_STOP=1', '-c', HEALTH_SQL], { encoding: 'utf8' });
  const health = JSON.parse(out.trim());
  if (health.affected_count > 0) {
    console.error(`settings audit carries unmasked credentials in ${health.affected_count} row(s); rotate: ${(health.keys_to_rotate ?? []).join(', ')}`);
    process.exit(1);
  }
  console.log('settings audit secrets ok');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
