/* global URL, console */
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
// Optional isolated SQL fixture runner: npm install --no-save @electric-sql/pglite, then node test/dashboard-flow-sql.local.mjs.
// This tests metric math, not production access controls or full migration replay.
const db = new PGlite();
await db.exec(`
CREATE ROLE pmis_definer;
CREATE TABLE settings(key text primary key,value jsonb,description text,updated_at timestamptz,updated_by uuid);
CREATE TABLE stage_definitions(id uuid,code text,workflow_id uuid);
CREATE TABLE task_definitions(id uuid,stage_id uuid,is_milestone_task boolean);
CREATE TABLE task_instances(site_id uuid,task_def_id uuid,admin_override boolean,is_na boolean,state text,actual_start date);
CREATE FUNCTION cal_today() RETURNS date LANGUAGE sql AS $$ SELECT DATE '2026-12-01' $$;
CREATE FUNCTION dash_actor_scope(OUT scope integer[],OUT issue_scope integer[],OUT issues_ok boolean) LANGUAGE sql AS $$ SELECT NULL::integer[],NULL::integer[],true $$;
CREATE FUNCTION dash_wd(a date,b date) RETURNS int LANGUAGE sql AS $$ SELECT count(*)::int FROM generate_series(a+1,b,'1 day') d WHERE extract(isodow FROM d) < 6 $$;
CREATE FUNCTION dash_build_view(v text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN CREATE TEMP TABLE IF NOT EXISTS _dviewms(code text); CREATE TEMP TABLE IF NOT EXISTS _dview(id uuid); END $$;
CREATE FUNCTION dash_core(date,integer[],integer,text,text,text,boolean,uuid,text[],date,text,integer[],boolean,text) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
 CREATE TEMP TABLE _dsite(id uuid,cancelled boolean,wf uuid);
 INSERT INTO _dsite VALUES('00000000-0000-0000-0000-000000000001',false,'00000000-0000-0000-0000-000000000010'),('00000000-0000-0000-0000-000000000002',false,'00000000-0000-0000-0000-000000000010'),('00000000-0000-0000-0000-000000000003',false,'00000000-0000-0000-0000-000000000010');
 CREATE TEMP TABLE _dms(site_id uuid,code text,seq integer,stream_code text,state text,d date);
 INSERT INTO _dms VALUES
 ('00000000-0000-0000-0000-000000000001','MS4',4,'CW','done','2026-11-20'),
 ('00000000-0000-0000-0000-000000000001','MS6',6,'TE','done','2026-11-30'),
 ('00000000-0000-0000-0000-000000000002','MS6',6,'TE','done','2026-12-01'),
 ('00000000-0000-0000-0000-000000000003','MS4',4,'CW','done','2026-12-01'),
 ('00000000-0000-0000-0000-000000000003','MS6',6,'TE','done','2026-11-25');
 CREATE TEMP TABLE _dtask(state text,done_date date,admin_override boolean);
 INSERT INTO _dtask VALUES('approved','2026-11-30',false),('approved','2026-11-30',true),('open','2026-11-30',false);
 RETURN '{}'::jsonb;
END $$;
CREATE FUNCTION calc_require_admin(text,boolean) RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE FUNCTION calc_require_reason(text) RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE FUNCTION calc_err(text,jsonb) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'invalid'; END $$;
CREATE FUNCTION wf_err(text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'stale'; END $$;
CREATE FUNCTION wf_err(text,jsonb) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'invalid'; END $$;
CREATE FUNCTION reg_err_item(text,text,text) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$;
CREATE FUNCTION app_actor() RETURNS uuid LANGUAGE sql AS $$ SELECT '00000000-0000-0000-0000-000000000099'::uuid $$;
CREATE FUNCTION log_audit_write(text,text,text,jsonb,jsonb,text) RETURNS void LANGUAGE sql AS $$ SELECT $$;
INSERT INTO stage_definitions VALUES('00000000-0000-0000-0000-000000000020','MS6','00000000-0000-0000-0000-000000000010');
INSERT INTO task_definitions VALUES('00000000-0000-0000-0000-000000000030','00000000-0000-0000-0000-000000000020',true);
INSERT INTO task_instances VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000030',false,false,'approved','2026-11-20'),('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000030',false,false,'approved','2026-11-27');
`);
await db.exec(fs.readFileSync(new URL('../../../db/sql/202701021614_dashboard_flow.sql', import.meta.url),'utf8'));
// Test harness executes as its original owner, not as the restricted app role. Real access guards are covered separately.
await db.exec('ALTER FUNCTION dash_flow(date,integer,text,text,text,boolean,text,integer) OWNER TO postgres');
const {rows} = await db.query(`SELECT dash_flow(NULL,NULL,NULL,NULL,NULL,true,NULL,2) AS j`);
const j = rows[0].j;
if(j.throughput.length!==2 || j.throughput[1].sites!==2 || j.throughput[1].tasks!==1 || !j.throughput[1].partial) throw Error(JSON.stringify(j));
if(j.lead.n!==1 || j.lead.excluded!==2 || j.lead.median_wd!==6) throw Error(JSON.stringify(j.lead));
const c=j.cycle.find(x=>x.code==='MS6'); if(c.n!==1 || c.excluded!==2 || c.median_wd!==6) throw Error(JSON.stringify(c));
await db.exec('ALTER FUNCTION flow_settings_json() OWNER TO postgres');
const cfg=(await db.query('SELECT flow_settings_json() AS j')).rows[0].j;
if(cfg.weeks!==12 || !cfg.enabled || cfg.version!==0) throw Error(JSON.stringify(cfg));
console.log('PASS: SQL compiles; weekly sites/tasks, partial week, missing/reversed pairs, working-day median, zero settings defaults');
await db.close();
