import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Packages 11 / 32 / 52 (GitHub inbound, Release publishing,
 * GitLab/Bitbucket): signed-webhook verification, event normalisation to
 * the local entity, API pull pagination without a 100 cap, write-back
 * request builders, native release publishing, and the
 * test-before-activate / complete-delete contract. The inbound door and
 * repo tables live in github.service.ts; this module is the provider
 * protocol half. Pure functions; the sealed token only ever appears in
 * the Authorization header the caller sends through pinned-https.
 */
export type RepoProvider = 'github' | 'gitlab' | 'bitbucket';

/**
 * Central catalogue (package 1) entries owned by this carrier: Settings
 * tab 9 development_release, Arabic/English, OFF by default, sealed
 * secret only (never env), pinned provider host, custom field mapping
 * with an admin conflict policy applied onto the local task/release FK.
 */
export const REPO_CATALOG = [
  { catalogId: 'github-inbound', key: 'github', provider: 'github', packageNo: 11,
    tab: 9, tabKey: 'development_release',
    tabLabelEn: 'Development & release', tabLabelAr: 'التطوير والإصدار',
    labelEn: 'GitHub', labelAr: 'جيت هب', defaultEnabled: false,
    secretFields: ['webhook_secret', 'api_token'], hosts: ['api.github.com'],
    direction: 'inbound_outbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'pull_request.title', target: 'title', required: true },
      { source: 'pull_request.number', target: 'external_id', fk_entity: 'task_instances' }] },
  { catalogId: 'release', key: 'release', provider: 'release', packageNo: 32,
    tab: 9, tabKey: 'development_release',
    tabLabelEn: 'Development & release', tabLabelAr: 'التطوير والإصدار',
    labelEn: 'Release publishing', labelAr: 'نشر الإصدارات', defaultEnabled: false,
    secretFields: ['webhook_secret', 'api_token'],
    hosts: ['api.github.com', 'gitlab.com', 'api.bitbucket.org'],
    direction: 'outbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'release.tag_name', target: 'version', required: true },
      { source: 'release.id', target: 'external_id', fk_entity: 'github_links' }] },
  { catalogId: 'gitlab-bitbucket', key: 'gitlab', provider: 'gitlab', packageNo: 52,
    tab: 9, tabKey: 'development_release',
    tabLabelEn: 'Development & release', tabLabelAr: 'التطوير والإصدار',
    labelEn: 'GitLab / Bitbucket', labelAr: 'مستودعات إضافية', defaultEnabled: false,
    secretFields: ['webhook_secret', 'api_token'], hosts: ['gitlab.com'],
    direction: 'inbound_outbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'object_attributes.title', target: 'title', required: true },
      { source: 'object_attributes.iid', target: 'external_id', fk_entity: 'task_instances' }] },
  { catalogId: 'gitlab-bitbucket', key: 'bitbucket', provider: 'bitbucket', packageNo: 52,
    tab: 9, tabKey: 'development_release',
    tabLabelEn: 'Development & release', tabLabelAr: 'التطوير والإصدار',
    labelEn: 'Bitbucket', labelAr: 'بيت باكيت', defaultEnabled: false,
    secretFields: ['webhook_secret', 'api_token'], hosts: ['api.bitbucket.org'],
    direction: 'inbound_outbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'pullrequest.title', target: 'title', required: true },
      { source: 'pullrequest.id', target: 'external_id', fk_entity: 'task_instances' }] },
] as const;
export const repoCatalogEntry = (key: string) =>
  REPO_CATALOG.find((e) => e.key === key) ?? null;

export const REPO_HOSTS: Record<RepoProvider, string> = {
  github: 'api.github.com', gitlab: 'gitlab.com', bitbucket: 'api.bitbucket.org',
};

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a); const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/**
 * Webhook signature verification. GitHub: X-Hub-Signature-256 HMAC.
 * GitLab: X-Gitlab-Token shared secret (constant-time compare).
 * Bitbucket: X-Hub-Signature HMAC-SHA256. Empty secret always refuses.
 */
export function verifyRepoWebhook(
  provider: RepoProvider, secret: string, rawBody: string,
  headers: Record<string, string | undefined>,
): boolean {
  if (!secret) return false;
  if (provider === 'gitlab') {
    const token = headers['x-gitlab-token'];
    return Boolean(token) && safeEqual(token!, secret);
  }
  const header = provider === 'github'
    ? headers['x-hub-signature-256'] : headers['x-hub-signature'];
  if (!header?.startsWith('sha256=')) return false;
  const expected = 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
  return safeEqual(expected, header);
}

export interface RepoEvent {
  provider: RepoProvider;
  kind: 'ping' | 'push' | 'pull_request' | 'issue' | 'release' | 'pipeline' | 'unknown';
  repoFullName: string | null;
  externalId: string | null;
  title: string | null;
  state: 'open' | 'closed' | 'merged';
  /** Canonical provider URL of the issue/PR/MR (never just the repo root). */
  url: string | null;
  /** Local entity the event applies to (point 6), never a parallel table. */
  localEntity: 'task' | 'release' | 'none';
  dedupeKey: string;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}
function finish(provider: RepoProvider, kind: RepoEvent['kind'],
  repo: string | null, id: string | null, title: string | null,
  eventName = '', state: RepoEvent['state'] = 'open', url: string | null = null): RepoEvent {
  return {
    provider, kind, repoFullName: repo, externalId: id, title, state, url,
    localEntity: kind === 'release' ? 'release'
      : kind === 'issue' || kind === 'pull_request' ? 'task' : 'none',
    dedupeKey: createHash('sha256')
      .update([provider, eventName, kind, repo ?? '', id ?? '', title ?? ''].join('|')).digest('hex'),
  };
}

/** One verified webhook payload to the normalised local event. */
export function parseRepoEvent(
  provider: RepoProvider, eventName: string, payload: unknown,
): RepoEvent {
  const o = (payload ?? {}) as Record<string, unknown>;
  if (provider === 'github') {
    const repo = str((o.repository as Record<string, unknown>)?.full_name);
    if (eventName === 'ping') return finish(provider, 'ping', repo, o.hook_id !== undefined ? String(o.hook_id) : null, null, eventName);
    if (eventName === 'push') return finish(provider, 'push', repo, str(o.after), null, eventName);
    if (eventName === 'pull_request') {
      const pr = (o.pull_request ?? {}) as Record<string, unknown>;
      const st = pr.merged === true ? 'merged' : pr.state === 'closed' ? 'closed' : 'open';
      return finish(provider, 'pull_request', repo, String(pr.number ?? ''), str(pr.title), eventName, st,
        repo && pr.number !== undefined ? `https://github.com/${repo}/pull/${String(pr.number)}` : null);
    }
    if (eventName === 'issues') {
      const issue = (o.issue ?? {}) as Record<string, unknown>;
      return finish(provider, 'issue', repo, String(issue.number ?? ''), str(issue.title), eventName,
        issue.state === 'closed' ? 'closed' : 'open',
        repo && issue.number !== undefined ? `https://github.com/${repo}/issues/${String(issue.number)}` : null);
    }
    if (eventName === 'release') {
      const rel = (o.release ?? {}) as Record<string, unknown>;
      return finish(provider, 'release', repo, str(rel.tag_name), str(rel.name), eventName);
    }
    return finish(provider, 'unknown', repo, null, null, eventName);
  }
  if (provider === 'gitlab') {
    const project = (o.project ?? {}) as Record<string, unknown>;
    const repo = str(project.path_with_namespace);
    const attrs = (o.object_attributes ?? {}) as Record<string, unknown>;
    const kind = eventName.includes('Merge Request') ? 'pull_request'
      : eventName.includes('Issue') ? 'issue'
      : eventName.includes('Pipeline') ? 'pipeline'
      : eventName.includes('Push') ? 'push'
      : eventName.includes('Release') ? 'release' : 'unknown';
    const gst = attrs.state === 'merged' ? 'merged' : attrs.state === 'closed' ? 'closed' : 'open';
    const gurl = repo && attrs.iid !== undefined
      ? `https://gitlab.com/${repo}/-/${kind === 'pull_request' ? 'merge_requests' : 'issues'}/${String(attrs.iid)}` : null;
    return finish(provider, kind, repo,
      attrs.iid !== undefined ? String(attrs.iid) : str(o.checkout_sha), str(attrs.title), eventName, gst, gurl);
  }
  const repo = str((o.repository as Record<string, unknown>)?.full_name);
  const kind = eventName === 'repo:ping' ? 'ping'
    : eventName.startsWith('pullrequest:') ? 'pull_request'
    : eventName.startsWith('issue:') ? 'issue'
    : eventName.startsWith('repo:push') ? 'push'
    : eventName.startsWith('repo:commit_status') ? 'pipeline' : 'unknown';
  const pr = (o.pullrequest ?? o.issue ?? {}) as Record<string, unknown>;
  const bst = pr.state === 'MERGED' ? 'merged'
    : pr.state === 'DECLINED' || pr.state === 'SUPERSEDED' || pr.state === 'CLOSED' ? 'closed' : 'open';
  const burl = repo && pr.id !== undefined
    ? `https://bitbucket.org/${repo}/${kind === 'issue' ? 'issues' : 'pull-requests'}/${String(pr.id)}` : null;
  return finish(provider, kind, repo,
    pr.id !== undefined ? String(pr.id) : null, str(pr.title), eventName, bst, burl);
}

/**
 * API pull pagination (point 6, no 100 cap): next page URL from the
 * provider's own headers/body. GitHub/GitLab: Link rel="next".
 * Bitbucket: JSON `next` field. Null means the last page.
 */
export function repoNextPage(
  provider: RepoProvider,
  headers: Record<string, string | undefined>,
  body: unknown,
): string | null {
  // SSRF/token-leak guard: a next-page URL is followed with the sealed
  // token, so it must stay on the provider's fixed official host.
  const pinned = (raw: string): string | null => {
    try {
      const u = new URL(raw);
      return u.protocol === 'https:' && u.host === REPO_HOSTS[provider] ? raw : null;
    } catch { return null; }
  };
  if (provider === 'bitbucket') {
    const next = (body as { next?: unknown } | null)?.next;
    return typeof next === 'string' ? pinned(next) : null;
  }
  const link = headers.link ?? headers.Link;
  if (!link) return null;
  for (const part of link.split(',')) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="next"/);
    if (match) return pinned(match[1]!);
  }
  return null;
}

/** Collect every page through an injected transport (mock HTTP in tests). */
export async function pullAllPages<T>(
  provider: RepoProvider,
  firstUrl: string,
  fetchPage: (url: string) => Promise<{
    headers: Record<string, string | undefined>; body: unknown; items: T[];
  }>,
  maxPages = 1000,
): Promise<T[]> {
  const out: T[] = [];
  let url: string | null = firstUrl;
  for (let page = 0; url; page++) {
    if (page >= maxPages) throw new Error(`pagination exceeded ${maxPages} pages`);
    const res = await fetchPage(url);
    out.push(...res.items);
    url = repoNextPage(provider, res.headers, res.body);
  }
  return out;
}

/** Write-back: comment on the linked issue/PR (point 6). */
export function repoCommentCall(
  provider: RepoProvider, repoFullName: string, externalId: string,
  token: string, text: string,
): { method: string; url: string; headers: Record<string, string>; body: string } {
  const repo = repoFullName.split('/').map(encodeURIComponent).join('/');
  const id = encodeURIComponent(externalId);
  if (provider === 'github') {
    return {
      method: 'POST', url: `https://${REPO_HOSTS.github}/repos/${repo}/issues/${id}/comments`,
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
      body: JSON.stringify({ body: text }),
    };
  }
  if (provider === 'gitlab') {
    return {
      method: 'POST',
      url: `https://${REPO_HOSTS.gitlab}/api/v4/projects/${encodeURIComponent(repoFullName)}/issues/${id}/notes`,
      headers: { 'private-token': token },
      body: JSON.stringify({ body: text }),
    };
  }
  return {
    method: 'POST',
    url: `https://${REPO_HOSTS.bitbucket}/2.0/repositories/${repo}/pullrequests/${id}/comments`,
    headers: { authorization: `Bearer ${token}` },
    body: JSON.stringify({ content: { raw: text } }),
  };
}

/** Connection test probe (point 4): the provider's own identity door. */
export function repoProbeCall(provider: RepoProvider, token: string): {
  url: string; headers: Record<string, string>;
} {
  if (provider === 'github') {
    return { url: `https://${REPO_HOSTS.github}/user`,
      headers: { authorization: `Bearer ${token}` } };
  }
  if (provider === 'gitlab') {
    return { url: `https://${REPO_HOSTS.gitlab}/api/v4/user`,
      headers: { 'private-token': token } };
  }
  return { url: `https://${REPO_HOSTS.bitbucket}/2.0/user`,
    headers: { authorization: `Bearer ${token}` } };
}

// ------------------------------------------------------- release publishing
export interface ReleasePublishInput {
  repoFullName: string;
  tag: string;
  name: string;
  notes: string;
  prerelease: boolean;
  /** Stable idempotency key: republishing the same release is a no-op. */
  idempotencyKey: string;
}

export function releaseIdempotencyKey(repoFullName: string, tag: string): string {
  return createHash('sha256').update(`release|${repoFullName}|${tag}`).digest('hex');
}

/** Native GitHub Releases publish call (package 32, not a generic webhook). */
export function githubReleaseCall(token: string, input: ReleasePublishInput): {
  method: string; url: string; headers: Record<string, string>; body: string;
} {
  const repo = input.repoFullName.split('/').map(encodeURIComponent).join('/');
  return {
    method: 'POST',
    url: `https://${REPO_HOSTS.github}/repos/${repo}/releases`,
    headers: {
      authorization: `Bearer ${token}`, accept: 'application/vnd.github+json',
      'idempotency-key': input.idempotencyKey,
    },
    body: JSON.stringify({
      tag_name: input.tag, name: input.name, body: input.notes,
      prerelease: input.prerelease, generate_release_notes: false,
    }),
  };
}

export function parseReleaseResult(status: number, payload: unknown): {
  ok: boolean; alreadyExists: boolean; releaseId: string | null; retryable: boolean;
} {
  const o = (payload ?? {}) as Record<string, unknown>;
  const alreadyExists = status === 422
    && JSON.stringify(o).includes('already_exists');
  return {
    ok: (status >= 200 && status < 300) || alreadyExists,
    alreadyExists,
    releaseId: o.id !== undefined ? String(o.id) : null,
    retryable: status === 429 || status >= 500,
  };
}

// ------------------------------------------------------------- gate/delete
export function repoFingerprint(cfg: {
  provider: RepoProvider; repoFullName: string;
  secretEnc: string; tokenEnc: string | null;
  fieldMapping: RepoFieldMapping; conflictPolicy: RepoConflictPolicy;
  syncDirection: string;
}): string {
  // Exact-config fingerprint over the sealed ciphertexts AND the sync
  // configuration: rotating the webhook secret or the API token, or
  // changing the field mapping, conflict policy or sync direction,
  // changes it, so a test recorded for the old configuration never
  // activates the new one. Canonical form shared with the 7-argument
  // repo_config_fingerprint in migration 999990 (mapping as sorted
  // key=value pairs). Ciphertexts are stable for an unchanged plaintext
  // (saveRepo reuses the stored envelope), so the
  // save-off -> test/ping -> activate flow keeps one fingerprint.
  const mapping = Object.entries(cfg.fieldMapping)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`).join(',');
  return createHash('sha256')
    .update([cfg.provider, cfg.repoFullName.toLowerCase(), cfg.secretEnc,
      cfg.tokenEnc ?? '', mapping, cfg.conflictPolicy, cfg.syncDirection].join('|'))
    .digest('hex');
}

/** Activation requires a verified ping/test for the exact fingerprint. */
export function repoActivationVerdict(input: {
  enabled: boolean; fingerprint: string;
  testedFingerprint: string | null; testOk: boolean;
}): { allowed: boolean; reason: string } {
  if (!input.enabled) return { allowed: true, reason: 'off' };
  if (!input.testOk || input.testedFingerprint !== input.fingerprint) {
    return { allowed: false, reason: 'ping_or_test_required' };
  }
  return { allowed: true, reason: 'tested' };
}

export function repoDeletePlan(provider: RepoProvider): string[] {
  return [
    `delete ${provider} repository configuration`,
    `delete sealed ${provider} token and webhook secret`,
    `unregister ${provider} webhook and remove record links`,
    'delete links and delivery events with the repository (audited counts)',
  ];
}

// ------------------------------------------------- field mapping / conflict
export type RepoConflictPolicy = 'manual' | 'external_wins' | 'local_wins';
export type RepoFieldMapping = Record<string, string>;

/** Local fields a custom mapping may write; anything else is refused. */
export const REPO_LOCAL_FIELDS = ['title', 'state', 'ci_status', 'external_id', 'updated_at'] as const;

export const DEFAULT_REPO_FIELD_MAPPING: RepoFieldMapping = {
  title: 'title', state: 'state', number: 'external_id', iid: 'external_id',
  id: 'external_id', updated_at: 'updated_at',
};

/** Validate an admin-entered mapping: external path -> known local field. */
export function validateRepoFieldMapping(raw: unknown): { ok: boolean; mapping: RepoFieldMapping; errors: string[] } {
  const errors: string[] = [];
  if (raw === null || raw === undefined) return { ok: true, mapping: {}, errors };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, mapping: {}, errors: ['field_mapping must be an object'] };
  const mapping: RepoFieldMapping = {};
  for (const [ext, local] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^[A-Za-z0-9_.]{1,80}$/.test(ext)) { errors.push(`bad external field: ${ext}`); continue; }
    if (typeof local !== 'string' || !(REPO_LOCAL_FIELDS as readonly string[]).includes(local)) {
      errors.push(`unknown local field for ${ext}`); continue;
    }
    mapping[ext] = local;
  }
  return { ok: errors.length === 0, mapping, errors };
}

function dig(item: Record<string, unknown>, path: string): unknown {
  let cur: unknown = item;
  for (const part of path.split('.')) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/** Apply the custom mapping (over the defaults) to one pulled item. */
export function applyRepoFieldMapping(
  item: Record<string, unknown>, custom: RepoFieldMapping,
): Record<string, string | null> {
  const mapping = { ...DEFAULT_REPO_FIELD_MAPPING, ...custom };
  const out: Record<string, string | null> = {};
  for (const [ext, local] of Object.entries(mapping)) {
    const v = dig(item, ext);
    if (v !== undefined && v !== null && typeof v !== 'object') out[local] = String(v);
  }
  return out;
}

export interface RepoSyncDecision { action: 'apply' | 'conflict' | 'skip'; reason: string }

/**
 * Conflict rule for one inbound item against the local link row: a newer
 * external update applies; an older-or-equal one that disagrees is a
 * conflict under `manual` (kept for the admin, never silently overwritten),
 * applies under `external_wins`, and is skipped under `local_wins`.
 */
export function repoSyncDecision(input: {
  policy: RepoConflictPolicy;
  localTitle: string | null; localState: string | null; localUpdatedAt: string | null;
  mapped: Record<string, string | null>;
}): RepoSyncDecision {
  const extAt = input.mapped.updated_at ? Date.parse(input.mapped.updated_at) : NaN;
  const locAt = input.localUpdatedAt ? Date.parse(input.localUpdatedAt) : NaN;
  const disagrees = (input.mapped.title != null && input.localTitle != null && input.mapped.title !== input.localTitle)
    || (input.mapped.state != null && input.localState != null && input.mapped.state !== input.localState);
  if (!disagrees) return { action: 'apply', reason: 'no_disagreement' };
  if (Number.isFinite(extAt) && (!Number.isFinite(locAt) || extAt > locAt)) {
    return { action: 'apply', reason: 'external_newer' };
  }
  if (input.policy === 'external_wins') return { action: 'apply', reason: 'external_wins' };
  if (input.policy === 'local_wins') return { action: 'skip', reason: 'local_wins' };
  return { action: 'conflict', reason: 'manual_conflict' };
}

// ------------------------------------------------------------ retry / DLQ
/** Retryable provider answers: rate limit and server errors only. */
export function repoRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

/** Bounded exponential backoff honouring Retry-After (seconds), capped. */
export function repoRetryDelayMs(attempt: number, retryAfterSeconds?: number | null): number {
  if (retryAfterSeconds && retryAfterSeconds > 0) return Math.min(retryAfterSeconds * 1000, 60_000);
  return Math.min(500 * 2 ** Math.max(0, attempt), 30_000);
}

export const REPO_MAX_ATTEMPTS = 3;
