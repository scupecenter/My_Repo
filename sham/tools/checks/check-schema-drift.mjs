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
// It also checks the enum types and values (CREATE/ALTER/DROP TYPE ... AS
// ENUM), and guards the two Prisma 7 facts a past fix established: pool size
// is the pg Pool `max` alone, so no code may append a `connection_limit` URL
// parameter (pg ignores it) or revive the deleted `withPoolSize` helper, and
// no comment may claim `$on` was removed from Prisma 7 (it exists; the
// service simply registers no handler).
//
// Run from the repository root: node sham/tools/checks/check-schema-drift.mjs
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.env.SCHEMA_DRIFT_ROOT || process.cwd(); // self-test points it at a fixture tree
const SCHEMA = join(ROOT, 'sham/apps/api/prisma/schema.prisma');
const MIG_DIR = join(ROOT, 'sham/apps/api/prisma/migrations');

// --- schema.prisma: models, tables, scalar columns --------------------------
const schema = readFileSync(SCHEMA, 'utf8');
const enumDecls = [];
for (const [, name, body] of schema.matchAll(/^enum (\w+) \{([\s\S]*?)^\}/gm)) {
  const type = (body.match(/@@map\("([^"]+)"\)/) || [])[1] || name;
  const values = [];
  for (const line of body.split('\n')) {
    const vm = line.match(/^\s*(\w+)(?:\s+@map\("([^"]+)"\))?\s*$/);
    if (vm) values.push(vm[2] || vm[1]);
  }
  enumDecls.push({ name, type, values });
}
const enums = new Set(enumDecls.map((e) => e.name));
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
const enumTypes = new Map(); // enum type -> Set(value)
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
  // Enum types: values are string literals, so read them from the raw text
  // (stripSql blanks them); the CREATE TYPE shape is unambiguous.
  for (const [, type, body] of raw.matchAll(/CREATE TYPE (?:public\.)?"?(\w+)"? AS ENUM \(([^)]*)\)/gi)) {
    const values = enumTypes.get(type) || new Set();
    for (const [, v] of body.matchAll(/'((?:[^']|'')*)'/g)) values.add(v.replace(/''/g, "'"));
    enumTypes.set(type, values);
  }
  for (const [, type, v] of raw.matchAll(/ALTER TYPE (?:public\.)?"?(\w+)"? ADD VALUE (?:IF NOT EXISTS )?'([^']*)'/gi)) {
    if (!enumTypes.has(type)) enumTypes.set(type, new Set());
    enumTypes.get(type).add(v);
  }
  for (const [, type, a, b] of raw.matchAll(/ALTER TYPE (?:public\.)?"?(\w+)"? RENAME VALUE '([^']*)' TO '([^']*)'/gi)) {
    const values = enumTypes.get(type);
    if (values?.has(a)) { values.delete(a); values.add(b); }
  }
  for (const [, type, next] of raw.matchAll(/ALTER TYPE (?:public\.)?"?(\w+)"? RENAME TO "?(\w+)"?/gi)) {
    if (enumTypes.has(type)) { enumTypes.set(next, enumTypes.get(type)); enumTypes.delete(type); }
  }
  for (const [, type] of sql.matchAll(/DROP TYPE (?:IF EXISTS )?(?:public\.)?"?(\w+)"?/gi)) enumTypes.delete(type);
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
let checkedValues = 0;
for (const { name, type, values } of enumDecls) {
  if (!enumTypes.has(type)) {
    console.error(`schema drift: enum ${name} maps to type ${type}, which no migration creates`);
    fail = 1;
    continue;
  }
  for (const v of values) {
    checkedValues++;
    if (!enumTypes.get(type).has(v)) {
      console.error(`schema drift: enum ${name} value '${v}' (type ${type}) is declared in schema.prisma but no migration creates that value`);
      fail = 1;
    }
  }
}

// Prisma 7 pool / $on regression guards over the API sources.
function walkTs(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'generated' && e.name !== 'node_modules') walkTs(p, out); }
    else if (e.name.endsWith('.ts')) out.push(p);
  }
  return out;
}
for (const file of walkTs(join(ROOT, 'sham/apps/api/src'))) {
  const text = readFileSync(file, 'utf8');
  const where = file.slice(ROOT.length + 1).split('\\').join('/');
  if (/\bwithPoolSize\b/.test(text)) {
    console.error(`prisma guard: ${where}: withPoolSize is back; pool size is the pg Pool max alone (a connection_limit URL parameter is ignored by pg)`);
    fail = 1;
  }
  const code = text.replace(/\/\/[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
  if (/connection_limit/.test(code)) {
    console.error(`prisma guard: ${where}: connection_limit in code; pg ignores that URL parameter, size the pg Pool max instead`);
    fail = 1;
  }
  if (/\$on\b[^.\n]*\b(removed|does not exist|no longer exists|gone|dropped)\b/i.test(text)) {
    console.error(`prisma guard: ${where}: comment claims $on was removed; $on exists in Prisma 7, the service registers no handler by choice`);
    fail = 1;
  }
}

if (!fail) {
  console.log(`schema drift ok: ${models.length} models, ${checkedCols} scalar columns, ${enumDecls.length} enums, ${checkedValues} enum values, all created by the ${dirs.length} migrations`);
}
process.exit(fail);
