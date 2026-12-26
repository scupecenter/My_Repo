import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { offlineConflict, offlineKindClass } from '../src/connect-mobile/offline-draft.rules';

describe('item 45 offline drafts', () => {
  it('draft kinds only for field capture', () => {
    expect(offlineKindClass('ticket_draft')).toBe('draft');
    expect(offlineKindClass('qr_scan_draft')).toBe('draft');
  });
  it('sovereign operations are online only', () => {
    for (const k of ['pac_accept', 'fac_accept', 'custody_transfer', 'retention_release', 'ptw_lift', 'loto_remove']) {
      expect(offlineKindClass(k)).toBe('online_only');
    }
  });
  it('is wired into the real sync door and service, not a dead rules file', () => {
    const sql = readFileSync(resolve(__dirname, '../../../db/sql/999749_om_workspace_mobile_qr.sql'), 'utf8');
    const svc = readFileSync(resolve(__dirname, '../src/connect-mobile/connect-mobile.service.ts'), 'utf8');
    expect(sql).toContain("'pac_accept','fac_accept','custody_transfer','retention_release'");
    expect(sql).toContain("'qr_scan_draft','inspection_draft','readiness_draft'");
    expect(svc).toContain('offlineKindClass(a.kind)');
    expect(svc).toContain('kind_class');
  });

  it('one lifecycle door: no parallel transition function or endpoint', () => {
    const sql = readFileSync(resolve(__dirname, '../../../db/sql/999749_om_workspace_mobile_qr.sql'), 'utf8');
    expect(sql).not.toContain('om_workspace_transition');
    const ctrl = readFileSync(resolve(__dirname, '../src/om/om-workspace.controller.ts'), 'utf8');
    expect(ctrl).not.toContain('om-workspace/transition');
    expect(ctrl).toContain('om-workspace/sites/:site_id/lifecycle');
    const svc = readFileSync(resolve(__dirname, '../src/om/om-workspace.service.ts'), 'utf8');
    expect(svc).toContain('om_lifecycle_transition(');
    expect(svc).toContain('om_emit(');
  });

  it('offline door: transient off-state is not ledgered, casts are guarded', () => {
    const sql = readFileSync(resolve(__dirname, '../../../db/sql/999749_om_workspace_mobile_qr.sql'), 'utf8');
    expect(sql).toContain("v_reason = 'offline_sync_off'");
    expect(sql).toContain("'photo_too_large'");
    expect(sql).not.toContain("nullif(p_payload ->> 'base_version', '')::integer");
  });

  it('stale base version conflicts', () => {
    expect(offlineConflict(1, 2)).toBe(true);
    expect(offlineConflict(2, 2)).toBe(false);
    expect(offlineConflict(null, 2)).toBe(false);
  });

  it('conflict/scope/custody/OFF gates are in the real doors', () => {
    const sql749 = readFileSync(resolve(__dirname, '../../../db/sql/999749_om_workspace_mobile_qr.sql'), 'utf8');
    const sql744 = readFileSync(resolve(__dirname, '../../../db/sql/999744_om_workspace_readiness.sql'), 'utf8');
    // existing draft + missing/stale base = conflict, never silent overwrite
    expect(sql749).toContain('v_cur IS NOT NULL AND (v_base IS NULL OR v_base <> v_cur)');
    // client-claimed site/project scope re-checked server-side
    expect(sql749).toContain("'out_of_scope'");
    expect(sql749).toContain("om_actor_can((p_payload ->> 'site_id')::uuid, 'edit')");
    expect(sql749).toContain("app_project_visible((p_payload ->> 'project_id')::uuid)");
    // custody holder must be a project member; contractor must be real
    expect(sql744).toContain('FROM public.project_members m');
    expect(sql744).toContain('FROM public.register_records r');
    expect(sql744).toContain('Site is outside the project scope.');
    // item 47 OFF gate in the saved-views service (writes only, reads stay)
    const svc = readFileSync(resolve(__dirname, '../src/views/saved-views.service.ts'), 'utf8');
    expect(svc).toContain('requireSavedViewsOn');
    expect(svc).toContain("key = 'ui.saved_views'");
    expect(svc).toContain("key = 'ui.command_palette'");
  });
});
