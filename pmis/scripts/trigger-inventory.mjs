#!/usr/bin/env node
// FR trigger load (decision 4, item 2): which row triggers fire on a save of a register record, from the migrations alone (no database needed).
// Replays apps/api/prisma/migrations in order, tracks CREATE TRIGGER and DROP TRIGGER per table, and prints the triggers that are live at the end.
// Triggers made by a loop with format() (the custom_validate_<key> family) are not seen here; the database test (TRIGGER_LOAD=1) counts those.
// Usage: node scripts/trigger-inventory.mjs [table] [--json]
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export function inventory(table = 'register_records') {
  const dir = join(root, 'apps/api/prisma/migrations');
  const live = new Map();
  for (const m of readdirSync(dir).filter((d) => /^\d{4}_/.test(d)).sort()) {
    let sql;
    try { sql = readFileSync(join(dir, m, 'migration.sql'), 'utf8'); } catch { continue; }
    sql = sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
    const re = /(CREATE\s+(?:OR\s+REPLACE\s+)?(?:CONSTRAINT\s+)?TRIGGER\s+([a-z_0-9]+)\s+(BEFORE|AFTER|INSTEAD\s+OF)\s+([^;]*?)\s+ON\s+(?:public\.)?([a-z_0-9]+)([^;]*);)|(DROP\s+TRIGGER\s+(?:IF\s+EXISTS\s+)?([a-z_0-9]+)\s+ON\s+(?:public\.)?([a-z_0-9]+))/gi;
    let x;
    while ((x = re.exec(sql))) {
      if (x[1]) {
        const [, , name, when, ev, tbl, tail] = x;
        const key = `${tbl}.${name}`;
        live.set(key, { table: tbl, name, when: when.toUpperCase().replace(/\s+/g, ' '), events: ev.replace(/\s+/g, ' ').toUpperCase(), forEach: /FOR\s+EACH\s+STATEMENT/i.test(tail) ? 'STATEMENT' : 'ROW', migration: m });
      } else {
        live.delete(`${x[9]}.${x[8]}`);
      }
    }
  }
  return [...live.values()].filter((t) => t.table === table).sort((a, b) => a.name.localeCompare(b.name));
}
// A save of the record's data: an INSERT, or an UPDATE that sets `data` (a trigger `UPDATE OF state` does not run for it).
const firesOnDataSave = (t) => t.forEach === 'ROW' && (fires(t, 'INSERT') || (fires(t, 'UPDATE') && (!/\bUPDATE\s+OF\b/.test(t.events) || /\bUPDATE\s+OF\b[^O]*\bDATA\b/.test(t.events))));
const fires = (t, op) => t.forEach === 'ROW' && new RegExp(`\\b${op}\\b`).test(t.events);

export function summary(table = 'register_records') {
  const all = inventory(table);
  return { table, total: all.length, insert: all.filter((t) => fires(t, 'INSERT')).length, data_save: all.filter(firesOnDataSave).length, update: all.filter((t) => fires(t, 'UPDATE')).length, delete: all.filter((t) => fires(t, 'DELETE')).length, triggers: all };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const table = process.argv.find((a, i) => i > 1 && !a.startsWith('--')) ?? 'register_records';
  const s = summary(table);
  if (process.argv.includes('--json')) console.log(JSON.stringify({ table: s.table, insert: s.insert, update: s.update, data_save: s.data_save, delete: s.delete, total: s.total }, null, 2));
  else {
    console.log(`${s.table}: ${s.total} row triggers (fire on INSERT ${s.insert}, any UPDATE ${s.update}, DELETE ${s.delete}; a save of the data runs up to ${s.data_save})`);
    for (const t of s.triggers) console.log(`  ${t.name.padEnd(36)} ${t.when} ${t.events}  (${t.migration})`);
  }
}
