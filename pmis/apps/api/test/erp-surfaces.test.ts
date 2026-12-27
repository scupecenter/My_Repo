import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPORTS, reportByKey, sourceKindOf } from '../src/reports/report-catalogue';

/**
 * Point 9 surface currency for the ERP packages (19/20/21/22/31/47, #3336):
 * every ERP door is present in OpenAPI + the generated web schema + the web
 * mock registry, the Report Center catalogue actually runs erp_sync_overview,
 * Mobile actually consumes the mobile-summary door, Web actually reads the
 * entities/records/report/relations doors, and relations-map names the ERP
 * relations. Counts and links only on Mobile/Report; never a secret.
 */
const root = join(__dirname, '..', '..', '..');
const read = (...p: string[]) => readFileSync(join(root, ...p), 'utf8');
const openapi = read('contracts', 'openapi.yaml');
const schema = read('apps', 'web', 'src', 'api', 'schema.d.ts');
const mock = read('apps', 'web', 'src', 'mocks', 'realApi.ts');
const webSettings = read('apps', 'web', 'src', 'api', 'settings.ts');
const webPage = read('apps', 'web', 'src', 'pages', 'settings', 'ExternalIntegrations.tsx');
const reportsSvc = readFileSync(join(__dirname, '..', 'src', 'reports', 'reports.service.ts'), 'utf8');
const mobile = read('apps', 'connectmobile', 'src', 'erp-summary.ts');
const mobileIndex = read('apps', 'connectmobile', 'src', 'index.ts');
const relationsMap = read('docs', 'reference', 'relations-map.md');

const DOORS = [
  'status', 'items', 'entities', 'records', 'framework', 'deliveries',
  'deliveries/{id}/resend', 'report', 'mobile-summary', 'relations',
  'test', 'run', 'connection',
] as const;

describe('erp point-9 surfaces (#3336 packages 19/20/21/22/31/47)', () => {
  it('OpenAPI, generated web schema and web mock carry every ERP door', () => {
    for (const door of DOORS) {
      expect(openapi, `openapi ${door}`).toContain(`/integrations/erp/${door}:`);
      expect(schema, `schema ${door}`).toContain(`"/integrations/erp/${door}"`);
      expect(mock, `mock ${door}`).toContain(`/integrations/erp/${door.replace('{id}', ':id')}`);
    }
  });

  it('Report Center catalogue runs erp_sync_overview from erp_report_json under admin.settings', () => {
    const def = reportByKey('erp_sync_overview');
    expect(def).toBeDefined();
    expect(def!.group).toBe('finance');
    expect(sourceKindOf(def!)).toBe('erp_sync');
    expect(REPORTS.filter((r) => r.key === 'erp_sync_overview')).toHaveLength(1);
    expect(reportsSvc).toContain('erpSyncRun');
    expect(reportsSvc).toContain('erp_report_json()');
    expect(reportsSvc).toContain("requireAdmin('admin.settings', 'view')");
    expect(reportsSvc).toContain("isAdmin('admin.settings', 'view')");
  });

  it('Mobile consumes the mobile-summary door, counts only, no secret field', () => {
    expect(mobile).toContain('/integrations/erp/mobile-summary');
    expect(mobile).toContain('erpMobileSummaryCard');
    expect(mobile).not.toMatch(/secret|token|password/i);
    expect(mobileIndex).toContain("export * from './erp-summary.js';");
  });

  it('Web reads entities/records/report/relations and renders them in Settings', () => {
    for (const door of ['entities', 'records', 'report', 'relations']) {
      expect(webSettings, `hook ${door}`).toContain(`/integrations/erp/${door}`);
    }
    expect(webPage).toContain('useErpEntities');
    expect(webPage).toContain('useErpRelations');
    expect(webPage).toContain('useErpReport');
    expect(webPage).toContain('data-testid="erp-surfaces"');
  });

  it('relations-map names the ERP entities, sync links and report source', () => {
    expect(relationsMap).toContain('erp_sync_overview');
    expect(relationsMap).toContain('erp_entity_records');
    expect(relationsMap).toContain('erp_relations_json');
    expect(relationsMap).toContain('erp_mobile_summary_json');
  });
});
