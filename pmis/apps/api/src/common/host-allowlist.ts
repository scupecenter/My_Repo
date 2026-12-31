/**
 * Host allowlists. Mail hosts stay operator-owned (MAIL_HOST_ALLOWLIST,
 * parsed once by loadConfig and installed at bootstrap). Ask model hosts
 * are the settings_registry key security.ask_model_host_allowlist
 * (202612310702, SET-18): AskModelHostsService refreshes this copy from the
 * stored value, the save door requires reason + step-up, and metadata
 * addresses are refused even when listed. There is no environment
 * fallback for the Ask list.
 */
let mailHosts: readonly string[] = [];
let privateMailHosts: readonly string[] = [];
let askModelHosts: readonly string[] = [];

const norm = (list: string[] | undefined): string[] =>
  (list ?? []).map((h) => h.trim().toLowerCase().replace(/\.$/, '')).filter(Boolean);

export function configureHostAllowlists(config: {
  mailHostAllowlist?: string[];
}): void {
  mailHosts = norm(config.mailHostAllowlist);
}

const METADATA_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal', '100.100.100.200']);

/** SET-18 consumer: install the stored security.ask_model_host_allowlist. */
export function setAskModelHostsFromSettings(hosts: string[]): void {
  askModelHosts = norm(hosts).filter((h) => !METADATA_HOSTS.has(h));
}

export function mailHostAllowlisted(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return !METADATA_HOSTS.has(h) && (mailHosts.includes(h) || privateMailHosts.includes(h));
}

/** CON-08: install kind-'mail' private-destination hosts (Settings >
 * Security > Private destinations). This is the primary source now;
 * MAIL_HOST_ALLOWLIST remains a legacy fallback only. */
export function setPrivateMailHosts(hosts: string[]): void {
  privateMailHosts = norm(hosts).filter((h) => !METADATA_HOSTS.has(h));
}

export function askModelHostAllowlisted(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return !METADATA_HOSTS.has(h) && askModelHosts.includes(h);
}
