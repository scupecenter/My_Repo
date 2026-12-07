/**
 * Environment variables with a legacy fallback: each `SHAM_*` variable is read
 * first, falling back to the corresponding `PMIS_*` name with a one-line
 * deprecation warning, so an existing install keeps working until its env file
 * is rewritten. The legacy names are removed in a later release (after at least
 * one full update cycle). When that removal lands, delete this helper and its
 * call sites (grep `readRenamedEnv`).
 */
const warned = new Set<string>();

export function readRenamedEnv(
  newName: string,
  oldName: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const next = env[newName];
  if (next !== undefined && next !== '') return next;
  const old = env[oldName];
  if (old !== undefined && old !== '') {
    if (!warned.has(oldName)) {
      warned.add(oldName);
      console.warn(`DEPRECATED: ${oldName} is deprecated; use ${newName} instead.`);
    }
    return old;
  }
  return undefined;
}
