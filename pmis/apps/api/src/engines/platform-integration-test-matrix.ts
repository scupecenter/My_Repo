/**
 * Platform integration test matrix: the one definition of what must be proven
 * for every platform integration area before it is called complete, and the
 * coverage decision over executed cases. The tests themselves stay in their
 * carriers (link-leak matrix, acceptance tests, per-engine tests); this is
 * NOT another test suite and runs nothing. What is new is only the matrix:
 * areas x scenarios, each cell one required case id, so a gap is a named
 * missing cell instead of an opinion. An admin chooses the required areas
 * and scenarios and the pass threshold in settings; the defaults below are
 * the complete platform set. While disabled the matrix requires nothing,
 * exactly as before.
 *
 * Complete settings (setting key `platform.integration_test_matrix`): an
 * admin only chooses, activates and adds data; no coding is ever needed.
 */
export const PLATFORM_INTEGRATION_TEST_MATRIX_SETTINGS_KEY = 'platform.integration_test_matrix';

/** Every integration area of the platform; an admin may narrow the required set. */
export const PLATFORM_INTEGRATION_AREAS = [
  'notifications',
  'integrations_hub',
  'workflow_orchestration',
  'mobile_offline',
  'knowledge',
  'unified_search',
  'data_quality',
  'settings',
  'identity_access',
  'documents',
  'reports',
  'connect',
] as const;

/** Every scenario each area must prove; an admin may narrow the required set. */
export const PLATFORM_INTEGRATION_SCENARIOS = [
  'settings_off_is_inert',
  'settings_on_activates',
  'permission_denied',
  'region_scope_enforced',
  'idempotent_replay',
  'retry_and_dead_letter',
  'audit_trail_written',
  'arabic_rtl_surface',
  'failure_is_visible_not_silent',
  'no_duplicate_store',
] as const;

export interface PlatformIntegrationTestMatrixSettings {
  /** Master switch. Default off: the matrix requires nothing. */
  enabled: boolean;
  /** Required areas; empty means the complete platform set. */
  requiredAreas: string[];
  /** Required scenarios; empty means the complete scenario set. */
  requiredScenarios: string[];
  /** Coverage (%) at or above which the matrix passes. */
  passCoveragePercent: number;
}

export const PLATFORM_INTEGRATION_TEST_MATRIX_DEFAULTS: PlatformIntegrationTestMatrixSettings = {
  enabled: false,
  requiredAreas: [],
  requiredScenarios: [],
  passCoveragePercent: 100,
};

const clamp = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.min(max, Math.max(min, n));
};

const pickKnown = (values: unknown, known: readonly string[]): string[] => {
  if (!Array.isArray(values)) return [];
  const wanted = new Set(values.filter((v): v is string => typeof v === 'string'));
  return known.filter((k) => wanted.has(k));
};

export function resolvePlatformIntegrationTestMatrixSettings(
  stored: Partial<PlatformIntegrationTestMatrixSettings> | null | undefined,
): PlatformIntegrationTestMatrixSettings {
  const s = stored ?? {};
  return {
    enabled: s.enabled === true,
    requiredAreas: pickKnown(s.requiredAreas, PLATFORM_INTEGRATION_AREAS),
    requiredScenarios: pickKnown(s.requiredScenarios, PLATFORM_INTEGRATION_SCENARIOS),
    passCoveragePercent: clamp(
      s.passCoveragePercent,
      1,
      100,
      PLATFORM_INTEGRATION_TEST_MATRIX_DEFAULTS.passCoveragePercent,
    ),
  };
}

/** The case id of one matrix cell: `<area>.<scenario>`. */
export const matrixCaseId = (area: string, scenario: string): string => `${area}.${scenario}`;

/** Every required case id under the settings; empty while disabled. */
export function requiredMatrixCases(
  stored: Partial<PlatformIntegrationTestMatrixSettings> | null | undefined,
): string[] {
  const settings = resolvePlatformIntegrationTestMatrixSettings(stored);
  if (!settings.enabled) return [];
  const areas = settings.requiredAreas.length > 0 ? settings.requiredAreas : [...PLATFORM_INTEGRATION_AREAS];
  const scenarios =
    settings.requiredScenarios.length > 0 ? settings.requiredScenarios : [...PLATFORM_INTEGRATION_SCENARIOS];
  const cases: string[] = [];
  for (const area of areas) for (const scenario of scenarios) cases.push(matrixCaseId(area, scenario));
  return cases;
}

export interface MatrixCoverage {
  required: number;
  executed: number;
  coveragePercent: number;
  missing: string[];
  /** Executed ids that are not matrix cells (typos and retired cases surface here). */
  unknown: string[];
  passes: boolean;
}

/** The coverage decision over the case ids a test run actually executed and passed. */
export function matrixCoverage(
  stored: Partial<PlatformIntegrationTestMatrixSettings> | null | undefined,
  executedCaseIds: string[],
): MatrixCoverage {
  const settings = resolvePlatformIntegrationTestMatrixSettings(stored);
  const required = requiredMatrixCases(settings);
  const requiredSet = new Set(required);
  const executedSet = new Set(executedCaseIds);
  const missing = required.filter((id) => !executedSet.has(id));
  const unknown = [...executedSet].filter((id) => !requiredSet.has(id)).sort();
  const executed = required.length - missing.length;
  const coveragePercent = required.length === 0 ? 100 : Math.round((executed / required.length) * 1000) / 10;
  return {
    required: required.length,
    executed,
    coveragePercent,
    missing,
    unknown,
    passes: coveragePercent >= settings.passCoveragePercent,
  };
}
