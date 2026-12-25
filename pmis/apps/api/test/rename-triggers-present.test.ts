import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Rename of grid_power/optical_fiber to grid_power/optical_fiber (migration 7500): the workflow objects of both registers are all still there, enabled, and none carries an old name.
 *  The names are the ones main had before the rename, mapped one to one (462 triggers and 24 functions compared on a database built from main). */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

const TRIGGERS = ['b_optical_fiber_approval_guard', 'b_p4b_grid_power_approval', 'b_reg_optical_fiber_link_pr', 'custom_validate_grid_power', 'custom_validate_optical_fiber', 'optical_fiber_pr_links_new_version'];
const FUNCTIONS = ['admin_save_grid_power_order_warnings', 'grid_power_field_label', 'grid_power_order_cfg', 'grid_power_order_warnings', 'grid_power_order_warnings_json', 'mina_route_grid_power', 'optical_fiber_approval_guard', 'optical_fiber_c3_close', 'optical_fiber_c3_sync', 'optical_fiber_exception_allowed', 'optical_fiber_exec_field', 'optical_fiber_legacy_to_drafts', 'optical_fiber_links_of', 'optical_fiber_pr_gate', 'optical_fiber_pr_links_copy', 'optical_fiber_pr_set', 'optical_fiber_pr_status', 'optical_fiber_pr_view', 'optical_fiber_purchase_applies', 'optical_fiber_scope_links', 'optical_fiber_set_pr_links', 'p4b_grid_power_approval', 'reg_optical_fiber_link_pr', 'reg_optical_fiber_pr'];

describe('renamed workflow objects still exist and are enabled', () => {
  it('every trigger of both registers is present and enabled (O = fires always)', async () => {
    const r = await db.query(`SELECT t.tgname, t.tgenabled FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace AND t.tgname = ANY($1) ORDER BY 1`, [TRIGGERS]);
    expect(r.rows.map((x) => x.tgname)).toEqual([...TRIGGERS].sort());
    for (const x of r.rows) expect(x.tgenabled).toBe('O');
  });
  it('every function is present, and legacy names occur only in the approved ready-notice message alias', async () => {
    const r = await db.query(`SELECT proname FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = ANY($1) ORDER BY 1`, [FUNCTIONS]);
    expect(r.rows.map((x) => x.proname)).toEqual([...FUNCTIONS].sort());
    // 9777 keeps this one quoted message key for existing ready-notice configurations.
    const readyNotify = await db.query<{ body: string }>(`SELECT prosrc AS body
      FROM pg_proc WHERE oid = 'public.reg_ready_notify_apply(uuid)'::regprocedure`);
    expect(readyNotify.rows).toHaveLength(1);
    expect(readyNotify.rows[0]!.body).toContain(`rule ->> 'message_key' IN ('optical_fiber_ready', 'optical_fiber_ready') THEN title := 'Procurement approved: Optical fiber execution data can be entered'`);
    const old = await db.query(`SELECT proname FROM pg_proc
      WHERE pronamespace = 'public'::regnamespace AND prokind IN ('f', 'p') AND (proname ~* 'grid_power|optical_fiber' OR
        (CASE WHEN oid = 'public.reg_ready_notify_apply(uuid)'::regprocedure
          THEN replace(pg_get_functiondef(oid), quote_literal('optical_fiber_ready'), '')
          ELSE pg_get_functiondef(oid) END) ~* 'grid_power|optical_fiber')`);
    expect(old.rows).toEqual([]);
    const trg = await db.query(`SELECT g.tgname FROM pg_trigger g WHERE NOT g.tgisinternal AND pg_get_triggerdef(g.oid) ~* 'grid_power|optical_fiber'`);
    expect(trg.rows).toEqual([]);
  });
});
