/**
 * Infrastructure environment access, the one documented exception beside
 * config/config.ts (loadConfig). Only code that runs outside the Nest
 * bootstrap may read the environment here: the standalone CLI
 * (cli.ts, run by the installer before any configuration exists) and the
 * legacy-name fallback helper loadConfig itself uses. Functional settings
 * never belong here: they live in settings_registry and are read through
 * their production consumers. Secrets read through this module (the CLI's
 * TOTP_ENC_KEY) are used in memory only and never stored or logged.
 *
 * Baseline: unification-baseline.json processEnvFiles is empty; this file
 * and config/config.ts are the named processEnvInfraExceptions.
 */

/** The one infrastructure environment snapshot (named exception 1 of 2). */
export const INFRA_ENV_SNAPSHOT: NodeJS.ProcessEnv = process.env;

/** Reads an environment variable by trying two names in order; returns the first non-empty value, or undefined. */
export function readEnvWithFallback(
  newName: string,
  oldName: string,
  env: NodeJS.ProcessEnv = INFRA_ENV_SNAPSHOT,
): string | undefined {
  const next = env[newName];
  if (next !== undefined && next !== '') return next;
  const old = env[oldName];
  if (old !== undefined && old !== '') {
    return old;
  }
  return undefined;
}

/** One infrastructure variable for the standalone CLI; undefined when unset or empty. */
export function infraEnv(name: string): string | undefined {
  const v = INFRA_ENV_SNAPSHOT[name];
  return v !== undefined && v !== '' ? v : undefined;
}
