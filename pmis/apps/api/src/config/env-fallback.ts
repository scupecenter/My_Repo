/**
 * Reads an environment variable by trying two names in order; returns the first non-empty value, or undefined.
 */
export function readEnvWithFallback(
  newName: string,
  oldName: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const next = env[newName];
  if (next !== undefined && next !== '') return next;
  const old = env[oldName];
  if (old !== undefined && old !== '') {
    return old;
  }
  return undefined;
}
