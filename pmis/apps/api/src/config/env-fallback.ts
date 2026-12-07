/**
 * Environment variables with a fallback: each `SHAM_*` variable is read
 * first; the corresponding `PMIS_*` name is also read when the `SHAM_*`
 * value is unset, so an existing install keeps working until its env file
 * is rewritten.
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
