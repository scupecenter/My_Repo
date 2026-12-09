-- Run against a database built from apps/api/prisma/migrations (PostgreSQL 16). Everything rolls back. Expected: 1 ok, 2 approval_limit_exceeded, 3 ok, 4 ok, 5 ok.
\set ON_ERROR_STOP off
BEGIN;
INSERT INTO users (id,email,display_name,updated_at) VALUES ('00000000-0000-0000-0000-0000000000a1','a@x.test','A',now()),('00000000-0000-0000-0000-0000000000b2','b@x.test','B',now());
INSERT INTO roles (code,name_en,name_ar) VALUES ('FIN_MGR','Finance Manager','x') RETURNING id \gset r_
INSERT INTO user_role_assignments (user_id, role_id) VALUES ('00000000-0000-0000-0000-0000000000a1', :'r_id');
INSERT INTO register_records (entity_id,register_key,state,is_current,is_global,data) VALUES (gen_random_uuid(),'approval_limits','approved',true,true,'{"limit_scope":"Invoice","amount_from":1000,"amount_to":10000,"approver_role":"Finance Manager"}');
INSERT INTO register_records (id,entity_id,register_key,state,current_level,is_global,data) VALUES ('00000000-0000-0000-0000-0000000000c1',gen_random_uuid(),'invoices','in_approval',2,true,'{"amount":5000}');
INSERT INTO register_records (id,entity_id,register_key,state,current_level,is_global,data) VALUES ('00000000-0000-0000-0000-0000000000c2',gen_random_uuid(),'invoices','in_approval',2,true,'{"amount":500}');
SELECT 'levels', reg_levels('00000000-0000-0000-0000-0000000000c1'), wf_kind(reg_levels('00000000-0000-0000-0000-0000000000c1'),2);
SAVEPOINT s0;
\echo 1. OFF, over limit, unlisted approver: expect OK
INSERT INTO register_level_actors (record_id,level,user_id,how) VALUES ('00000000-0000-0000-0000-0000000000c1',2,'00000000-0000-0000-0000-0000000000b2','acted');
ROLLBACK TO s0;
UPDATE settings SET value='{"enabled": true}' WHERE key='approval_limits';
SAVEPOINT s1;
\echo 2. ON, unlisted approver B, 5000: expect approval_limit_exceeded
INSERT INTO register_level_actors (record_id,level,user_id,how) VALUES ('00000000-0000-0000-0000-0000000000c1',2,'00000000-0000-0000-0000-0000000000b2','acted');
ROLLBACK TO s1;
\echo 3. ON, listed role holder A, 5000: expect OK
INSERT INTO register_level_actors (record_id,level,user_id,how) VALUES ('00000000-0000-0000-0000-0000000000c1',2,'00000000-0000-0000-0000-0000000000a1','acted');
ROLLBACK TO s1;
\echo 4. ON, B, 500 (below every band): expect OK
INSERT INTO register_level_actors (record_id,level,user_id,how) VALUES ('00000000-0000-0000-0000-0000000000c2',2,'00000000-0000-0000-0000-0000000000b2','acted');
ROLLBACK TO s1;
\echo 5. ON, B acting under a delegation from A: expect OK
INSERT INTO users (id,email,display_name,updated_at) VALUES ('00000000-0000-0000-0000-0000000000d4','s@x.test','S',now());
UPDATE users SET status='active' WHERE id='00000000-0000-0000-0000-0000000000d4';
INSERT INTO groups (name,is_system_admins) VALUES ('SA_T',true);
INSERT INTO group_members (group_id,user_id) SELECT id,'00000000-0000-0000-0000-0000000000d4' FROM groups WHERE is_system_admins AND is_active LIMIT 1;
INSERT INTO delegations (id,from_user_id,target_kind,target_user_id,is_full,all_regions,valid_from) VALUES ('00000000-0000-0000-0000-0000000000e1','00000000-0000-0000-0000-0000000000d4','user','00000000-0000-0000-0000-0000000000a1',true,true,now()-interval '1 day');
INSERT INTO delegations (from_user_id,target_kind,target_user_id,parent_delegation_id,is_full,all_regions,valid_from) VALUES ('00000000-0000-0000-0000-0000000000a1','user','00000000-0000-0000-0000-0000000000b2','00000000-0000-0000-0000-0000000000e1',true,true,now()-interval '1 day');
SELECT 'effective', count(*) FROM app_user_delegations('00000000-0000-0000-0000-0000000000b2');
INSERT INTO register_level_actors (record_id,level,user_id,how) VALUES ('00000000-0000-0000-0000-0000000000c1',2,'00000000-0000-0000-0000-0000000000b2','acted');
ROLLBACK;
