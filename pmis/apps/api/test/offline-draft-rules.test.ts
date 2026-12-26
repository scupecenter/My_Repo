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

  it('one lifecycle door: workspace transition delegates, no parallel logic', () => {
    const sql = readFileSync(resolve(__dirname, '../../../db/sql/999749_om_workspace_mobile_qr.sql'), 'utf8');
    const fn = sql.slice(sql.indexOf('om_workspace_transition('), sql.indexOf('-- Escalation'));
    expect(fn).toContain('om_lifecycle_transition(p_site, p_to');
    expect(fn).not.toContain('INSERT INTO public.om_site_lifecycle');
    expect(fn).not.toContain('om_next_stage');
  });

  it('stale base version conflicts', () => {
    expect(offlineConflict(1, 2)).toBe(true);
    expect(offlineConflict(2, 2)).toBe(false);
    expect(offlineConflict(null, 2)).toBe(false);
  });
});
