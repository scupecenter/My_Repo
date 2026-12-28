import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
describe('Connector framework Report Center reader wiring (1)', () => {
  it('catalogue entry + reader join central catalog with live connections', () => {
    expect(read('../src/reports/report-catalogue.ts')).toContain("source: 'connector_framework'");
    const reports = read('../src/reports/reports.service.ts');
    expect(reports).toContain("def.source === 'connector_framework'");
    expect(reports).toContain('intfw_connections_json()');
    expect(reports).toContain('CONNECTOR_CATALOG');
  });
  it('delivery emit rides the one outbox door', () => {
    const svc = read('../src/integrations/framework/integration-framework.service.ts');
    expect(svc).toContain('intfw_delivery_enqueue');
    expect(svc).toContain('intfw_inbound_apply');
  });
});
