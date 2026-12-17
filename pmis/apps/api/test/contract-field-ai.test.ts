import { describe, expect, it } from 'vitest';
import {
  CONTRACT_FIELD_AI_DEFAULTS, diffClauses, dueObligationAlerts, ocrReview, photoQc,
  syncDecision, validateCoverage, validateSpatialPlan,
} from '../src/reports/contract-field-ai.rules';

describe('AI-06.02/03/06 + AI-08.02/03/04/05 (off by default)', () => {
  it('defaults off; contract diff finds added/removed/changed, invents nothing', () => {
    expect(Object.values(CONTRACT_FIELD_AI_DEFAULTS).every((s) => s.enabled === false)).toBe(true);
    const d = diffClauses(
      [{ key: 'price', title: 'Price', value: '100', page: 2 }, { key: 'old', title: 'Old', value: 'x', page: 3 }],
      [{ key: 'price', title: 'Price', value: '120', page: 2 }, { key: 'sla', title: 'SLA', value: '99', page: 4 }],
    );
    expect(d.changed).toEqual([{ key: 'price', from: '100', to: '120', page: 2 }]);
    expect(d.added.map((c) => c.key)).toEqual(['sla']);
    expect(d.removed.map((c) => c.key)).toEqual(['old']);
    expect(d.interpretation_is_fact).toBe(false);
  });
  it('obligation alerts only after human-approved extraction', () => {
    const r = dueObligationAlerts([
      { key: 'o1', kind: 'expiry', due: '2026-12-20T00:00:00Z', extraction_approved_by: 'u1', citation_page: 5 },
      { key: 'o2', kind: 'payment', due: '2026-12-20T00:00:00Z', citation_page: 6 },
      { key: 'o3', kind: 'renewal', due: '2027-06-01T00:00:00Z', extraction_approved_by: 'u1', citation_page: 7 },
    ], '2026-12-14T00:00:00Z', 30);
    expect(r.alerts.map((o) => o.key)).toEqual(['o1']);
    expect(r.withheld_unapproved).toEqual(['o2']);
  });
  it('OCR uncertain spans highlighted; original scan is the reference', () => {
    const r = ocrReview([{ text: 'واضح', confidence: 0.98, page: 1 }, { text: 'غامض', confidence: 0.5, page: 1 }]);
    expect(r.accepted).toHaveLength(1); expect(r.uncertain).toHaveLength(1);
    expect(r.reference).toBe('original_scan');
  });
  it('photo QC flags duplicate/GPS/time/quality for review, strips private EXIF', () => {
    const visit = { lat: 32.9, lon: 13.18, from: '2026-12-14T08:00:00Z', to: '2026-12-14T12:00:00Z' };
    const bad = photoQc({ hash: 'h1', gps: { lat: 33.5, lon: 13.18 }, taken_at: '2026-12-13T08:00:00Z', width: 400, height: 300, exif_keys: ['gps', 'make'] }, ['h1'], visit);
    expect(bad.flags).toEqual(expect.arrayContaining(['duplicate_of_previous', 'gps_outside_visit', 'time_outside_visit', 'quality_low']));
    expect(bad.silent_reject).toBe(false); expect(bad.strip_exif).toEqual(['gps']);
    const good = photoQc({ hash: 'h2', gps: { lat: 32.9, lon: 13.18 }, taken_at: '2026-12-14T09:00:00Z', width: 1920, height: 1080, exif_keys: [] }, ['h1'], visit);
    expect(good.flags).toEqual([]);
  });
  it('spatial plan and coverage are GIS-computed with provenance; offline sync checks conflicts', () => {
    expect(validateSpatialPlan({ layers: ['sites'], filters: [], aggregation: 'count', executor: 'gis_engine', citation_required: true })).toEqual([]);
    expect(validateCoverage({ percent: 72, source: 'gis:coverage_v3', as_of: '2026-12-01', assumptions: ['radius 5km'], uncertainty_percent: 4, computed_by: 'gis_engine' })).toEqual([]);
    expect(validateCoverage({ percent: 72, source: '', as_of: '', assumptions: [], uncertainty_percent: 0, computed_by: 'model' }).length).toBeGreaterThan(0);
    expect(syncDecision({ local_id: 'l1', captured_at: '2026-12-14T09:00:00Z', tags: [], local_version: 1 }).action).toBe('upload');
    const c = syncDecision({ local_id: 'l1', captured_at: '2026-12-14T09:00:00Z', tags: [], local_version: 1, server_version: 2 });
    expect(c.action).toBe('conflict_review'); expect(c.final_decision_by_ai).toBe(false);
  });
});
