/**
 * Unified search completion: the completion layer above the search engine.
 * The corpus registry, the index doors and per-corpus ranking already exist
 * in this carrier, and the global search screen and unified query screen stay
 * where they are. What is new is only the completion decision:
 *   - coverage: which required corpora are missing or disabled, so a search
 *     surface never silently searches half the platform;
 *   - synonym expansion: admin-added Arabic/English synonym groups expand a
 *     query term, data only, no coding;
 *   - cross-corpus merge: hits from every corpus merge into one ranked,
 *     de-duplicated list under admin corpus weights, with the caller's
 *     region scope enforced again here so a hit outside scope never surfaces.
 * Read-only and OFF by default: while disabled, coverage reports nothing
 * missing, expansion is identity and the merge keeps input order.
 *
 * Complete settings (setting key `search.unified_completion`): an admin only
 * chooses, activates and adds data; no coding is ever needed.
 */
export const UNIFIED_SEARCH_COMPLETION_SETTINGS_KEY = 'search.unified_completion';

export interface UnifiedSearchCompletionSettings {
  /** Master switch. Default off: identity behaviour, as before. */
  enabled: boolean;
  /** Corpus keys a complete unified search must cover. */
  requiredCorpora: string[];
  /** Admin synonym groups; every term in a group expands to the whole group. */
  synonymGroups: string[][];
  /** Per-corpus ranking weight, multiplied into the hit score. */
  corpusWeights: Record<string, number>;
  /** Cap on merged hits returned. */
  maxHits: number;
  /** Drop hits whose region is outside the caller scope (global hits always pass). */
  enforceRegionScope: boolean;
}

export const UNIFIED_SEARCH_COMPLETION_DEFAULTS: UnifiedSearchCompletionSettings = {
  enabled: false,
  requiredCorpora: [],
  synonymGroups: [],
  corpusWeights: {},
  maxHits: 50,
  enforceRegionScope: true,
};

const clamp = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.min(max, Math.max(min, n));
};

const cleanKeys = (values: unknown, cap: number): string[] =>
  Array.isArray(values)
    ? [...new Set(values.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim()))].slice(0, cap)
    : [];

export function resolveUnifiedSearchCompletionSettings(
  stored: Partial<UnifiedSearchCompletionSettings> | null | undefined,
): UnifiedSearchCompletionSettings {
  const s = stored ?? {};
  const d = UNIFIED_SEARCH_COMPLETION_DEFAULTS;
  const weights: Record<string, number> = {};
  if (s.corpusWeights && typeof s.corpusWeights === 'object')
    for (const [key, value] of Object.entries(s.corpusWeights).slice(0, 200))
      weights[key] = clamp(value, 0, 100, 1);
  return {
    enabled: s.enabled === true,
    requiredCorpora: cleanKeys(s.requiredCorpora, 200),
    synonymGroups: Array.isArray(s.synonymGroups)
      ? s.synonymGroups.map((g) => cleanKeys(g, 50)).filter((g) => g.length > 1).slice(0, 500)
      : [],
    corpusWeights: weights,
    maxHits: Math.round(clamp(s.maxHits, 1, 1000, d.maxHits)),
    enforceRegionScope: s.enforceRegionScope !== false,
  };
}

export interface CorpusRegistration {
  key: string;
  enabled: boolean;
}

export interface SearchCoverage {
  complete: boolean;
  missing: string[];
  disabled: string[];
  covered: string[];
}

/** Which required corpora a unified search would silently miss. */
export function unifiedSearchCoverage(
  stored: Partial<UnifiedSearchCompletionSettings> | null | undefined,
  registered: CorpusRegistration[],
): SearchCoverage {
  const settings = resolveUnifiedSearchCompletionSettings(stored);
  if (!settings.enabled) return { complete: true, missing: [], disabled: [], covered: [] };
  const byKey = new Map(registered.map((r) => [r.key, r.enabled]));
  const missing: string[] = [];
  const disabled: string[] = [];
  const covered: string[] = [];
  for (const key of settings.requiredCorpora) {
    if (!byKey.has(key)) missing.push(key);
    else if (!byKey.get(key)) disabled.push(key);
    else covered.push(key);
  }
  return { complete: missing.length === 0 && disabled.length === 0, missing, disabled, covered };
}

/** Expand one query term through the admin synonym groups (case-insensitive). */
export function expandSearchTerm(
  stored: Partial<UnifiedSearchCompletionSettings> | null | undefined,
  term: string,
): string[] {
  const settings = resolveUnifiedSearchCompletionSettings(stored);
  const needle = term.trim().toLowerCase();
  if (!settings.enabled || needle.length === 0) return [term];
  const expanded = new Set<string>([term]);
  for (const group of settings.synonymGroups)
    if (group.some((g) => g.toLowerCase() === needle)) for (const g of group) expanded.add(g);
  return [...expanded];
}

export interface UnifiedSearchHit {
  corpus: string;
  entityId: string;
  title: string;
  href: string;
  score: number;
  regionId: number | null;
}

/**
 * Merge hits from every corpus into one list: region scope enforced, the
 * same entity from two corpora de-duplicated keeping the higher weighted
 * score, then ranked by weighted score. While disabled the input order and
 * content pass through untouched (capped only), exactly as before.
 */
export function mergeUnifiedSearchHits(
  stored: Partial<UnifiedSearchCompletionSettings> | null | undefined,
  hits: UnifiedSearchHit[],
  callerRegions: number[] | null,
): UnifiedSearchHit[] {
  const settings = resolveUnifiedSearchCompletionSettings(stored);
  if (!settings.enabled) return hits.slice(0, settings.maxHits);
  const scoped = hits.filter((h) => {
    if (!settings.enforceRegionScope || callerRegions === null || h.regionId === null) return true;
    return callerRegions.includes(h.regionId);
  });
  const best = new Map<string, { hit: UnifiedSearchHit; weighted: number }>();
  for (const hit of scoped) {
    const weighted = hit.score * (settings.corpusWeights[hit.corpus] ?? 1);
    const key = `${hit.corpus}|${hit.entityId}`;
    const current = best.get(key);
    if (!current || weighted > current.weighted) best.set(key, { hit, weighted });
  }
  return [...best.values()]
    .sort((a, b) => b.weighted - a.weighted || (a.hit.title < b.hit.title ? -1 : 1))
    .slice(0, settings.maxHits)
    .map((row) => row.hit);
}
