/**
 * Operator host allowlists (MAIL_HOST_ALLOWLIST / ASK_MODEL_HOST_ALLOWLIST),
 * parsed once by loadConfig and installed here at bootstrap (app.factory).
 * The pure mail/Ask modules read this state instead of the environment, so the
 * environment has exactly one reader: config/config.ts. The lists stay
 * operator-owned: they widen the private-address boundary, so they are
 * never an admin-editable setting.
 */
let mailHosts: readonly string[] = [];
let askModelHosts: readonly string[] = [];

export function configureHostAllowlists(config: {
  mailHostAllowlist?: string[];
  askModelHostAllowlist?: string[];
}): void {
  const norm = (list: string[] | undefined): string[] =>
    (list ?? []).map((h) => h.trim().toLowerCase().replace(/\.$/, '')).filter(Boolean);
  mailHosts = norm(config.mailHostAllowlist);
  askModelHosts = norm(config.askModelHostAllowlist);
}

export function mailHostAllowlisted(host: string): boolean {
  return mailHosts.includes(host.toLowerCase().replace(/\.$/, ''));
}

export function askModelHostAllowlisted(host: string): boolean {
  return askModelHosts.includes(host.toLowerCase().replace(/\.$/, ''));
}
