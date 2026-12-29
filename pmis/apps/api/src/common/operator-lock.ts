/**
 * AI actions operator lock (registry key ai.actions.operator_lock, declared
 * in migration 9999999 with Arabic/English labels): the narrowing-only stops
 * over auto execution that used to live only in AI_ACTIONS_ENV_LOCK,
 * AI_ACTIONS_COST_CAP_PER_DAY and AI_ACTIONS_CIRCUIT_BREAKER. The stored
 * registry value is the functional setting, refreshed into this cache by
 * OpsLimitsService beside ops.limits; the operator environment values,
 * parsed by loadConfig and installed at bootstrap, remain a narrowing-only
 * override: they can restrict, open the circuit or lower the cap, never
 * widen what the registry allows.
 */
export interface AiOperatorLock {
  restricted: boolean;
  cost_cap_per_day: number | null;
  circuit_open: boolean;
}

export const AI_OPERATOR_LOCK_DEFAULTS: AiOperatorLock = {
  restricted: false,
  cost_cap_per_day: null,
  circuit_open: false,
};

const COST_CAP_MAX = 1_000_000_000;

/** Validates a stored registry value; anything malformed falls back to the safe default for that field. */
export function parseAiOperatorLockSettings(raw: unknown): AiOperatorLock {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const cap = r.cost_cap_per_day;
  return {
    restricted: r.restricted === true,
    cost_cap_per_day:
      typeof cap === 'number' && Number.isFinite(cap) && cap >= 0 && cap <= COST_CAP_MAX ? cap : null,
    circuit_open: r.circuit_open === true,
  };
}

let stored: AiOperatorLock = { ...AI_OPERATOR_LOCK_DEFAULTS };
let envOverride: AiOperatorLock = { ...AI_OPERATOR_LOCK_DEFAULTS };

export function applyAiOperatorLockSettings(raw: unknown): AiOperatorLock {
  stored = parseAiOperatorLockSettings(raw);
  return aiOperatorLock();
}

/** Bootstrap installs the operator environment override (loadConfig values); narrowing only. */
export function configureAiOperatorEnvLock(lock: Partial<AiOperatorLock>): void {
  envOverride = parseAiOperatorLockSettings({
    restricted: lock.restricted === true,
    circuit_open: lock.circuit_open === true,
    cost_cap_per_day: lock.cost_cap_per_day ?? null,
  });
}

export function aiOperatorLock(): AiOperatorLock {
  const caps = [stored.cost_cap_per_day, envOverride.cost_cap_per_day].filter(
    (c): c is number => c !== null,
  );
  return {
    restricted: stored.restricted || envOverride.restricted,
    cost_cap_per_day: caps.length ? Math.min(...caps) : null,
    circuit_open: stored.circuit_open || envOverride.circuit_open,
  };
}

export function resetAiOperatorLock(): void {
  stored = { ...AI_OPERATOR_LOCK_DEFAULTS };
  envOverride = { ...AI_OPERATOR_LOCK_DEFAULTS };
}
