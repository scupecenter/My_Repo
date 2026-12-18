/**
 * The on-prem mail host allowlist (TEST2-35): exact hosts a System Admin
 * listed in Settings > Mail (setting mail.host_allowlist, migration 12321)
 * may resolve to private addresses; the SSRF guard in providers.ts consults
 * this cache on every outbound mail connection.
 *
 * MAIL_HOST_ALLOWLIST in the server environment keeps working: its hosts are
 * operator-owned additions the setting cannot remove, so an existing
 * deployment loses nothing when the setting arrives. The settings service
 * refreshes the cache from the database (30 s, and at once after a save).
 */
let fromSettings: ReadonlySet<string> = new Set();

const normalise = (hosts: unknown): string[] =>
  (Array.isArray(hosts) ? hosts : [])
    .filter((h): h is string => typeof h === 'string')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

/** Replace the settings half of the allowlist (called by the refreshing settings service). */
export function applyMailHostAllowlist(hosts: unknown): void {
  fromSettings = new Set(normalise(hosts));
}

/** The environment half, read live so an operator change needs only a restart, as before. */
export function envMailHosts(env: NodeJS.ProcessEnv = process.env): string[] {
  return normalise((env.MAIL_HOST_ALLOWLIST ?? '').split(','));
}

/** True when the exact host is allowlisted in Settings or in the environment. No wildcards, ever. */
export function mailHostAllowlisted(host: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const h = host.trim().toLowerCase();
  return fromSettings.has(h) || envMailHosts(env).includes(h);
}

/** The effective list Settings shows: settings hosts plus the environment hosts, each named by source. */
export function effectiveMailHosts(env: NodeJS.ProcessEnv = process.env): { host: string; source: 'settings' | 'environment' }[] {
  const seen = new Set<string>();
  const out: { host: string; source: 'settings' | 'environment' }[] = [];
  for (const host of fromSettings) { seen.add(host); out.push({ host, source: 'settings' }); }
  for (const host of envMailHosts(env)) if (!seen.has(host)) out.push({ host, source: 'environment' });
  return out.sort((a, b) => a.host.localeCompare(b.host));
}
