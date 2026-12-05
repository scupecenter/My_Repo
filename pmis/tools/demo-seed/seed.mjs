#!/usr/bin/env node
// Demo and test data (fictional only). Usage:
//   DEMO_SEED_SUPER_URL=postgresql://postgres@127.0.0.1:5433/pmis_walk node tools/demo-seed/seed.mjs [--scale small|full] [--sites N] [--reference-only]
// --scale small = 15 sites (CI and quick demos), full = 150 sites (db/seed-plan.md). --sites N sets the number directly.
// --reference-only loads nothing: the reference data (regions, roles, workflow, task definitions, SLA rules, holidays) comes from the migrations,
// so there is nothing more to seed in production. The run is idempotent (a second run adds nothing) and deterministic (no random numbers).
// It refuses to run when NODE_ENV=production. Real data enters only through the batch workflow, never through this script.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };

if (process.env.NODE_ENV === 'production') { console.error('demo-seed: refused, NODE_ENV=production (reference data comes from the migrations).'); process.exit(2); }
if (flag('--reference-only')) { console.log('demo-seed: reference data is seeded by the migrations; nothing to load.'); process.exit(0); }
const scale = val('--scale') ?? 'full';
if (!['small', 'full'].includes(scale)) { console.error('demo-seed: --scale is small or full'); process.exit(2); }
const sites = val('--sites') !== undefined ? Number(val('--sites')) : scale === 'small' ? 15 : 150;
if (!Number.isInteger(sites) || sites < 1 || sites > 5000) { console.error('demo-seed: --sites is a whole number from 1 to 5000'); process.exit(2); }
const url = process.env.DEMO_SEED_SUPER_URL;
if (!url) { console.error('demo-seed: set DEMO_SEED_SUPER_URL (a superuser connection to the scratch or demo database)'); process.exit(2); }

const require = createRequire(join(here, '../../apps/api/package.json'));
const { Client } = require('pg');
const db = new Client({ connectionString: url });
try {
  await db.connect();
  await db.query(readFileSync(join(here, 'demo_seed.sql'), 'utf8'));
  await db.query('BEGIN');
  const r = await db.query('SELECT demo_seed($1) AS r', [sites]);
  await db.query('COMMIT');
  console.log('demo-seed: done', JSON.stringify(r.rows[0].r));
} catch (e) {
  try { await db.query('ROLLBACK'); } catch { /* not in a transaction */ }
  console.error('demo-seed: failed,', e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
