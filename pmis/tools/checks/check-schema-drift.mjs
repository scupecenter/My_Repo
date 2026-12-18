#!/usr/bin/env node
// Schema drift gate (SKILLS-FIX-20261218-07).
//
// Migrations are applied by the installer's own psql runner, not by
// `prisma migrate`, so nothing compared schema.prisma with the migration
// history: a model or column could be declared in the schema that no
// migration ever creates, and only a runtime query would find out.
//
// This gate replays the migration history statically (lexicographic order,
// the installer's order) tracking tables and their columns through
// CREATE TABLE / ADD COLUMN / DROP COLUMN / RENAME, then checks that every
// model table and every scalar column declared in schema.prisma exists at
// the end of the history. The schema is intentionally a subset of the
// database (236 models over ~680 tables; the rest is SQL-door territory),
// so extra tables/columns in migrations are not drift and are not flagged.
//
// Run from the repository root: node pmis/tools/checks/check-schema-drift.mjs
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const SCHEMA = join(ROOT, 'pmis/apps/api/prisma/schema.prisma');
const MIG_DIR = join(ROOT, 'pmis/apps/api/prisma/migrations');

// --- schema.prisma: models, tables, scalar columns --------------------------
const schema = readFileSync(SCHEMA, 'utf8');
const enums = new Set([...schema.matchAll(/^enum (\w+)/gm)].map((m) => m[1]));
const SCALARS = new Set(['String', 'Int', 'BigInt', 'Float', 'Decimal', 'Boolean', 'DateTime', 'Json', 'Bytes', 'Unsupported', ...enums]);
const models = [];
for (const [, name, body] of schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
  const table = (body.match(/@@map\("([^"]+)"\)/) || [])[1] || name;
  const cols = [];
  for (const line of body.split('\n')) {
    const fm = line.match(/^\s*(\w+)\s+(\w+)(\[\]|\?)?\s*(.*)$/);
    if (fm && SCALARS.has(fm[2])) {
      const mm = fm[4].match(/@map\("([^"]+)"\)/);
      cols.push(mm ? mm[1] : fm[1]);
    }
  }
  models.push({ name, table, cols });
}

// --- migrations: replay table/column state ----------------------------------
const tables = new Map(); // table -> Set(column)
const ensure = (t) => {
  if (!tables.has(t)) tables.set(t, new Set());
  return tables.get(t);
};

// Split a CREATE TABLE body on top-level commas (parenthesis- and quote-aware).
function topLevelParts(body) {
  const parts = [];
  let depth = 0;
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "'") inQuote = !inQuote;
    if (!inQuote) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) {
        parts.push(cur);
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

const CONSTRAINT_WORDS = new Set(['PRIMARY', 'UNIQUE', 'CHECK', 'CONSTRAINT', 'FOREIGN', 'EXCLUDE', 'LIKE']);
function applyCreateTables(sql) {
  const re = /CREATE TABLE (?:IF NOT EXISTS )?(?:public\.)?"?(\w+)"?\s*\(/gi;
  let m;
  while ((m = re.exec(sql)) !== null) {
    // Balanced-paren scan for the column list.
    let depth = 1;
    let i = re.lastIndex;
    let inQuote = false;
    while (i < sql.length && depth > 0) {
      const ch = sql[i];
      if (ch === "'") inQuote = !inQuote;
      if (!inQuote) {
        if (ch === '(') depth++;
        if (ch === ')') depth--;
      }
      i++;
    }
    const body = sql.slice(re.lastIndex, i - 1);
    const cols = ensure(m[1]);
    for (const part of topLevelParts(body)) {
      const cm = part.trim().match(/^"?(\w+)"?\s/);
      if (cm && !CONSTRAINT_WORDS.has(cm[1].toUpperCase())) cols.add(cm[1]);
    }
    re.lastIndex = i;
  }
}


// Strip comments, dollar-quoted bodies and string literals: DDL mentioned
// inside a function body or a comment is not DDL this migration runs at
// top level, and matching it misattributes columns to the wrong table.
function stripSql(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''");
}

const dirs = readdirSync(MIG_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory() && /^\d/.test(d.name))
  .map((d) => d.name)
  .sort(); // lexicographic = installer order
for (const dir of dirs) {
  const file = join(MIG_DIR, dir, 'migration.sql');
  if (!existsSync(file)) continue;
  const raw = readFileSync(file, 'utf8');
  const sql = stripSql(raw);
  // Column renames also run inside DO blocks (8854); the pattern is
  // unambiguous, so take it from the raw text as well.
  for (const [, table, a, b] of raw.matchAll(/ALTER TABLE (?:ONLY )?(?:public\.)?"?(\w+)"?\s+RENAME COLUMN "?(\w+)"? TO "?(\w+)"?/gi)) {
    const set = ensure(table);
    set.delete(a);
    set.add(b);
  }
  applyCreateTables(sql);
  for (const [, table, stmt] of sql.matchAll(/ALTER TABLE (?:ONLY )?(?:public\.)?"?(\w+)"?\b([\s\S]*?);/gi)) {
    if (stmt.length > 4000) continue; // a DO/function body, not a plain ALTER
    for (const [, col] of stmt.matchAll(/ADD COLUMN (?:IF NOT EXISTS )?"?(\w+)"?/gi)) ensure(table).add(col);
    for (const [, col] of stmt.matchAll(/DROP COLUMN (?:IF EXISTS )?"?(\w+)"?/gi)) tables.get(table)?.delete(col);
    for (const [, a, b] of stmt.matchAll(/RENAME COLUMN "?(\w+)"? TO "?(\w+)"?/gi)) {
      const s = ensure(table);
      s.delete(a);
      s.add(b);
    }
    const rm = stmt.match(/^\s*RENAME TO "?(\w+)"?/i);
    if (rm && tables.has(table)) {
      tables.set(rm[1], tables.get(table));
      tables.delete(table);
    }
  }
  for (const [, table] of sql.matchAll(/DROP TABLE (?:IF EXISTS )?(?:public\.)?"?(\w+)"?/gi)) tables.delete(table);
}

// --- verdict -----------------------------------------------------------------
let fail = 0;
let checkedCols = 0;
for (const { name, table, cols } of models) {
  if (!tables.has(table)) {
    console.error(`schema drift: model ${name} maps to table ${table}, which no migration creates`);
    fail = 1;
    continue;
  }
  for (const col of cols) {
    checkedCols++;
    if (!tables.get(table).has(col)) {
      console.error(`schema drift: ${name}.${col} (table ${table}) is declared in schema.prisma but no migration creates that column`);
      fail = 1;
    }
  }
}
if (!fail) {
  console.log(`schema drift ok: ${models.length} models, ${checkedCols} scalar columns, all created by the ${dirs.length} migrations`);
}
process.exit(fail);
