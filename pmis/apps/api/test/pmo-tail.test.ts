import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Batch 1D path C static gates: doors registered, SQL rules, bilingual keys. */
const root = join(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('pmo-tail (1D-C)', () => {
  it('registers the tail controller and service in app.module', () => {
    const m = read('apps/api/src/app.module.ts');
    expect(m).toContain('PmoTailController');
    expect(m).toContain('PmoTailService');
  });
  it('demand drain forces creation and copies project facts (PMO-15)', () => {
    const sql = read('db/sql/202612310701_pmo_demand_force_copy.sql');
    expect(sql).toContain('p_force boolean');
    expect(sql).toContain('pmo_demand_create_project(r.demand_id, public.app_actor(), true)');
    expect(sql).toContain("relkind IN ('r','p')");
  });
  it('activation packs preview/apply/undo + health (SET-08/21)', () => {
    const sql = read('db/sql/202612310702_activation_packs_health.sql');
    for (const fn of ['setting_activation_check', 'activation_pack_preview', 'activation_pack_apply', 'activation_pack_undo', 'settings_health_run'])
      expect(sql).toContain(fn);
  });
  it('AI actions scope compares the project code (SET-16)', () => {
    const sql = read('db/sql/202612310702_activation_packs_health.sql');
    expect(sql).toContain('scope_project IN (code, p_project::text)');
  });
  it('SQL carries no banned patterns', () => {
    for (const n of ['202612310701_pmo_demand_force_copy', '202612310702_activation_packs_health',
      '202612310703_wbs_templates_content_vendor', '202612310704_milestone_ledger_launch_cards',
      '202612310705_settings_health_job_gate_presets']) {
      const sql = read(`db/sql/${n}.sql`);
      expect(sql).not.toContain('pg_get_functiondef');
      // no placeholder text
    }
  });
  it('prisma mirrors are byte-identical to db/sql', () => {
    for (const n of ['202612310701_pmo_demand_force_copy', '202612310702_activation_packs_health',
      '202612310703_wbs_templates_content_vendor', '202612310704_milestone_ledger_launch_cards',
      '202612310705_settings_health_job_gate_presets']) {
      expect(read(`apps/api/prisma/migrations/${n}/migration.sql`)).toBe(read(`db/sql/${n}.sql`));
    }
  });
});
