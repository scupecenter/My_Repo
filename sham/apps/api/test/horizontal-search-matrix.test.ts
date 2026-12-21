import { describe, expect, it } from 'vitest';
import {
  expandSearchTerm,
  mergeUnifiedSearchHits,
  unifiedSearchCoverage,
} from '../src/engines/unified-search-completion';
import {
  PLATFORM_INTEGRATION_AREAS,
  PLATFORM_INTEGRATION_SCENARIOS,
  matrixCoverage,
  matrixRunResult,
  requiredMatrixCases,
} from '../src/engines/platform-integration-test-matrix';

/**
 * Horizontal points in this carrier: unified search completion (coverage,
 * admin synonyms, cross-corpus merge; the corpus registry and index stay
 * with the search engine) and the platform integration test matrix (the
 * required cells and coverage decision; tests stay in their carriers).
 */
describe('unified search completion', () => {
  const on = {
    enabled: true,
    requiredCorpora: ['sites', 'documents', 'knowledge'],
    synonymGroups: [['site', 'موقع'], ['snag', 'ملاحظة']],
    corpusWeights: { documents: 2 },
  };

  it('is inert while off', () => {
    expect(unifiedSearchCoverage(null, []).complete).toBe(true);
    expect(expandSearchTerm(null, 'site')).toEqual(['site']);
    const hits = [{ corpus: 'sites', entityId: '1', title: 'A', href: '/a', score: 1, regionId: 9 }];
    expect(mergeUnifiedSearchHits(null, hits, [1])).toEqual(hits);
  });

  it('reports missing and disabled required corpora by name', () => {
    const coverage = unifiedSearchCoverage(on, [
      { key: 'sites', enabled: true },
      { key: 'documents', enabled: false },
    ]);
    expect(coverage.complete).toBe(false);
    expect(coverage.missing).toEqual(['knowledge']);
    expect(coverage.disabled).toEqual(['documents']);
    expect(coverage.covered).toEqual(['sites']);
  });

  it('expands admin synonyms in both languages', () => {
    expect(expandSearchTerm(on, 'Site')).toContain('موقع');
    expect(expandSearchTerm(on, 'ملاحظة')).toContain('snag');
    expect(expandSearchTerm(on, 'unknown')).toEqual(['unknown']);
  });

  it('merges across corpora with weights, dedupe and region scope', () => {
    const hits = [
      { corpus: 'sites', entityId: '1', title: 'Site', href: '/s', score: 10, regionId: 1 },
      { corpus: 'documents', entityId: '2', title: 'Doc', href: '/d', score: 6, regionId: null },
      { corpus: 'documents', entityId: '2', title: 'Doc', href: '/d', score: 4, regionId: null },
      { corpus: 'sites', entityId: '3', title: 'Other region', href: '/x', score: 99, regionId: 2 },
    ];
    const merged = mergeUnifiedSearchHits(on, hits, [1]);
    expect(merged.map((h) => h.entityId)).toEqual(['2', '1']);
  });
});

describe('platform integration test matrix', () => {
  it('requires nothing while off', () => {
    expect(requiredMatrixCases(null)).toEqual([]);
    expect(matrixCoverage(null, []).passes).toBe(true);
  });

  it('defines the complete area x scenario matrix, including DQ, settings and search', () => {
    const cases = requiredMatrixCases({ enabled: true });
    expect(cases.length).toBe(PLATFORM_INTEGRATION_AREAS.length * PLATFORM_INTEGRATION_SCENARIOS.length);
    expect(cases).toContain('data_quality.settings_off_is_inert');
    expect(cases).toContain('settings.permission_denied');
    expect(cases).toContain('unified_search.region_scope_enforced');
    expect(cases).toContain('mobile_offline.idempotent_replay');
  });

  it('names missing cells and unknown executed ids, and honours the threshold', () => {
    const settings = { enabled: true, requiredAreas: ['notifications'], requiredScenarios: ['settings_off_is_inert', 'audit_trail_written'] };
    const coverage = matrixCoverage(settings, ['notifications.settings_off_is_inert', 'typo.case']);
    expect(coverage.required).toBe(2);
    expect(coverage.missing).toEqual(['notifications.audit_trail_written']);
    expect(coverage.unknown).toEqual(['typo.case']);
    expect(coverage.coveragePercent).toBe(50);
    expect(coverage.passes).toBe(false);
    expect(matrixCoverage({ ...settings, passCoveragePercent: 50 }, ['notifications.settings_off_is_inert']).passes).toBe(true);
  });
});

describe('horizontal completion: matrix entry/exit on an exact head', () => {
  const settings = { enabled: true, requiredAreas: ['ai', 'ask', 'connect', 'reports', 'pmo', 'pmis', 'notifications', 'mobile_offline'],
    requiredScenarios: ['happy_path', 'permission_denied_path', 'offline_path', 'failure_path'] };
  it('covers the spec areas and scenarios', () => {
    const cases = requiredMatrixCases(settings);
    expect(cases).toHaveLength(32);
    expect(cases).toContain('pmo.offline_path');
    expect(cases).toContain('ai.failure_path');
  });
  it('entry needs on + exact head; exit needs full coverage, no unknowns', () => {
    const all = requiredMatrixCases(settings);
    expect(matrixRunResult(settings, all, 'abc1234').exitCriteriaMet).toBe(true);
    expect(matrixRunResult(settings, all, null).entryCriteriaMet).toBe(false);
    expect(matrixRunResult(null, all, 'abc1234').entryCriteriaMet).toBe(false);
    const partial = matrixRunResult(settings, all.slice(1), 'abc1234');
    expect(partial.exitCriteriaMet).toBe(false);
    expect(partial.blockers.join(' ')).toContain('missing');
    expect(matrixRunResult(settings, [...all, 'typo.case'], 'abc1234').exitCriteriaMet).toBe(false);
  });
});
