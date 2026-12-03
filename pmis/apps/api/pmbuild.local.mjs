import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import * as argon2 from 'argon2';
const [,, dbName, budgetSec] = process.argv;
const adminUrl = process.env.TEST_PG_ADMIN_URL;
const appPassword = process.env.TEST_PG_APP_PASSWORD;
const API_ROOT = process.cwd();
const REPO_PMIS = API_ROOT + '/../..';
const budget = (parseInt(budgetSec)||100)*1000; const t0 = Date.now();
const admin = new Client({ connectionString: adminUrl });
await admin.connect();
await admin.query(`CREATE DATABASE ${dbName}`).catch(e=>{ if(!/already exists/.test(e.message)) throw e; });
await admin.query("SELECT 1 FROM pg_roles WHERE rolname='pmis_app'").then(async r=>{ if(r.rowCount===0) await admin.query(`CREATE ROLE pmis_app LOGIN PASSWORD '${appPassword}'`); });
await admin.end();
const u = new URL(adminUrl); u.pathname = `/${dbName}`;
const db = new Client({ connectionString: u.toString() });
await db.connect();
await db.query('CREATE TABLE IF NOT EXISTS _build_steps (step text PRIMARY KEY)');
const done = new Set((await db.query('SELECT step FROM _build_steps')).rows.map(r=>r.step));
const dirs = readdirSync(join(API_ROOT,'prisma','migrations'),{withFileTypes:true}).filter(d=>d.isDirectory()&&/^0/.test(d.name)).map(d=>d.name).sort();
let applied=0;
for (const d of dirs) {
  if (done.has(d)) continue;
  if (Date.now()-t0 > budget) { console.log('BUDGET_OUT applied='+applied); await db.end(); process.exit(2); }
  try { await db.query(readFileSync(join(API_ROOT,'prisma','migrations',d,'migration.sql'),'utf8')); }
  catch(e){ throw new Error('migration '+d+' failed: '+e.message); }
  await db.query('INSERT INTO _build_steps VALUES ($1)',[d]); applied++;
}
if (!done.has('grants')) {
  await db.query(readFileSync(join(REPO_PMIS,'db','sql','app_grants.sql'),'utf8'));
  await db.query(`INSERT INTO regions (id, code, name_en) VALUES (1,'TRIPOLI','Region 1'),(2,'MIDDLE','Middle'),(3,'WM','WM'),(4,'ZAWIA','Region 4'),(5,'BENGHAZI','Region 5'),(6,'GM','GM'),(7,'SEBHA','Region 7') ON CONFLICT (id) DO NOTHING`);
  await db.query('UPDATE document_types SET is_active = false WHERE lib_managed');
  await db.query("SELECT app_ctx_key_install('5a1ec0de5e55105c0de7e57a11c0de5e55105c0de7e57a11c0de5e55105c0de7')");
  const hash = await argon2.hash('Bootstrap-Admin-Pass-2026', { type: argon2.argon2id, memoryCost: 4096, timeCost: 2, parallelism: 1 });
  await db.query('SELECT idm_bootstrap_admin($1,$2,$3,$4,$5)', ['bootstrap.admin@example.test','Bootstrap Admin','9001','+218910000001',hash]);
  await db.query('INSERT INTO _build_steps VALUES ($1)',['grants']);
}
console.log('DONE applied='+applied+' total='+dirs.length);
await db.end();
