import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** G10 (migration 4216): the shape of the generic ready notices, read from the migration itself (no database). */
const sql = readFileSync(join(__dirname, '../../../db/sql/4216_ready_notify_generic.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '../prisma/migrations/4216_ready_notify_generic/migration.sql'), 'utf8');

describe('4216 ready notices', () => {
  it('is additive, mirrored and adds no table, trigger, grant or permission', () => {
    expect(mirror).toBe(sql);
    expect(sql).not.toMatch(/DROP\s+(TABLE|COLUMN)|CREATE\s+TABLE|ALTER\s+TABLE|INSERT\s+INTO\s+(permissions|roles)/i);
    expect(sql.match(/CREATE TRIGGER/g)?.length).toBe(4); // the host trigger (re-created with a wider WHEN) and the three guarded-key triggers of the setting
  });
  it('guards the setting key against the generic settings door', () => {
    for (const t of ['b_settings_ready_notify', 'b_settings_ready_notify_update', 'b_settings_ready_notify_delete']) expect(sql).toContain(`CREATE TRIGGER ${t} `);
    expect(sql.match(/EXECUTE FUNCTION settings_guarded_keys\(\)/g)?.length).toBe(3);
  });
  it('seeds the Optical fiber rule on and the proposals off', () => {
    expect(sql).toContain("'procurement_hlc_ready', 'enabled', true");
    expect(sql).toContain("'enabled', false, 'source_register', 'procurement'");
    for (const r of ['warehouse', 'quality', 'dismantle', 'issues']) expect(sql).toContain(`'${r}'`);
  });
  it('writes through the guarded door with reason, If-Match and audit', () => {
    expect(sql).toContain("calc_require_admin('admin.settings', true)");
    expect(sql).toContain('calc_require_reason(p_reason)');
    expect(sql).toContain("wf_err('precondition_failed')");
    expect(sql).toContain("'ready_notify_update'");
  });
  it('keeps the old skip: the optical fiber register is one per site, and a site with a current optical fiber record gets no notice', () => {
    const core = readFileSync(join(__dirname, '../prisma/migrations/0019_registers_core/migration.sql'), 'utf8');
    expect(core).toMatch(/\('hlc',\s+'HLC fiber',[^\n]*'register',\s+true,\s+false,/); // site_scoped true, multiple_per_site false
    expect(core).toContain("register_records_one_per_site_idx ON register_records (register_key, site_id) WHERE version_no = 1 AND state <> 'voided' AND register_key IN ('gecol', 'hlc')");
    expect(sql).toContain("IF NOT multi AND EXISTS (SELECT 1 FROM public.register_records x WHERE x.register_key = rule ->> 'target_register' AND x.site_id = n.site_id AND x.is_current AND x.state <> 'voided') THEN CONTINUE; END IF;");
  });
  it('keeps the 0174 guards and the notice kind', () => {
    for (const g of ['app_is_seeding()', 'historical_direct_approved', 'n.site_id IS NULL', 'h.user_id <> actor']) expect(sql).toContain(g);
    expect(sql).toContain("'register_assigned'");
    expect(sql).toContain('reg_entry_holders(rule');
  });
  it('proposes the invoices, meetings and contract_boq derive rules disabled', () => {
    for (const k of ['invoices_procurement_pr_no', 'invoices_procurement_po_wo_no', 'meetings_procurement_contractor', 'contract_boq_procurement_contractor']) expect(sql).toContain(`'${k}'`);
    expect(sql.match(/'enabled', false, 'target_register'/g)?.length).toBe(5);
  });
});
