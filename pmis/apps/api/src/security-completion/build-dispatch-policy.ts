/**
 * Build-dispatch policy (99985 completion): the two doors that decide what a
 * mobile release build may point at and what credential may launch it.
 *
 * 1. `server_url` allowlist. A dispatched build bakes one production server
 *    origin into the app, so the origin is never free-form: it must be a bare
 *    https origin and an exact (normalised) member of the admin-configured
 *    `server_url_allowlist`. An empty allowlist refuses every explicit
 *    server_url (fail closed); the workflow enforces the same list from the
 *    CONNECT_SERVER_URL_ALLOWLIST repository variable at bake time.
 * 2. Fine-grained PAT only. The stored GitHub token must be a fine-grained
 *    personal access token (`github_pat_…`) scoped to the one configured
 *    build repository with Actions read/write and nothing else. Classic
 *    tokens and OAuth tokens are refused by format, and the verify door
 *    probes GitHub (fixed api.github.com host) to prove the scope: the
 *    repository and its workflows are reachable, a dispatch against a
 *    nonexistent ref is refused for the ref (422 — write proven, no run
 *    created), and every other permission surface (contents, issues, pull
 *    requests, collaborators, hooks, Actions secrets) is denied. Any
 *    surface that answers is over-privilege and fails verification.
 */

export const GITHUB_API_ORIGIN = 'https://api.github.com';
export const SERVER_URL_ALLOWLIST_MAX = 20;

/** Normalise a bare https origin, or null when it is anything else. */
export function normaliseServerOrigin(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (!t || t.length > 300 || /[\s\\]/.test(t)) return null;
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (u.search || u.hash) return null;
  if (u.pathname !== '' && u.pathname !== '/') return null;
  const host = u.hostname.toLowerCase();
  if (!host || host.includes('*') || host.startsWith('.') || host.endsWith('.')) return null;
  if (!/^[a-z0-9.-]+$/.test(host) && !/^\[[0-9a-f:]+\]$/.test(host)) return null;
  if (host.includes('..')) return null;
  const port = u.port && u.port !== '443' ? `:${u.port}` : '';
  if (u.port && (Number(u.port) < 1 || Number(u.port) > 65535)) return null;
  return `https://${host}${port}`;
}

/** Parse the configured allowlist: normalised, de-duplicated, capped. */
export function parseServerUrlAllowlist(raw: unknown): { ok: true; origins: string[] } | { ok: false; invalid: string[] } {
  if (raw === undefined || raw === null) return { ok: true, origins: [] };
  if (!Array.isArray(raw)) return { ok: false, invalid: ['server_url_allowlist must be a list of https origins'] };
  const origins: string[] = [];
  const invalid: string[] = [];
  for (const entry of raw) {
    const origin = normaliseServerOrigin(entry);
    if (!origin) invalid.push(typeof entry === 'string' ? entry.slice(0, 120) : String(entry));
    else if (!origins.includes(origin)) origins.push(origin);
  }
  if (origins.length > SERVER_URL_ALLOWLIST_MAX) {
    invalid.push(`server_url_allowlist holds at most ${SERVER_URL_ALLOWLIST_MAX} origins`);
  }
  return invalid.length ? { ok: false, invalid } : { ok: true, origins };
}

export type ServerUrlVerdict =
  | { ok: true; origin: string }
  | { ok: false; reason: 'not_bare_https_origin' | 'allowlist_empty' | 'not_allowlisted' };

/** An explicit server_url is accepted only as an exact allowlist member. */
export function checkServerUrl(raw: unknown, allowlist: readonly string[]): ServerUrlVerdict {
  const origin = normaliseServerOrigin(raw);
  if (!origin) return { ok: false, reason: 'not_bare_https_origin' };
  if (allowlist.length === 0) return { ok: false, reason: 'allowlist_empty' };
  const allowed = allowlist.map((a) => normaliseServerOrigin(a)).filter((a): a is string => a !== null);
  return allowed.includes(origin) ? { ok: true, origin } : { ok: false, reason: 'not_allowlisted' };
}

/** The one build repository, `owner/name`, or null. Empty means unconfigured. */
export function normaliseBuildRepository(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  if (!t) return '';
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9_.-]{1,100}$/.test(t)) return null;
  if (t.endsWith('.git') || t.includes('..')) return null;
  return t;
}

export type BuildTokenKind = 'fine_grained_pat' | 'classic_pat' | 'oauth_or_app_token' | 'unknown';

/** Classify a stored GitHub token by its issued prefix; never echoes it. */
export function classifyBuildToken(token: string): BuildTokenKind {
  const t = token.trim();
  if (/^github_pat_[A-Za-z0-9_]{20,}$/.test(t)) return 'fine_grained_pat';
  if (/^ghp_[A-Za-z0-9]{20,}$/.test(t)) return 'classic_pat';
  if (/^(gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}$/.test(t)) return 'oauth_or_app_token';
  return 'unknown';
}

/** Permission surfaces a build token must NOT reach (metadata is implicit). */
export const PAT_FORBIDDEN_SURFACES = [
  'contents', 'issues', 'pull_requests', 'collaborators', 'hooks', 'actions_secrets',
] as const;
export type PatForbiddenSurface = (typeof PAT_FORBIDDEN_SURFACES)[number];

export interface PatProbes {
  /** GET /repos/{repo} status, and the full_name it returned. */
  repoStatus: number;
  repoFullName: string | null;
  /** GET /repos/{repo}/actions/workflows status (Actions read). */
  workflowsStatus: number;
  /**
   * Dispatch probe statuses against a nonexistent ref, one per workflow file
   * tried: 422 proves Actions write (ref refused, no run created); 403/404
   * proves nothing.
   */
  dispatchProbeStatuses: number[];
  /** Status per forbidden surface; 403/404 is the only acceptable answer. */
  forbidden: Partial<Record<PatForbiddenSurface, number>>;
}

export interface PatVerdict {
  ok: boolean;
  findings: string[];
}

/** Pure verdict over probe results: Actions write on the one repo, nothing else. */
export function evaluatePatProbes(repository: string, probes: PatProbes): PatVerdict {
  const findings: string[] = [];
  if (probes.repoStatus !== 200) {
    findings.push(`the token cannot read the configured build repository ${repository} (HTTP ${probes.repoStatus})`);
  } else if ((probes.repoFullName ?? '').toLowerCase() !== repository.toLowerCase()) {
    findings.push('the token reached a different repository than the configured build repository');
  }
  if (probes.workflowsStatus !== 200) {
    findings.push(`the token has no Actions read on ${repository} (HTTP ${probes.workflowsStatus})`);
  }
  if (!probes.dispatchProbeStatuses.includes(422)) {
    findings.push('Actions write is not proven: a dispatch against a nonexistent ref was not refused for the ref (422)');
  }
  for (const surface of PAT_FORBIDDEN_SURFACES) {
    const status = probes.forbidden[surface];
    if (status === undefined) {
      findings.push(`the ${surface} surface was not probed`);
    } else if (status !== 403 && status !== 404) {
      findings.push(`the token is over-privileged: ${surface} answered HTTP ${status}; only Actions read/write on the build repository is allowed`);
    }
  }
  return { ok: findings.length === 0, findings };
}

/** The exact creation recipe shown to the admin; the verify door enforces it. */
export const PAT_RECIPE = [
  'Create a fine-grained personal access token (github_pat_…); classic and OAuth tokens are refused.',
  'Repository access: only the configured build repository.',
  'Repository permissions: Actions — Read and write. Metadata is read-only and implicit. Nothing else.',
  'Set the shortest expiry the release cadence allows and record it as the token expiry date.',
] as const;
