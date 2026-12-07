/**
 * Renamed environment variables (REN-S5-PMIS-CODE): every `PMIS_*` variable is now
 * `SHAM_*`. The reading code takes the new name first and falls back to the old name
 * with a one-line deprecation warning, so an existing install keeps working until its
 * env file is rewritten. The old names are removed in a later release (after at least
 * one full update cycle) — never in the PR that introduces the new names. When that
 * removal lands, delete this helper and its call sites (grep `readRenamedEnv`).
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
