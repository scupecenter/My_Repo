import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/**
 * The Integration section (spec docs/spec/erp-linkage.md, PR-B): the client of the ops screens (the Integration menu) and of the
 * Settings tab. Every door accepts a System Admin or a delegate of admin.integrations (admin.settings view/edit during the
 * transition). Every door path of the section lives in this one file so the rebase onto PR-A's later heads touches one place.
 * Everything is off by default; a link is created disabled in test mode.
 */

// ---------------------------------------------------------------- types (mirror of the spec's data model)

type LinkChannel = 'rest' | 'webhook' | 'file_sftp' | 'folder' | 'email';
type LinkMode = 'test' | 'live';

interface IntegrationLink {
  id: string;
  code: string;
  label: string;
  channel: LinkChannel;
  registers: string[];
  mode: LinkMode;
  enabled: boolean;
  schedule: { kind?: 'pull' | 'push' | 'reconciliation' | 'health'; every_minutes?: number } | null;
  silence_window: string | null;
  mask_list: string[];
  identities: LinkIdentityRef[];
  /** Row version: the If-Match of the link saves. */
  rev: number;
  contract_version: string;
  last_run_at: string | null;
  last_success_at: string | null;
  status: 'ok' | 'failing' | 'off' | 'never';
  version: number;
}

interface LinkIdentityRef { id: string; label: string; prefixes: string[]; expires_at: string; ip_allowlist: string[]; last_used_at: string | null; revoked: boolean }

interface IntegrationRun {
  id: string;
  link_id: string;
  link_label: string;
  kind: 'pull' | 'push' | 'reconciliation' | 'health';
  started_at: string;
  finished_at: string | null;
  counts: { read: number; created: number; updated: number; skipped: number; failed: number };
  reversible: boolean;
  reversed_at: string | null;
  status: string;
}

interface JournalRow {
  id: string;
  at: string;
  direction: 'in' | 'out';
  link_id: string | null;
  link_label: string | null;
  kind: string;
  status: string;
  correlation_id: string | null;
  detail: string | null;
}

interface DeadLetterRow {
  id: string;
  source: 'delivery' | 'outbox';
  at: string;
  link_id: string | null;
  link_label: string | null;
  direction: 'in' | 'out';
  payload_summary: string;
  error: string;
  attempts: number;
  requeues: number;
}

interface ConflictRow {
  id: string;
  at: string;
  link_id: string | null;
  link_label: string;
  register_key: string;
  record_id: string;
  record_label: string;
  field: string;
  incoming: string | null;
  current: string | null;
  resolution: string | null;
  state: 'open' | 'resolved';
}

interface ReconRow {
  id: string;
  link_id: string;
  link_label: string;
  register_key: string;
  record_id: string | null;
  field: string;
  incoming: string | null;
  current: string | null;
  state: string;
  resolution: string | null;
  created_at: string;
}

interface LinkHealth {
  link_id: string;
  code: string;
  label: string;
  mode: LinkMode;
  enabled: boolean;
  last_success_at: string | null;
  lag_seconds: number | null;
  dead_count: number;
  failure_rate_pct: number;
  status: 'ok' | 'warn' | 'failing' | 'off';
  silenced_until: string | null;
}

interface GraphNode { id: string; label: string; kind: 'register' | 'erp_entity' }
interface GraphEdge { from: string; to: string; field: string; relation: string | null; integrity_mode: string | null; direction: 'in' | 'out' | 'both' | null }
interface RelationGraph { nodes: GraphNode[]; edges: GraphEdge[] }

export interface Page<T> { items: T[]; page: { limit: number; next_cursor: string | null } }

// ---------------------------------------------------------------- response adapters
// The doors answer with the shapes of the database functions (links, runs, entries, dead, conflicts ...). The screens read the flat
// shapes above, so every read maps once, here.

type J = Record<string, unknown>;
const arr = (d: unknown, ...keys: string[]): J[] => {
  if (Array.isArray(d)) return d as J[];
  const o = (d ?? {}) as J;
  for (const k of [...keys, 'items']) if (Array.isArray(o[k])) return o[k] as J[];
  return [];
};
const str = (v: unknown): string | null => (v === null || v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v));
const num = (v: unknown, d = 0) => (typeof v === 'number' ? v : d);

interface RawLink extends J { id: string; code: string; label: string }
const fetchRawLinks = async (): Promise<RawLink[]> => arr(await api.get<unknown>('/settings/integration/links'), 'links') as RawLink[];

function mapLink(l: J, health?: J): IntegrationLink {
  const lastRun = (health?.last_run ?? null) as J | null;
  const enabled = !!l.enabled;
  const status: IntegrationLink['status'] = !enabled ? 'off' : !lastRun ? 'never' : lastRun.status === 'failed' ? 'failing' : 'ok';
  return {
    id: String(l.id), code: String(l.code), label: String(l.label), channel: l.channel as LinkChannel,
    registers: (l.registers as string[] | null) ?? [], mode: l.mode as LinkMode, enabled,
    schedule: (l.schedule as IntegrationLink['schedule']) ?? null,
    silence_window: (l.silence_window as string | null) ?? null,
    mask_list: (l.mask_list as string[] | null) ?? [],
    identities: (l.identities as LinkIdentityRef[] | null) ?? [],
    rev: num(l.rev, 1),
    contract_version: String(l.contract_version ?? 'latest'),
    last_run_at: lastRun ? str(lastRun.started_at) : null,
    last_success_at: str(health?.last_success_at),
    status, version: num(l.rev, 1),
  };
}

const runStatus = (s: unknown) => (s === 'ok' ? 'done' : String(s ?? ''));

// ---------------------------------------------------------------- ops screens (the Integration menu)

export const useIntegrationLinks = () =>
  useQuery({
    queryKey: ['integration', 'links'], staleTime: 15_000,
    queryFn: async () => {
      const [links, health] = await Promise.all([fetchRawLinks(), api.get<unknown>('/integration/health')]);
      const h = new Map(arr(health, 'links').map((x) => [String(x.link_id), x]));
      return { items: links.filter((l) => !l.archived).map((l) => mapLink(l, h.get(l.id))) };
    },
  });

export const useIntegrationRuns = (q: { link?: string; status?: string; day?: string }) =>
  useQuery({
    queryKey: ['integration', 'runs', q], staleTime: 15_000,
    queryFn: async () => {
      const [raw, links] = await Promise.all([api.get<unknown>('/integration/runs', { query: { link: q.link || undefined } }), fetchRawLinks()]);
      const label = new Map(links.map((l) => [l.id, l.label]));
      const items: IntegrationRun[] = arr(raw, 'runs').map((r) => {
        const c = (r.counts ?? {}) as J;
        const status = runStatus(r.status);
        return {
          id: String(r.id), link_id: String(r.link_id), link_label: label.get(String(r.link_id)) ?? '-', kind: r.kind as IntegrationRun['kind'],
          started_at: String(r.started_at ?? r.created_at), finished_at: str(r.finished_at),
          counts: { read: num(c.read), created: num(c.created), updated: num(c.updated), skipped: num(c.skipped), failed: num(c.failed) },
          reversible: !!r.batch_id && (status === 'done' || status === 'failed'), reversed_at: status === 'rolled_back' ? str(r.finished_at) ?? str(r.started_at) : null,
          status,
        } as IntegrationRun;
      }).filter((r) => (!q.status || r.status === q.status) && (!q.day || r.started_at.startsWith(q.day)));
      return { items, page: { limit: items.length, next_cursor: null } } as Page<IntegrationRun>;
    },
  });

export const useIntegrationJournal = (q: { link?: string; status?: string; day?: string; cursor?: string }) =>
  useQuery({
    queryKey: ['integration', 'journal', q], staleTime: 15_000,
    queryFn: async () => {
      const raw = await api.get<unknown>('/integration/journal', { query: { link: q.link || undefined } });
      const items: JournalRow[] = arr(raw, 'entries').map((e) => {
        const d = (e.detail ?? {}) as J;
        const kind = String(e.kind);
        return {
          id: String(e.id), at: String(e.at), direction: (kind === 'delivery' || kind === 'run' ? 'out' : 'in') as JournalRow['direction'], link_id: q.link || null, link_label: null,
          kind: kind === 'run' ? String(d.run_kind ?? kind) : kind === 'delivery' ? String(d.op ?? kind) : kind,
          status: runStatus(d.status), correlation_id: null,
          detail: kind === 'conflict' ? `${str(d.register_key) ?? ''} ${str(d.field_code) ?? ''}`.trim() : str(d.last_error) ?? str(d.error) ?? str(d.register_key),
        };
      }).filter((r) => (!q.status || r.status === q.status) && (!q.day || r.at.startsWith(q.day)));
      return { items, page: { limit: items.length, next_cursor: null } } as Page<JournalRow>;
    },
  });

export const useDeadLetter = (q: { link?: string }) =>
  useQuery({
    queryKey: ['integration', 'dead-letter', q], staleTime: 15_000,
    queryFn: async () => {
      const [raw, links] = await Promise.all([api.get<unknown>('/integration/dead-letter', { query: { link: q.link || undefined } }), fetchRawLinks()]);
      const label = new Map(links.map((l) => [l.id, l.label]));
      const items: DeadLetterRow[] = arr(raw, 'dead').map((r) => ({
        id: String(r.id), source: 'delivery' as const, at: String(r.created_at), link_id: str(r.link_id), link_label: label.get(String(r.link_id)) ?? null, direction: 'out' as const,
        payload_summary: `${str(r.op) ?? ''} ${str(r.register_key) ?? ''}`.trim(), error: str(r.last_error) ?? String(r.last_status ?? ''),
        attempts: num(r.attempts), requeues: 0,
      }));
      // Dead outbox rows (9902) sit in the same list: visible failure, requeue only, never discarded unseen.
      for (const r of arr(raw, 'outbox_dead')) items.push({
        id: String(r.id), source: 'outbox', at: String(r.dead_at ?? r.occurred_at), link_id: null, link_label: null, direction: 'out',
        payload_summary: `${str(r.op) ?? ''} ${str(r.register_key) ?? ''}`.trim(), error: str(r.last_error) ?? '',
        attempts: num(r.attempts), requeues: 0,
      });
      return { items, page: { limit: items.length, next_cursor: null } } as Page<DeadLetterRow>;
    },
  });

export const useConflicts = (q: { link?: string; state?: string }) =>
  useQuery({
    queryKey: ['integration', 'conflicts', q], staleTime: 15_000,
    queryFn: async () => {
      const raw = await api.get<unknown>('/integration/conflicts', { query: { link: q.link || undefined, state: q.state || undefined } });
      const items: ConflictRow[] = arr(raw, 'conflicts').map((c) => ({
        id: String(c.id), at: String(c.created_at), link_id: str(c.link_id), link_label: '-', register_key: String(c.register_key), record_id: String(c.record_id),
        record_label: String(c.record_id).slice(0, 8), field: String(c.field_code), incoming: str(c.incoming), current: str(c.current),
        state: c.state === 'resolved' ? 'resolved' : 'open', resolution: str(c.resolution),
      }));
      return { items, page: { limit: items.length, next_cursor: null } } as Page<ConflictRow>;
    },
  });

export const useReconciliation = (q: { link?: string; cursor?: string }) =>
  useQuery({
    queryKey: ['integration', 'reconciliation', q], staleTime: 30_000,
    queryFn: async (): Promise<Page<ReconRow>> => {
      const [raw, links] = await Promise.all([api.get<{ items: J[]; next_cursor: string | null }>('/integration/reconciliation', { query: { link: q.link || undefined, cursor: q.cursor || undefined } }), fetchRawLinks()]);
      const labels = new Map(links.map((l) => [l.id, l.label]));
      const items = raw.items.map((r): ReconRow => ({
        id: String(r.id), link_id: String(r.link_id), link_label: labels.get(String(r.link_id)) ?? '-', register_key: String(r.register_key),
        record_id: str(r.record_id), field: String(r.field_code), incoming: str(r.incoming), current: str(r.current), state: String(r.state),
        resolution: str(r.resolution), created_at: String(r.created_at),
      }));
      return { items, page: { limit: items.length, next_cursor: raw.next_cursor } };
    },
  });

export const useIntegrationHealth = () =>
  useQuery({
    queryKey: ['integration', 'health'], staleTime: 15_000, refetchInterval: 60_000, refetchIntervalInBackground: false,
    queryFn: async () => {
      const [raw, links, glob] = await Promise.all([api.get<unknown>('/integration/health'), fetchRawLinks(), api.get<J>('/settings/integration/global').catch(() => ({} as J))]);
      const byId = new Map(links.map((l) => [l.id, l]));
      const th = ((glob.health ?? {}) as J);
      const items: LinkHealth[] = arr(raw, 'links').map((h) => {
        const l = byId.get(String(h.link_id));
        const enabled = !!h.enabled;
        const rate = Math.round(num(h.error_rate_24h) * 10000) / 100;
        const dead = num(h.dead_count);
        const status: LinkHealth['status'] = !enabled ? 'off' : (dead >= num(th.dead_threshold, 1) && dead > 0) || rate >= num(th.failure_rate_pct, 20) ? 'failing' : dead > 0 || rate > 0 ? 'warn' : 'ok';
        return {
          link_id: String(h.link_id), code: String(h.code), label: l?.label ?? String(h.code), mode: h.mode as LinkMode, enabled,
          last_success_at: str(h.last_success_at), lag_seconds: typeof h.lag_seconds === 'number' ? h.lag_seconds : null, dead_count: dead, failure_rate_pct: rate, status, silenced_until: str(h.silenced_until ?? byId.get(String(h.link_id))?.silenced_until ?? l?.silence_window),
        };
      });
      return { items };
    },
  });

export const useRelationGraph = () =>
  useQuery({ queryKey: ['integration', 'graph'], staleTime: 60_000, queryFn: () => api.get<RelationGraph>('/integration/graph') });

// ---------------------------------------------------------------- actions (overrides of the automations; every write asks a reason)

function useIntegrationAction<TArgs extends { id: string }>(path: (a: TArgs) => string, invalidate: string[], bodyOf?: (a: TArgs) => J) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, TArgs & { reason?: string }>({
    // The id stays in the path; every other argument rides in the body beside the reason.
    mutationFn: (a) => api.post(path(a), { body: { ...(bodyOf ? bodyOf(a) : Object.fromEntries(Object.entries(a as Record<string, unknown>).filter(([k]) => k !== 'id' && k !== 'reason'))), reason: a.reason } }),
    onSuccess: () => { for (const k of invalidate) void qc.invalidateQueries({ queryKey: ['integration', k] }); },
  });
}

export type RunKind = 'pull' | 'push' | 'reconciliation' | 'health';
export const RUN_KINDS: readonly RunKind[] = ['pull', 'push', 'reconciliation', 'health'];

/** Run now (27): one run of the chosen kind; pause stops the schedule (the link stays, switched off). */
export const useRunNow = () => useIntegrationAction<{ id: string; kind: RunKind }>((a) => `/integration/links/${a.id}/run-now`, ['runs', 'health', 'links', 'journal']);
export const useEnableLink = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { link: IntegrationLink; reason: string }>({
    mutationFn: ({ link, reason }) => api.put(`/settings/integration/links/${link.id}`, { body: { code: link.code, label: link.label, enabled: true, reason }, version: link.rev }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration'] }),
  });
};
/** Archive (delete) a link: it stops, leaves every list, and its identities and subscriptions stop with it. */
export const useArchiveLink = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/settings/integration/links/${id}/archive`, { body: { archived: true, reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration'] }),
  });
};
/** Test/live mode of a link, saved with the link's row version in If-Match. */
export const useSetLinkMode = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { link: IntegrationLink; mode: LinkMode; reason: string }>({
    mutationFn: ({ link, mode, reason }) => api.put(`/settings/integration/links/${link.id}`, { body: { code: link.code, label: link.label, mode, reason }, version: link.rev }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration'] }),
  });
};
export const usePauseLink = () => useIntegrationAction<{ id: string }>((a) => `/integration/links/${a.id}/pause`, ['links', 'health', 'link-policies']);
/** Rollback of a run (35): reverses its batch through the version chain. */
export const useRollbackRun = () => useIntegrationAction<{ id: string }>((a) => `/integration/runs/${a.id}/rollback`, ['runs', 'journal']);
/** Dead letter (10): re-queue or discard one delivery. */
export const useRequeueDead = () => useIntegrationAction<{ id: string }>((a) => `/integration/deliveries/${a.id}/requeue`, ['dead-letter', 'health']);
export const useDiscardDead = () => useIntegrationAction<{ id: string }>((a) => `/integration/deliveries/${a.id}/discard`, ['dead-letter', 'health']);
/** Dead outbox row (9902): re-queue it; there is no discard, the decision is kept. */
export const useRequeueOutboxDead = () => useIntegrationAction<{ id: string }>((a) => `/integration/outbox/${a.id}/requeue`, ['dead-letter', 'health']);
/** Expose only the two choices the service can distinguish. */
export type Resolution = 'erp_wins' | 'system_wins';
export const RESOLUTIONS: readonly Resolution[] = ['erp_wins', 'system_wins'];
export const useResolveConflict = () => {
  const qc = useQueryClient();
  return useMutation<{ applied?: boolean }, ApiError, { id: string; resolution: Resolution; reason: string }>({
    mutationFn: ({ id, reason, resolution }) => api.post(`/integration/conflicts/${id}/resolve`, { body: { resolution, reason } }),
    onSuccess: () => {
      for (const key of ['conflicts', 'health', 'journal', 'reconciliation']) void qc.invalidateQueries({ queryKey: ['integration', key] });
    },
  });
};
/** Reconciliation (34): a reconciliation run now for a link. */
export const useReconcileNow = () => useIntegrationAction<{ id: string }>((a) => `/integration/links/${a.id}/run-now`, ['reconciliation', 'runs'], () => ({ kind: 'reconciliation' }));
/** Health (37): a silence window for the threshold alerts of a link. */
export const useSilenceLink = () => useIntegrationAction<{ id: string; until: string }>((a) => `/integration/links/${a.id}/silence`, ['health', 'links', 'link-policies']);

// ---------------------------------------------------------------- settings tab (admin doors; every change: reason + If-Match + audit row + change log)

/** The tab-level defaults (integrations.global, seeded by migration 9569). */
export interface IntegrationsGlobal {
  skew_seconds: number;
  idempotency_window_hours: number;
  retry: { max_attempts: number; backoff: 'fixed' | 'exponential'; base_seconds: number; jitter: boolean };
  dlq_retention_days: number;
  mapping_max_entries: number;
  value_maps_max_entries: number;
  journal_retention_days: number;
  journal_page_size: number;
  conflicts_retention_days: number;
  rollback_window_days: number;
  identities_max_per_link: number;
  identities_expiry_days: number;
  identities_rate_per_min: number;
  keys_max_active: number;
  credential_expiry_days: number;
  health: { dead_threshold: number; failure_rate_pct: number; no_success_hours: number };
  correlation_header: string;
  outbox: { enabled: boolean; retention_days: number };
  subscription_api_enabled: boolean;
  feed_page_cap: number;
  currency_precision: number;
  version: number;
}

export const useIntegrationsGlobal = () =>
  useQuery({
    queryKey: ['integration', 'global'], staleTime: 15_000,
    queryFn: async () => { const g = await api.get<J>('/settings/integration/global'); return { ...g, version: num(g.version ?? g.rev, 1) } as unknown as IntegrationsGlobal; },
  });

export const useSaveIntegrationsGlobal = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { value: IntegrationsGlobal; reason: string }>({
    // The whole object goes back with the reason; the version rides in If-Match, not in the value.
    mutationFn: ({ value, reason }) => { const { version, ...rest } = value; return api.put('/settings/integration/global', { body: { value: rest, reason }, version }); },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration', 'global'] }),
  });
};

/** A data-defined message template (41: EDI formats and the like): a data row, copied on apply, never edited in place once shipped. */
interface IntegrationTemplate {
  id: string;
  code: string;
  label: string;
  direction: 'in' | 'out' | 'both';
  format: 'json' | 'csv' | 'fixed' | 'xml' | 'edifact';
  enabled: boolean;
  builtin: boolean;
  body: Record<string, unknown>;
  version: number;
}

export const useIntegrationTemplates = () =>
  useQuery({
    queryKey: ['integration', 'templates'], staleTime: 30_000,
    queryFn: async () => ({
      items: arr(await api.get<unknown>('/settings/integration/templates'), 'templates').filter((t) => !t.archived_at).map((t): IntegrationTemplate => ({
        id: String(t.id), code: String(t.code), label: String(t.label), direction: (t.direction ?? 'both') as IntegrationTemplate['direction'], format: (t.format ?? 'json') as IntegrationTemplate['format'],
        enabled: t.enabled !== false, builtin: /^(generic|builtin)/.test(String(t.code)) || t.builtin === true, body: (t.spec ?? {}) as Record<string, unknown>, version: num(t.row_version, 1),
      })),
    }),
  });

export const useSaveTemplate = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string | null; body: Partial<IntegrationTemplate>; reason: string; version?: number }>({
    mutationFn: ({ id, body, reason, version }) => {
      const doc = { code: body.code, label: body.label, direction: body.direction, format: body.format, enabled: body.enabled, spec: body.body, reason };
      return id ? api.put(`/settings/integration/templates/${id}`, { body: doc, version }) : api.post('/settings/integration/templates', { body: doc });
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration', 'templates'] }),
  });
};

/** An integration identity (28): a scoped, expiring, IP-restricted machine identity; the token shows once. */
interface IntegrationIdentity {
  id: string;
  link_id: string;
  label: string;
  prefixes: string[];
  expires_at: string;
  ip_allowlist: string[];
  last_used_at: string | null;
  revoked_at: string | null;
}

export const useIntegrationIdentities = (link?: string) =>
  useQuery({
    queryKey: ['integration', 'identities', link ?? ''], staleTime: 15_000,
    queryFn: async () => ({
      items: arr(await api.get<unknown>('/settings/integration/identities', { query: { link: link || undefined } }), 'identities').map((i): IntegrationIdentity => ({
        id: String(i.id), link_id: String(i.link_id ?? link ?? ''), label: String(i.label), prefixes: (i.prefixes as string[] | null) ?? [], expires_at: String(i.expires_at),
        ip_allowlist: (i.ip_allowlist as string[] | null) ?? [], last_used_at: str(i.last_used_at), revoked_at: i.revoked_at ? String(i.revoked_at) : i.revoked === true ? 'revoked' : null,
      })),
    }),
  });

/** The answer of a create: the token shows exactly once, never again. */
export interface IdentityCreated { id: string; secret: string }

export const useCreateIdentity = () => {
  const qc = useQueryClient();
  return useMutation<IdentityCreated, ApiError, { link_id: string; label: string; prefixes: string[]; expires_at: string; ip_allowlist: string[]; reason: string }>({
    mutationFn: async (a) => { const r = await api.post<J>('/settings/integration/identities', { body: a }); return { id: String(r.id ?? ''), secret: String(r.token ?? r.secret ?? '') }; },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['integration', 'identities'] }); void qc.invalidateQueries({ queryKey: ['integration', 'links'] }); },
  });
};

export const useRevokeIdentity = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; reason: string }>({
    mutationFn: (a) => api.post(`/settings/integration/identities/${a.id}/revoke`, { body: { reason: a.reason } }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['integration', 'identities'] }); void qc.invalidateQueries({ queryKey: ['integration', 'links'] }); },
  });
};

/** Field ownership (21): register > field, owner this system | ERP | shared; enforced in the record editor, ingest and the outbound build. */
export interface OwnershipRow { register_key: string; field: string; owner: 'this_system' | 'erp' | 'shared'; warn_on_edit: boolean }

export const useOwnership = (register?: string) =>
  useQuery({
    queryKey: ['integration', 'ownership', register ?? ''], staleTime: 30_000,
    queryFn: async () => ({
      items: arr(await api.get<unknown>('/integration/ownership', { query: { register: register || undefined } }), 'ownership', 'rows').map((r): OwnershipRow => ({
        register_key: String(r.register_key ?? r.register), field: String(r.field), owner: r.owner as OwnershipRow['owner'], warn_on_edit: !!(r.owner_warn_on_edit ?? r.warn_on_edit),
      })),
    }),
  });

/** One PUT per changed row ({register, field, owner, owner_warn_on_edit, reason}). */
export const useSaveOwnership = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { rows: OwnershipRow[]; reason: string }>({
    mutationFn: async (a) => { for (const r of a.rows) await api.put('/integration/ownership', { body: { register: r.register_key, field: r.field, owner: r.owner, owner_warn_on_edit: r.warn_on_edit, reason: a.reason } }); return null; },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration', 'ownership'] }),
  });
};

/** The full per-link policy block (the Link editor): fetched and saved as one document with If-Match. */
export type LinkPolicies = Record<string, unknown> & { id: string; version: number };

export const useLinkPolicies = (id: string | null) =>
  useQuery({
    queryKey: ['integration', 'link-policies', id], enabled: !!id,
    queryFn: async () => {
      const p = await api.get<J>(`/integration/links/${id}/policies`);
      if (p.id !== id || typeof p.version !== 'number' || !Number.isInteger(p.version) || p.version < 1) throw new Error('No current link policy version.');
      return { ...p, id, version: p.version } as LinkPolicies;
    },
  });

export const useSaveLinkPolicies = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; value: LinkPolicies; reason: string }>({
    mutationFn: ({ id, value, reason }) => { const { version, schedule, dlq, idempotency_required, provenance_enabled, conflict_policy, mask_list } = value; return api.put(`/integration/links/${id}/policies`, { body: { schedule, dlq, idempotency_required, provenance_enabled, conflict_policy, mask_list, reason }, version }); },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['integration', 'link-policies'] }); void qc.invalidateQueries({ queryKey: ['integration', 'links'] }); },
  });
};

export const useCreateLink = () => {
  const qc = useQueryClient();
  return useMutation<{ id: string }, ApiError, { code: string; label: string; channel: LinkChannel; reason: string }>({
    mutationFn: async (a) => { const r = await api.post<J>('/settings/integration/links', { body: a }); return { id: String(r.id ?? '') }; },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration', 'links'] }),
  });
};

// ---------------------------------------------------------------- value maps (G9) and record references (G5)

export interface ValueMapRow { field_code: string; map_kind: 'value' | 'currency' | 'uom'; from_value: string; to_value: string; precision: number | null }

export const useValueMaps = (linkId: string) => useQuery({
  queryKey: ['integration', 'value-maps', linkId], enabled: !!linkId,
  queryFn: async () => {
    const result = await api.get<{ rows: ValueMapRow[]; version: number }>(`/settings/integration/links/${linkId}/value-maps`);
    if (!Array.isArray(result.rows) || !Number.isInteger(result.version) || result.version < 1) throw new Error('No current value map version.');
    return result;
  },
});

/** The whole set of a link, saved at once with the link's row version in If-Match. */
export const useSaveValueMaps = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; rev: number; rows: ValueMapRow[]; reason: string }>({
    mutationFn: ({ id, rev, rows, reason }) => api.put(`/settings/integration/links/${id}/value-maps`, { body: { rows: rows.map(({ field_code, map_kind, from_value, to_value, precision }, sort) => ({ field_code, map_kind, from_value, to_value, precision, sort })), reason }, version: rev }),
    onSuccess: (_result, { id }) => {
      void qc.invalidateQueries({ queryKey: ['integration', 'value-maps', id] });
      void qc.invalidateQueries({ queryKey: ['integration', 'links'] });
    },
  });
};

interface RecordRef { record_id: string; register_key: string; external_ref: string; link_id: string }
export const useRecordRefs = (link: string, register: string) =>
  useQuery({
    queryKey: ['integration', 'record-refs', link, register], enabled: !!link,
    queryFn: async () => ({
      items: arr(await api.get<unknown>('/integration/record-refs', { query: { link, register: register || undefined } }), 'refs', 'records').map((r): RecordRef => ({
        record_id: String(r.record_id ?? r.id), register_key: String(r.register_key ?? register), external_ref: String(r.external_ref ?? r.ref), link_id: String(r.link_id ?? link),
      })),
    }),
  });

interface ProvenanceField { field_code: string; source: string; request_id: string | null; at: string }
export const useIntegrationProvenance = (recordId: string) => useQuery({
  queryKey: ['integration', 'provenance', recordId], enabled: !!recordId,
  queryFn: () => api.get<{ fields: ProvenanceField[] }>(`/integration/records/${encodeURIComponent(recordId)}/provenance`),
});

/** How an inbound source matches records (ERP-22, FM-15, FM-16): create only, match on a key, or upsert. */
export interface InboundMatch { link_id: string | null; match_mode: 'create' | 'match' | 'upsert'; match_key: string | null; ops_enabled: boolean }
export interface InboundSource { id: string; label: string; archived?: boolean; rev: number; link_id?: string | null; match_mode?: InboundMatch['match_mode']; match_key?: string | null; ops_enabled?: boolean }
export const useInboundSources = () => useQuery({
  queryKey: ['integration', 'inbound-sources'],
  queryFn: () => api.get<{ sources: InboundSource[] }>('/settings/integrations/inbound'),
});

export const useSaveInboundMatch = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { source_id: string; version: number; value: InboundMatch; reason: string }>({
    mutationFn: ({ source_id, version, value, reason }) => api.put(`/settings/integration/inbound-sources/${source_id}/link`, { body: { ...value, reason }, version }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration', 'inbound-sources'] }),
  });
};

// ---------------------------------------------------------------- subscriptions (per-destination mask)

export interface IntegrationSubscription { id: string; link_id: string; label: string; target: string; events: string[]; active: boolean; has_secret: boolean; masked_fields: string[] | null; rev: number | null }
export const useIntegrationSubscriptions = (link: string) =>
  useQuery({
    queryKey: ['integration', 'subscriptions', link], enabled: !!link,
    queryFn: async () => ({
      items: arr(await api.get<unknown>('/settings/integration/subscriptions', { query: { link } }), 'subscriptions').filter((s) => !s.archived_at).map((s): IntegrationSubscription => ({
        id: String(s.id), link_id: String(s.link_id ?? link), label: String(s.label), target: String(s.target), events: (s.events as string[] | null) ?? [], active: s.active !== false, has_secret: s.has_secret === true,
        masked_fields: Array.isArray(s.masked_fields) && s.masked_fields.every((x) => typeof x === 'string') ? s.masked_fields : null,
        rev: Number.isInteger(s.row_version) ? Number(s.row_version) : null,
      })),
    }),
  });

export const useSaveSubscriptionMask = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { sub: IntegrationSubscription; masked_fields: string[]; reason: string }>({
    mutationFn: ({ sub, masked_fields, reason }) => {
      if (sub.rev === null || sub.masked_fields === null) throw new Error('No current destination mask version.');
      return api.put(`/settings/integration/subscriptions/${sub.id}`, {
        body: { link_id: sub.link_id, label: sub.label, target: sub.target, events: sub.events, active: sub.active, masked_fields, reason }, version: sub.rev,
      });
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration', 'subscriptions'] }),
  });
};


/** A new outbound destination of a link: https target, sealed secret (write-only, never returned), event kinds. */
export const useCreateSubscription = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { link_id: string; label: string; target: string; secret?: string; events: string[]; reason: string }>({
    mutationFn: (a) => api.post('/settings/integration/subscriptions', { body: { ...a, active: true } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration', 'subscriptions'] }),
  });
};
/** Archive (delete) a destination: deliveries to it stop and it leaves the list. */
export const useArchiveSubscription = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/settings/integration/subscriptions/${id}/archive`, { body: { archived: true, reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration', 'subscriptions'] }),
  });
};
/** Archive (delete) a template; the door refuses while a live link names it. */
export const useArchiveTemplate = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`/settings/integration/templates/${id}/archive`, { body: { archived: true, reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration', 'templates'] }),
  });
};

// ---------------------------------------------------------------- execution auditor (INT-EXEC-AUDITOR)

export interface AuditorSettings {
  version: number;
  enabled: boolean;
  interval_minutes: number;
  batch_size: number;
  notify_admins: boolean;
  notify_min_severity: string;
  auto_resolve: boolean;
  retention_days: number;
  rules: Record<string, boolean>;
  thresholds: Record<string, number>;
  ai: { enabled: boolean; max_findings: number; max_advice_chars: number; language: string };
}

export interface AuditorFinding {
  id: string;
  rule: string;
  severity: string;
  subject_type: string;
  subject_id: string;
  subject_label: string;
  evidence: Record<string, unknown>;
  state: string;
  occurrences: number;
  first_seen_at: string;
  last_seen_at: string;
  resolved_at: string | null;
  suppressed_until: string | null;
  row_version: number;
}

export interface AuditorOverview {
  settings: AuditorSettings;
  counts: Record<string, number>;
  by_rule: Record<string, number>;
  last_run: { id: string; trigger: string; status: string; started_at: string; finished_at: string | null; summary: Record<string, unknown> } | null;
  findings: AuditorFinding[];
}

export const AUDITOR_RULE_KEYS = [
  'stuck_run', 'failed_runs', 'dead_deliveries', 'stuck_deliveries',
  'outbox_backlog', 'open_conflicts', 'inbound_dead', 'inbound_rejected',
  'circuit_open', 'credential_expiry', 'link_no_success',
] as const;

export const AUDITOR_THRESHOLD_KEYS = [
  'stuck_run_minutes', 'queued_run_minutes', 'failed_run_count', 'failed_run_window_hours',
  'dead_delivery_count', 'dead_window_hours', 'stuck_delivery_minutes', 'outbox_oldest_minutes',
  'outbox_backlog_count', 'conflict_age_hours', 'inbound_dead_count', 'inbound_rejected_count',
  'inbound_window_hours', 'credential_expiry_days', 'link_no_success_hours',
] as const;

/** The shipped defaults, for the restore-defaults action of the screen. */
export const AUDITOR_DEFAULT_SETTINGS: AuditorSettings = {
  version: 1, enabled: true, interval_minutes: 15, batch_size: 200,
  notify_admins: true, notify_min_severity: 'high', auto_resolve: true, retention_days: 180,
  rules: Object.fromEntries(AUDITOR_RULE_KEYS.map((k) => [k, true])),
  thresholds: {
    stuck_run_minutes: 120, queued_run_minutes: 240, failed_run_count: 3,
    failed_run_window_hours: 24, dead_delivery_count: 1, dead_window_hours: 24,
    stuck_delivery_minutes: 180, outbox_oldest_minutes: 120, outbox_backlog_count: 1000,
    conflict_age_hours: 72, inbound_dead_count: 1, inbound_rejected_count: 20,
    inbound_window_hours: 24, credential_expiry_days: 14, link_no_success_hours: 48,
  },
};

export const useIntegrationAuditor = (state: string) => useQuery({
  queryKey: ['integration', 'auditor', state],
  queryFn: () => api.get<AuditorOverview>('/settings/integrations/auditor', {
    query: { state: state || undefined, limit: 100 },
  }),
});

export const useSaveAuditorSettings = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { settings: AuditorSettings; version: number; reason: string }>({
    mutationFn: ({ settings, version, reason }) =>
      api.put('/settings/integrations/auditor/settings', { body: { settings, version, reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration', 'auditor'] }),
  });
};

export const useAuditorFindingAction = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; action: string; suppress_days?: number; reason: string }>({
    mutationFn: ({ id, action, suppress_days, reason }) =>
      api.post(`/settings/integrations/auditor/findings/${id}/actions`, { body: { action, suppress_days, reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration', 'auditor'] }),
  });
};

export const useRunAuditor = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { reason: string }>({
    mutationFn: ({ reason }) => api.post('/settings/integrations/auditor/runs', { body: { reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration', 'auditor'] }),
  });
};

export interface AuditorAiAdvice {
  advice: string;
  can_execute: false;
  hitl_required: true;
  findings_considered: number;
}

/** Advisory only: can_execute=false hard, HITL mandatory, ai.view + scope enforced server-side. */
export const useAuditorAiExplain = () => useMutation<AuditorAiAdvice, ApiError, { question?: string }>({
  mutationFn: ({ question }) => api.post('/settings/integrations/auditor/ai/explain', { body: { question } }),
});
