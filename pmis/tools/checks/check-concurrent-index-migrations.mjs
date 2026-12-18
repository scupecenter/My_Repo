#!/usr/bin/env node
// Concurrent-index migration gate (SKILLS-FIX-20261218-03).
//
// CREATE INDEX CONCURRENTLY cannot run inside the installer's migration
// transaction, and a failed concurrent build leaves an INVALID index
// behind. The safe path is opt-in and narrow: a migration whose first
// line is the marker below may contain ONLY
//   CREATE [UNIQUE] INDEX CONCURRENTLY IF NOT EXISTS <name> ON ...
// statements (unqualified index names, in the public schema). The
// installer and the API test setup run such a migration outside a
// transaction under the session advisory lock, drop a same-named INVALID
// index left by a crashed build before retrying, verify every named
// index is valid afterwards, and only then record the migration, so a
// crash anywhere before the record is healed by re-running. Anything
// else in a marked migration could half-apply with no rollback, so this
// gate refuses it; CONCURRENTLY without the marker is refused too,
// because it would fail inside the normal migration transaction.
// Run from the repository root:
//   node pmis/tools/checks/check-concurrent-index-migrations.mjs
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MARKER = '-- sham:no-transaction';
const CREATE_CONCURRENT =
  /^create\s+(?:unique\s+)?index\s+concurrently\s+if\s+not\s+exists\s+([a-z_][a-z0-9_$]*)\s+on\s+/i;

export function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((line) => {
      const at = line.indexOf('--');
      return at === -1 ? line : line.slice(0, at);
    })
    .join('\n');
}

export function splitStatements(sql) {
  const out = [];
  let current = '';
  let inString = false;
  for (let i = 0; i < sql.length; i += 1) {
    const c = sql[i];
    if (inString) {
      current += c;
      if (c === "'") {
        if (sql[i + 1] === "'") { current += sql[i + 1]; i += 1; } else inString = false;
      }
      continue;
    }
    if (c === "'") { inString = true; current += c; continue; }
    if (c === ';') { out.push(current); current = ''; continue; }
    current += c;
  }
  out.push(current);
  return out.map((s) => s.trim()).filter(Boolean);
}

// Returns { marked, names, failures } for one migration's SQL text.
export function checkMigrationSql(sql, label = 'migration.sql') {
  const failures = [];
  const firstLine = sql.split('\n').find((line) => line.trim() !== '') ?? '';
  const marked = firstLine.trimStart().startsWith(MARKER);
  const body = stripSqlComments(sql);
  const statements = splitStatements(body);
  const names = [];
  if (!marked) {
    if (/\bconcurrently\b/i.test(body)) {
      failures.push(
        `${label}: CONCURRENTLY without the "${MARKER}" first line; `
        + 'it cannot run inside the migration transaction',
      );
    }
    return { marked, names, failures };
  }
  if (!statements.length) failures.push(`${label}: marked no-transaction but contains no statement`);
  for (const statement of statements) {
    const m = statement.match(CREATE_CONCURRENT);
    if (!m) {
      failures.push(
        `${label}: a no-transaction migration may contain only `
        + `CREATE [UNIQUE] INDEX CONCURRENTLY IF NOT EXISTS <name> ON ...; refused: ${statement.slice(0, 80)}`,
      );
    } else if (names.includes(m[1])) {
      failures.push(`${label}: index ${m[1]} is created twice in one migration`);
    } else {
      names.push(m[1]);
    }
  }
  return { marked, names, failures };
}

export function checkConcurrentIndexMigrations(root) {
  const dir = join(root, 'pmis/apps/api/prisma/migrations');
  const failures = [];
  let marked = 0;
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[0-9]/.test(entry.name)) continue;
    const file = join(dir, entry.name, 'migration.sql');
    if (!existsSync(file)) continue;
    total += 1;
    const result = checkMigrationSql(readFileSync(file, 'utf8'), entry.name);
    if (result.marked) marked += 1;
    failures.push(...result.failures);
  }
  return { total, marked, failures };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ?? resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
  const result = checkConcurrentIndexMigrations(root);
  for (const f of result.failures) console.error(`FAIL ${f}`);
  console.log(
    `concurrent-index migrations: ${result.marked} marked no-transaction of ${result.total} migrations`,
  );
  if (result.failures.length) {
    console.error(`concurrent-index gate: ${result.failures.length} failure(s)`);
    process.exit(1);
  }
  console.log('concurrent-index gate: ok');
}
