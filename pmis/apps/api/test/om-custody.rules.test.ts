import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  OM_CUSTODY_AI, custodyShapeError, hierarchyShapeError, latestCustody,
  omEscalationForbidden,
} from '../src/om/custody.rules';

/** O&M/ALM PR2 (999721): negative shape tests; DB cases live in om-site-hierarchy-custody.test.ts. */
const SITE = '00000000-0000-4000-8000-000000000001';
const PARENT = '00000000-0000-4000-8000-000000000002';
const CUSTOMER = '00000000-0000-4000-8000-000000000003';

describe('om hierarchy/custody rules (999721)', () => {
  it('AI is proposal-only, can_execute=false', () => {
    expect(OM_CUSTODY_AI.can_execute).toBe(false);
    expect(OM_CUSTODY_AI.approval).toBe('human');
  });

  it('negative: self-parent, root mismatch and verified root without customer', () => {
    expect(hierarchyShapeError({ site_id: SITE, parent_site_id: SITE })).toBe('self_parent');
    expect(hierarchyShapeError({ site_id: SITE, node_class: 'site' })).toBe('root_without_parent');
    expect(hierarchyShapeError({ site_id: SITE, parent_site_id: PARENT, node_class: 'root' }))
      .toBe('root_with_parent');
    expect(hierarchyShapeError({ site_id: SITE, verify: true })).toBe('customer_required_at_root');
    expect(hierarchyShapeError({ site_id: SITE, verify: true, customer_id: CUSTOMER })).toBeNull();
    expect(hierarchyShapeError({ site_id: SITE, parent_site_id: PARENT, node_class: 'sub_site' }))
      .toBeNull();
  });

  it('negative: unknown discipline, OM without operational party or evidence', () => {
    expect(custodyShapeError({ discipline: 'unknown_x' })).toBe('discipline');
    expect(custodyShapeError({ discipline: 'te', custody_phase: 'OM' }))
      .toBe('operational_custody_required');
    expect(custodyShapeError({
      discipline: 'te', custody_phase: 'OM', operational_custody_party_id: CUSTOMER,
    })).toBe('evidence_required');
    expect(custodyShapeError({
      discipline: 'te', custody_phase: 'OM', operational_custody_party_id: CUSTOMER,
      evidence_ref: 'PAC-1', contract_owner_party_id: PARENT,
    })).toBeNull();
    expect(custodyShapeError({ discipline: 'all' })).toBeNull();
  });

  it('latest state is per (site, discipline), newest effective_at then seq', () => {
    const rows = [
      { discipline: 'te', effective_at: '2026-12-01T00:00:00Z', seq: 1 },
      { discipline: 'te', effective_at: '2026-12-02T00:00:00Z', seq: 2 },
      { discipline: 'te', effective_at: '2026-12-02T00:00:00Z', seq: 3 },
      { discipline: 'civil', effective_at: '2026-12-03T00:00:00Z', seq: 4 },
    ];
    expect(latestCustody(rows, 'te')?.seq).toBe(3);
    expect(latestCustody(rows, 'power')).toBeNull();
  });

  it('negative: dynamic OM_* role cannot escalate to admin/break-glass scope', () => {
    expect(omEscalationForbidden({ code: 'OM_CUSTOM', all_regions: true })).toBe(true);
    expect(omEscalationForbidden({ code: 'OM_CUSTOM', all_modules: true })).toBe(true);
    expect(omEscalationForbidden({ code: 'OM_CUSTOM', actions: ['administer'] })).toBe(true);
    expect(omEscalationForbidden({ code: 'OM_CUSTOM', actions: ['manage_users'] })).toBe(true);
    expect(omEscalationForbidden({ code: 'OM_CUSTOM', modules: ['admin.settings'] })).toBe(true);
    expect(omEscalationForbidden({
      code: 'OM_ENGINEER', actions: ['view', 'edit'], modules: ['sites'],
    })).toBe(false);
  });

  it('wiring: controller, service doors and app module name the 999721 doors only', () => {
    const svc = readFileSync(resolve(__dirname, '../src/om/custody.service.ts'), 'utf8');
    for (const door of ['om_settings_json()', 'admin_save_om_settings', 'om_site_hierarchy_json',
      'om_site_hierarchy_set', 'om_custody_state_json', 'om_custody_transfer_record',
      'om_custody_history_json']) {
      expect(svc).toContain(door);
    }
    expect(svc).not.toContain('tenant_id');
    const app = readFileSync(resolve(__dirname, '../src/app.module.ts'), 'utf8');
    expect(app).toContain('OmCustodyController');
    expect(app).toContain('OmCustodyService');
  });
});
