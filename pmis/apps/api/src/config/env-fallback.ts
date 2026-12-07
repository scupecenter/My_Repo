/**
 * Environment variables with a fallback: `SHAM_X` is read first, then `PMIS_X`.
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
