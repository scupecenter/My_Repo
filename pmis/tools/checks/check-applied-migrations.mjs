#!/usr/bin/env node
// Applied-migration gate (Strix 2026-12-18): a migration that already exists on the base
// branch is immutable. Editing, deleting or renaming it changes its checksum and never
// reaches a database that applied it; the fix is always a new migration. This gate fails
// a change that modifies (M), deletes (D) or renames (R) a migration.sql or its db/sql
// mirror that exists on the base, and also an add/add collision whose bytes differ from
// the base version (a stacked carrier carrying a divergent copy of an applied migration).
// Intentional, reviewed exceptions live in applied-migrations-allow.txt next to this file
// (one path per line, with the reason after a #); the pmis/ -> sham/ directory rename is
// allowed only when the content is unchanged (R100).
// Usage (CI): BASE_REF=origin/main node pmis/tools/checks/check-applied-migrations.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MIG_RE = /^(pmis|sham)\/apps\/api\/prisma\/migrations\/[^/]+\/migration\.sql$/;
const MIRROR_RE = /^(pmis|sham)\/db\/sql\/[^/]+\.sql$/;
export const isMigrationPath = (p) => MIG_RE.test(p) || MIRROR_RE.test(p);

/** lines: `git diff --name-status -M` output lines; basePaths: Set of paths on the base;
 *  allow: Set of allow-listed paths. Returns [{status, path, why}]. */
export function classify(lines, basePaths, allow) {
  const findings = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    const status = parts[0];
    if (status.startsWith('R')) {
      const [, from, to] = parts;
      if (!isMigrationPath(from) && !isMigrationPath(to)) continue;
      const pureDirRename = status === 'R100' && from.replace(/^pmis\//, 'sham/') === to;
      if (pureDirRename) continue;
      if (allow.has(from) || allow.has(to)) continue;
      findings.push({ status, path: `${from} -> ${to}`, why: 'renames an applied migration; keep the name and add a new migration' });
      continue;
    }
    const path = parts[1];
    if (!path || !isMigrationPath(path)) continue;
    if (allow.has(path)) continue;
    if ((status === 'M' || status === 'D') && basePaths.has(path)) {
      findings.push({ status, path, why: `${status === 'M' ? 'modifies' : 'deletes'} an applied migration; restore it and add a new migration instead` });
    } else if (status === 'A' && basePaths.has(path)) {
      findings.push({ status, path, why: 'add/add collision with a divergent copy of an applied migration; take the base version' });
    }
  }
  return findings;
}

function main() {
  const base = process.env.BASE_REF || 'origin/main';
  const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 29 });
  let basePaths;
  try {
    basePaths = new Set(git('ls-tree', '-r', '--name-only', base).split('\n').filter(Boolean));
  } catch {
    if (process.env.CI) { console.error(`applied migrations: base ref ${base} not fetched in CI; failing closed.`); process.exit(1); }
    console.log(`applied migrations: base ref ${base} not fetched; gate skipped (fetch it in CI).`);
    return;
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const allow = new Set(
    readFileSync(join(here, 'applied-migrations-allow.txt'), 'utf8')
      .split('\n').map((s) => s.split('#')[0].trim()).filter(Boolean),
  );
  const diff = git('diff', '--name-status', '-M', `${base}...HEAD`);
  const findings = classify(diff.split('\n'), basePaths, allow);
  if (findings.length) {
    for (const f of findings) console.error(`  - ${f.status} ${f.path}: ${f.why}.`);
    console.error(`applied migrations: ${findings.length} finding(s) against ${base}. A reviewed exception goes in tools/checks/applied-migrations-allow.txt with its reason.`);
    process.exit(1);
  }
  console.log(`applied migrations: no applied migration modified, deleted, renamed or divergently re-added against ${base}.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
