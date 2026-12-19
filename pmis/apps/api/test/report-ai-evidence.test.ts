import { describe, expect, it } from 'vitest';
import {
  REPORT_AI_EVIDENCE_SETTINGS, coverageResult, defectProposalErrors, evidenceGate,
  faceRecognitionAllowed, fieldSyncDecision, haversineMeters, mapQueryPlanErrors,
  photoQcSignals,
} from '../src/reports/report-ai-evidence.rules';

const visit = {
  lat: 32.9, lng: 13.18,
  starts_at: '2026-12-14T08:00:00Z', ends_at: '2026-12-14T16:00:00Z',
  known_hashes: ['hash-old'],
};

describe('report AI evidence rules (AI-08)', () => {
  it('is off by default and face recognition is never allowed', () => {
    expect(REPORT_AI_EVIDENCE_SETTINGS.enabled).toBe(false);
    expect(REPORT_AI_EVIDENCE_SETTINGS.face_recognition.allowed).toBe(false);
    expect(faceRecognitionAllowed()).toBe(false);
  });

  it('photo QC flags duplicate, GPS, time and quality as review signals only', () => {
    const good = photoQcSignals({
      id: 'p1', content_hash: 'hash-new', lat: 32.9, lng: 13.18,
      taken_at: '2026-12-14T10:00:00Z', quality_score: 0.9,
    }, visit);
    expect(good).toEqual({ signals: [], official_qc: false, requires_human_approval: true });
    const bad = photoQcSignals({
      id: 'p2', content_hash: 'hash-old', lat: 33.5, lng: 13.18,
      taken_at: '2026-12-01T10:00:00Z', quality_score: 0.2,
    }, visit);
    expect(bad.signals).toEqual([
      'duplicate_photo', 'gps_outside_visit', 'time_outside_visit', 'quality_low',
    ]);
    expect(bad.official_qc).toBe(false);
    expect(haversineMeters({ lat: 32.9, lng: 13.18 }, { lat: 32.9, lng: 13.18 })).toBe(0);
  });

  it('defect proposals need label, confidence and position', () => {
    expect(defectProposalErrors({ label: 'rust', confidence: 0.8, position: { x: 0.5, y: 0.5 } }))
      .toEqual([]);
    expect(defectProposalErrors({ label: '', confidence: 2, position: null }))
      .toEqual(['label_required', 'confidence_out_of_range', 'position_required']);
  });

  it('coverage is deterministic, provenance-bound and gap-listing', () => {
    const cells = [
      { id: 'c1', covered: true }, { id: 'c2', covered: true },
      { id: 'c3', covered: false }, { id: 'c4', covered: true },
    ];
    const r = coverageResult({
      cells, source: 'gis-layer-7', as_of: '2026-12-10T00:00:00Z',
      assumptions: ['radius 3km'],
    }, '2026-12-14T00:00:00Z');
    expect(r).toMatchObject({
      ok: true, covered_pct: 75, gap_cell_ids: ['c3'], stale: false,
      computed_by: 'deterministic_engine',
    });
    const refused = coverageResult(
      { cells, source: '', as_of: '', assumptions: [] }, '2026-12-14T00:00:00Z');
    expect(refused.ok).toBe(false);
    expect(refused.covered_pct).toBeNull();
    expect(refused.errors).toEqual(['source_required', 'as_of_required', 'assumptions_required']);
    const stale = coverageResult({
      cells, source: 'gis', as_of: '2026-01-01T00:00:00Z', assumptions: ['radius 3km'],
    }, '2026-12-14T00:00:00Z');
    expect(stale.stale).toBe(true);
  });

  it('map plans declare layers and citation; offline sync never overwrites silently', () => {
    expect(mapQueryPlanErrors({
      layers: ['sites'], filters: {}, citation_source: 'src_sites', as_of: '2026-12-14T00:00:00Z',
    })).toEqual([]);
    expect(mapQueryPlanErrors({ layers: [], filters: {}, citation_source: '', as_of: '' }))
      .toEqual(['layers_required', 'citation_source_required', 'as_of_required']);
    expect(fieldSyncDecision({
      local_version: 2, server_version: 2, local_changed: true, server_changed: true,
    })).toEqual({ action: 'conflict_review', silent_overwrite: false });
    expect(fieldSyncDecision({
      local_version: 2, server_version: 2, local_changed: true, server_changed: false,
    }).action).toBe('upload');
  });

  it('evidence gate refuses uncited numbers and flags stale ones', () => {
    const gate = evidenceGate([
      { label: 'covered_pct', value: 75, citation: { source_key: 'src_gis', as_of: '2026-12-10T00:00:00Z', record_ids: ['c1'] } },
      { label: 'invented', value: 99, citation: null },
      { label: 'old', value: 10, citation: { source_key: 'src_gis', as_of: '2026-01-01T00:00:00Z', record_ids: ['c2'] } },
    ], '2026-12-14T00:00:00Z');
    expect(gate).toEqual({ ok: false, refused_labels: ['invented'], stale_labels: ['old'] });
  });
});
