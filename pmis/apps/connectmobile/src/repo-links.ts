/**
 * Packages 11/32/52 mobile surface: GitHub (incl. Release publishing),
 * GitLab and Bitbucket links on the phone. The server stays the one source:
 * rows come from GET /integrations/github/links (task/record scope checked
 * server-side) and this module only normalises, summarises and decides what
 * may be opened. Repository settings and secrets are never edited on mobile
 * (see the connectmobile.repo-settings out-of-scope notice); a link URL is
 * openable only on the provider's official https host, so a payload can
 * never send the phone to an arbitrary site.
 */

/** Central catalogue tab 9 (development_release), packages 11/32/52. */
export const REPO_CATALOG_TAB = { tab: 9, tab_key: 'development_release',
  label_en: 'Development & release', label_ar: 'التطوير والإصدار',
  catalog_ids: ['github-inbound', 'release', 'gitlab-bitbucket'],
  default_enabled: false } as const;

export type RepoProviderId = 'github' | 'gitlab' | 'bitbucket';
export type RepoLinkState = 'open' | 'closed' | 'merged';
export type RepoCiStatus = 'pending' | 'success' | 'failure' | 'unknown';
export type RepoSyncStatus = 'applied' | 'conflict' | 'skipped';

export interface MobileRepoLink {
  id: string;
  provider: RepoProviderId;
  repoFullName: string;
  externalKind: 'pull_request' | 'issue';
  number: number;
  title: string;
  /** Official-host https URL, or null when the payload URL is not openable. */
  url: string | null;
  state: RepoLinkState;
  ciStatus: RepoCiStatus;
  syncStatus: RepoSyncStatus;
  lastSeenAt: string;
}

const OFFICIAL_HOSTS: Record<RepoProviderId, string> = {
  github: 'github.com',
  gitlab: 'gitlab.com',
  bitbucket: 'bitbucket.org',
};

const isProvider = (v: unknown): v is RepoProviderId =>
  v === 'github' || v === 'gitlab' || v === 'bitbucket';

/** A link is openable only as https on the provider's own official host. */
export function safeRepoLinkUrl(provider: RepoProviderId, raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.hostname !== OFFICIAL_HOSTS[provider]) return null;
  if (u.username || u.password) return null;
  return u.toString();
}

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;

/**
 * Normalise the server's link rows for display. Malformed rows are dropped,
 * never guessed at; unknown enum values fall back to the safest reading
 * (open/unknown/applied) instead of inventing a state.
 */
export function normaliseRepoLinks(rows: unknown): MobileRepoLink[] {
  if (!Array.isArray(rows)) return [];
  const out: MobileRepoLink[] = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const row = r as Record<string, unknown>;
    if (!isProvider(row.provider)) continue;
    if (typeof row.id !== 'string' || !row.id) continue;
    if (typeof row.pr_number !== 'number' || !Number.isInteger(row.pr_number) || row.pr_number <= 0) continue;
    out.push({
      id: row.id,
      provider: row.provider,
      repoFullName: typeof row.repo_full_name === 'string' ? row.repo_full_name : '',
      externalKind: oneOf(row.external_kind, ['pull_request', 'issue'] as const, 'pull_request'),
      number: row.pr_number,
      title: typeof row.pr_title === 'string' ? row.pr_title : '',
      url: safeRepoLinkUrl(row.provider, row.pr_url),
      state: oneOf(row.state, ['open', 'closed', 'merged'] as const, 'open'),
      ciStatus: oneOf(row.ci_status, ['pending', 'success', 'failure', 'unknown'] as const, 'unknown'),
      syncStatus: oneOf(row.sync_status, ['applied', 'conflict', 'skipped'] as const, 'applied'),
      lastSeenAt: typeof row.last_seen_at === 'string' ? row.last_seen_at : '',
    });
  }
  return out;
}

/** Links needing a human: a failed CI run or a sync conflict, newest first. */
export function repoLinkAttention(links: readonly MobileRepoLink[]): MobileRepoLink[] {
  return links
    .filter((l) => l.ciStatus === 'failure' || l.syncStatus === 'conflict')
    .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
}

export interface RepoLinksSummary {
  total: number;
  open: number;
  merged: number;
  ciFailure: number;
  conflicts: number;
  byProvider: Record<RepoProviderId, number>;
}

export function repoLinksSummary(links: readonly MobileRepoLink[]): RepoLinksSummary {
  const byProvider: Record<RepoProviderId, number> = { github: 0, gitlab: 0, bitbucket: 0 };
  let open = 0;
  let merged = 0;
  let ciFailure = 0;
  let conflicts = 0;
  for (const l of links) {
    byProvider[l.provider] += 1;
    if (l.state === 'open') open += 1;
    if (l.state === 'merged') merged += 1;
    if (l.ciStatus === 'failure') ciFailure += 1;
    if (l.syncStatus === 'conflict') conflicts += 1;
  }
  return { total: links.length, open, merged, ciFailure, conflicts, byProvider };
}
