#!/usr/bin/env node
// CORE-18 guard: a change to a migration.sql that already exists on the base
// ref fails unless the exact name + old sha256 + new sha256 triple is
// allowlisted in migration-checksums.sh (either direction). New migrations
// are unrestricted here; mirrors and ordering have their own gates.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const [base, head = 'HEAD'] = process.argv.slice(2);
if (!base) {
  console.error('usage: check-applied-migrations.mjs <base-ref> [head-ref]');
  process.exit(2);
}
const git = (...args) => execFileSync('git', args, { encoding: 'buffer' });
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const allowText = readFileSync('pmis/tools/install/migration-checksums.sh', 'utf8');
const allowed = new Set();
for (const m of allowText.matchAll(/^\s+([0-9][A-Za-z0-9_]*):([0-9a-f]{64}):([0-9a-f]{64})\)/gm)) {
  allowed.add(`${m[1]}:${m[2]}:${m[3]}`);
}
const changed = git('diff', '--name-only', `${base}...${head}`, '--', 'pmis/apps/api/prisma/migrations')
  .toString('utf8').split('\n').filter((p) => p.endsWith('/migration.sql'));
let failures = 0;
for (const path of changed) {
  let oldBuf;
  try { oldBuf = git('show', `${base}:${path}`); } catch { continue; } // new migration
  let newBuf;
  try { newBuf = git('show', `${head}:${path}`); } catch {
    console.error(`::error::applied migration deleted: ${path}`);
    failures++;
    continue;
  }
  const name = path.split('/').at(-2);
  const key = `${name}:${sha(oldBuf)}:${sha(newBuf)}`;
  if (!allowed.has(key)) {
    console.error(`::error::applied migration changed without exact checksum allowlist pair: ${path} ${key}`);
    failures++;
  } else {
    console.log(`allowlisted applied-migration correction: ${name}`);
  }
}
if (failures > 0) process.exit(1);
console.log(`applied-migration guard: ok (${changed.length} changed migration.sql)`);
