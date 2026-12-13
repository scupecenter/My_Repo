#!/usr/bin/env node
// FINAL-CHECK: a READ ONLY report on the links between registers, to run once at the end of the build against the live database.
// It changes no data (every query runs in a read only session). Needs `psql` and DATABASE_URL (a role that may read register_links,
// register_fields, register_records and run register_link_orphans(), for example the operator role).
//   node tools/final-check.mjs            print the report, exit 0
//   node tools/final-check.mjs --strict   exit 1 when a check below is marked FAIL
//   node tools/final-check.mjs --json     print the report as JSON
// Checks: 1 orphan links, 2 text fields that look like links but are not declared, 3 registers without any link,
//         4 on/off consistency of the links, 5 the visibility guard (tools/check-register-visibility.mjs, when present).
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const strict = process.argv.includes('--strict');
const asJson = process.argv.includes('--json');

export const SQL = {
  orphans: `SELECT register_key, field_code, target_register, rows_with_value, orphan_rows FROM register_link_orphans()`,
  links: `SELECT register_key, field_code, target_register, enforce, is_active FROM register_links ORDER BY sort_order, register_key, field_code`,
  suspects: `SELECT f.register_key, f.code, f.label_en FROM register_fields f
     WHERE f.is_active AND f.field_type = 'text' AND f.code ~ '_(id|ids|entity_id|record_id)$'
       AND NOT EXISTS (SELECT 1 FROM register_links k WHERE k.register_key = f.register_key AND k.field_code = f.code)
     ORDER BY 1, 2`,
  unlinked: `SELECT d.register_key FROM register_definitions d
     WHERE NOT EXISTS (SELECT 1 FROM register_links k WHERE k.is_active AND (k.register_key = d.register_key OR k.target_register = d.register_key))
     ORDER BY 1`,
};

/** run one query read only (the session is read only) and return its rows as objects */
export const wrap = (sql) => `SELECT coalesce(json_agg(q), '[]'::json) AS json_agg FROM (${sql}) q`;
export function query(sql, run = defaultRun) {
  const out = run(wrap(sql));
  return JSON.parse(out.trim() || '[]');
}
function defaultRun(sql) {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  return execFileSync('psql', [process.env.DATABASE_URL, '-X', '-A', '-t', '-q', '-v', 'ON_ERROR_STOP=1', '-c', sql],
    { encoding: 'utf8', env: { ...process.env, PGOPTIONS: '-c default_transaction_read_only=on' } });
}

/** the report from the five result sets (pure, so it is tested without a database) */
export function buildReport({ orphans, links, suspects, unlinked, guard }) {
  const byKey = new Map(orphans.map((o) => [`${o.register_key}.${o.field_code}`, o]));
  const broken = orphans.filter((o) => Number(o.orphan_rows) > 0);
  const onWithBroken = links.filter((l) => l.is_active && l.enforce && Number(byKey.get(`${l.register_key}.${l.field_code}`)?.orphan_rows ?? 0) > 0);
  const readyToEnforce = links.filter((l) => l.is_active && !l.enforce && Number(byKey.get(`${l.register_key}.${l.field_code}`)?.rows_with_value ?? 0) > 0 && Number(byKey.get(`${l.register_key}.${l.field_code}`)?.orphan_rows ?? 0) === 0);
  const offWithValues = links.filter((l) => !l.is_active && Number(byKey.get(`${l.register_key}.${l.field_code}`)?.rows_with_value ?? 0) > 0);
  return {
    checks: [
      { id: 'orphan_links', status: broken.length ? 'FAIL' : 'OK', count: broken.length, items: broken.map((o) => `${o.register_key}.${o.field_code} -> ${o.target_register}: ${o.orphan_rows} of ${o.rows_with_value}`) },
      { id: 'text_fields_that_look_like_links', status: suspects.length ? 'REVIEW' : 'OK', count: suspects.length, items: suspects.map((s) => `${s.register_key}.${s.code} (${s.label_en})`) },
      { id: 'registers_without_links', status: unlinked.length ? 'REVIEW' : 'OK', count: unlinked.length, items: unlinked.map((u) => u.register_key) },
      { id: 'on_off_consistency', status: onWithBroken.length ? 'FAIL' : readyToEnforce.length || offWithValues.length ? 'REVIEW' : 'OK',
        count: onWithBroken.length + readyToEnforce.length + offWithValues.length,
        items: [...onWithBroken.map((l) => `check on save is ON but records are broken: ${l.register_key}.${l.field_code}`),
                ...readyToEnforce.map((l) => `check on save is OFF and no record is broken, can be switched on: ${l.register_key}.${l.field_code}`),
                ...offWithValues.map((l) => `link is switched off but records still hold a value: ${l.register_key}.${l.field_code}`)] },
      guard ?? { id: 'visibility_guard', status: 'SKIPPED', count: 0, items: ['tools/check-register-visibility.mjs is not in this tree'] },
    ],
  };
}

function guardCheck() {
  const p = new URL('./check-register-visibility.mjs', import.meta.url).pathname;
  if (!existsSync(p)) return null;
  const r = spawnSync('node', [p, '--strict'], { encoding: 'utf8' });
  return { id: 'visibility_guard', status: r.status === 0 ? 'OK' : 'FAIL', count: r.status === 0 ? 0 : 1, items: r.status === 0 ? [] : ['a reading method has no visible limit and is not in the baseline (run the guard for the list)'] };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const report = buildReport({ orphans: query(SQL.orphans), links: query(SQL.links), suspects: query(SQL.suspects), unlinked: query(SQL.unlinked), guard: guardCheck() });
  if (asJson) console.log(JSON.stringify(report, null, 2));
  else for (const c of report.checks) { console.log(`[${c.status}] ${c.id} (${c.count})`); c.items.forEach((i) => console.log(`    ${i}`)); }
  if (strict && report.checks.some((c) => c.status === 'FAIL')) process.exit(1);
}
