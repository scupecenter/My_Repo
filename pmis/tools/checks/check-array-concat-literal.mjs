#!/usr/bin/env node
// LINK-13 lint: in a NEW (timestamp) migration, appending a bare string
// literal to a text[] variable with || is parsed by Postgres as an array
// literal and crashes at runtime (malformed array literal). Use
// array_append(var, 'x') or var || ARRAY['x']. Applied history is not
// rewritten, so only timestamp migrations are scanned.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function findArrayConcatLiterals(sql) {
  const arrays = new Set();
  for (const m of sql.matchAll(/\b([a-z_][a-z0-9_]*)\s+text\[\]/gi)) arrays.add(m[1].toLowerCase());
  const hits = [];
  sql.split('\n').forEach((line, i) => {
    const m = line.match(/\b([a-z_][a-z0-9_]*)\s*:=\s*\1\s*\|\|\s*'[a-z][a-z0-9_]*'\s*;/i);
    if (m && arrays.has(m[1].toLowerCase())) hits.push({ line: i + 1, text: line.trim() });
  });
  return hits;
}

export function scanTree(root) {
  const bad = [];
  const dirs = [join(root, 'db/sql'), join(root, 'apps/api/prisma/migrations')];
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      if (!/^20\d{10}_/.test(name)) continue;
      const file = name.endsWith('.sql') ? join(dir, name) : join(dir, name, 'migration.sql');
      if (!existsSync(file)) continue;
      for (const hit of findArrayConcatLiterals(readFileSync(file, 'utf8'))) {
        bad.push(`${file}:${hit.line}: ${hit.text} -- use array_append`);
      }
    }
  }
  return bad;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ?? join(fileURLToPath(new URL('.', import.meta.url)), '../..');
  const bad = scanTree(root);
  if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
  console.log('check-array-concat-literal: OK');
}
