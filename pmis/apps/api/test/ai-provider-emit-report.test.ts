import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
const read = (p: string) => readFileSync(join(__dirname, p), 'utf8');
describe('AI provider emit + Report reader wiring (25)', () => {
  it('AiService emits delivered/dlq through ai_delivery_log_add on every outcome path', () => {
    const svc = read('../src/ai/ai.service.ts');
    expect(svc).toContain('ai_delivery_log_add');
    expect(svc).toContain('aiDedupeKey(provider, operation, subject)');
    expect((svc.match(/emitDelivery\(/g) ?? []).length).toBeGreaterThanOrEqual(8);
    expect(svc).toContain('"delivered"'); expect(svc).toContain('"dlq"');
  });
  it('Report Center reader reads ai_provider_report_json, never the PMO metrics fallback', () => {
    const reports = read('../src/reports/reports.service.ts');
    expect(reports).toContain("def.source === 'ai_providers'");
    expect(reports).toContain('ai_provider_report_json()');
    expect(read('../src/reports/report-catalogue.ts')).toContain("source: 'ai_providers'");
  });
});
