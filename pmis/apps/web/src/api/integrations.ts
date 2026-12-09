import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/**
 * The Integration section (spec docs/spec/erp-linkage.md, PR-B): the client of the ops screens (the Integration menu) and of the
 * Settings tab. Every door accepts a System Admin or a delegate of admin.integrations (admin.settings view/edit during the
 * transition). Every door path of the section lives in this one file so the rebase onto PR-A's later heads touches one place.
 * Everything is off by default; a link is created disabled in test mode.
 */

// ---------------------------------------------------------------- types (mirror of the spec's data model)

export type LinkChannel = 'rest' | 'webhook' | 'file_sftp' | 'folder' | 'email';
export type LinkMode = 'test' | 'live';

export interface IntegrationLink {
  id: string;
  code: string;
  label: string;
  channel: LinkChannel;
  registers: string[];
  mode: LinkMode;
  enabled: boolean;
  schedule: { cron: string | null; window: 'anytime' | 'offhours'; batch_size: number } | null;
  contract_version: string;
  last_run_at: string | null;
  last_success_at: string | null;
  status: 'ok' | 'failing' | 'off' | 'never';
  version: number;
}

export interface IntegrationRun {
  id: string;
  link_id: string;
  link_label: string;
  kind: 'pull' | 'push' | 'recon' | 'health';
  started_at: string;
  finished_at: string | null;
  counts: { read: number; created: number; updated: number; skipped: number; failed: number };
  reversible: boolean;
  reversed_at: string | null;
}

export interface JournalRow {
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

export interface DeadLetterRow {
  id: string;
  at: string;
  link_id: string | null;
  link_label: string | null;
  direction: 'in' | 'out';
  payload_summary: string;
  error: string;
  attempts: number;
  requeues: number;
}

export interface ConflictRow {
  id: string;
  at: string;
  link_id: string;
  link_label: string;
  register_key: string;
  record_id: string;
  record_label: string;
  field: string;
  incoming: string | null;
  current: string | null;
  state: 'open' | 'resolved';
}

export interface ReconRow {
  id: string;
  link_id: string;
  link_label: string;
  register_key: string;
  period: string;
  count_ours: number;
  count_theirs: number;
  checksum_match: boolean;
  mismatches: number;
  ran_at: string;
}

export interface LinkHealth {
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

export interface GraphNode { key: string; label: string; kind: 'register' | 'entity' }
export interface GraphEdge { from: string; to: string; link_type: string | null; erp_entity: string | null; erp_relation: string | null; direction: 'in' | 'out' | 'both' | null }
export interface RelationGraph { nodes: GraphNode[]; edges: GraphEdge[] }

export interface Page<T> { items: T[]; page: { limit: number; next_cursor: string | null } }

// ---------------------------------------------------------------- ops screens (the Integration menu)

export const useIntegrationLinks = () =>
  useQuery({ queryKey: ['integration', 'links'], staleTime: 15_000, queryFn: () => api.get<{ items: IntegrationLink[] }>('/integration/links') });

export const useIntegrationRuns = (q: { link?: string; status?: string; day?: string }) =>
  useQuery({ queryKey: ['integration', 'runs', q], staleTime: 15_000, queryFn: () => api.get<Page<IntegrationRun>>('/integration/runs', { query: { link: q.link || undefined, status: q.status || undefined, day: q.day || undefined } }) });

export const useIntegrationJournal = (q: { link?: string; status?: string; day?: string; cursor?: string }) =>
  useQuery({ queryKey: ['integration', 'journal', q], staleTime: 15_000, queryFn: () => api.get<Page<JournalRow>>('/integration/journal', { query: { link: q.link || undefined, status: q.status || undefined, day: q.day || undefined, cursor: q.cursor || undefined } }) });

export const useDeadLetter = (q: { link?: string }) =>
  useQuery({ queryKey: ['integration', 'dead-letter', q], staleTime: 15_000, queryFn: () => api.get<Page<DeadLetterRow>>('/integration/dead-letter', { query: { link: q.link || undefined } }) });

export const useConflicts = (q: { link?: string; state?: string }) =>
  useQuery({ queryKey: ['integration', 'conflicts', q], staleTime: 15_000, queryFn: () => api.get<Page<ConflictRow>>('/integration/conflicts', { query: { link: q.link || undefined, state: q.state || undefined } }) });

export const useReconciliation = (q: { link?: string }) =>
  useQuery({ queryKey: ['integration', 'reconciliation', q], staleTime: 30_000, queryFn: () => api.get<Page<ReconRow>>('/integration/reconciliation', { query: { link: q.link || undefined } }) });

export const useIntegrationHealth = () =>
  useQuery({ queryKey: ['integration', 'health'], staleTime: 15_000, refetchInterval: 60_000, refetchIntervalInBackground: false, queryFn: () => api.get<{ items: LinkHealth[] }>('/integration/health') });

export const useRelationGraph = () =>
  useQuery({ queryKey: ['integration', 'graph'], staleTime: 60_000, queryFn: () => api.get<RelationGraph>('/integration/graph') });

// ---------------------------------------------------------------- actions (overrides of the automations; every write may ask a reason)

function useIntegrationAction<TArgs>(path: (a: TArgs) => string, invalidate: string[], method: 'post' | 'patch' = 'post') {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, TArgs & { reason?: string }>({
    // Every extra argument (a conflict pick, a silence-until) rides in the body beside the reason; the id stays in the path.
    mutationFn: (a) => api[method](path(a), { body: { ...Object.fromEntries(Object.entries(a as Record<string, unknown>).filter(([k]) => k !== 'id')), reason: a.reason } }),
    onSuccess: () => { for (const k of invalidate) void qc.invalidateQueries({ queryKey: ['integration', k] }); },
  });
}

/** Run now (27), pause/resume the schedule of a link. */
export const useRunNow = () => useIntegrationAction<{ id: string }>((a) => `/integration/links/${a.id}/run-now`, ['runs', 'health', 'links']);
export const usePauseLink = () => useIntegrationAction<{ id: string }>((a) => `/integration/links/${a.id}/pause`, ['links', 'health']);
/** Rollback of a run (35): reverses its batch through the version chain. */
export const useRollbackRun = () => useIntegrationAction<{ id: string }>((a) => `/integration/runs/${a.id}/rollback`, ['runs', 'journal']);
/** Dead letter (10): re-queue or discard one row. */
export const useRequeueDead = () => useIntegrationAction<{ id: string }>((a) => `/integration/dead-letter/${a.id}/requeue`, ['dead-letter', 'health']);
export const useDiscardDead = () => useIntegrationAction<{ id: string }>((a) => `/integration/dead-letter/${a.id}/discard`, ['dead-letter', 'health']);
/** Conflicts (18): the pick button - which side wins this field. */
export const useResolveConflict = () => useIntegrationAction<{ id: string; pick: 'incoming' | 'current' }>((a) => `/integration/conflicts/${a.id}/resolve`, ['conflicts', 'health']);
/** Reconciliation (34): run now for a link. */
export const useReconcileNow = () => useIntegrationAction<{ id: string }>((a) => `/integration/links/${a.id}/reconcile-now`, ['reconciliation']);
/** Health (37): a silence window for the threshold alerts of a link. */
export const useSilenceLink = () => useIntegrationAction<{ id: string; until: string }>((a) => `/integration/links/${a.id}/silence`, ['health']);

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
  useQuery({ queryKey: ['integration', 'global'], staleTime: 15_000, queryFn: () => api.get<IntegrationsGlobal>('/settings/integrations/global') });

export const useSaveIntegrationsGlobal = () => {
  const qc = useQueryClient();
  return useMutation<IntegrationsGlobal, ApiError, { value: IntegrationsGlobal; reason: string }>({
    mutationFn: ({ value, reason }) => api.patch<IntegrationsGlobal>('/settings/integrations/global', { body: { ...value, reason }, version: value.version }),
    onSuccess: (v) => qc.setQueryData(['integration', 'global'], v),
  });
};

/** A connector template (41): a data row, copied on apply, never edited in place once shipped. */
export interface IntegrationTemplate {
  id: string;
  code: string;
  label: string;
  kind: 'connector' | 'format' | 'value_map' | 'payload' | 'mapping';
  builtin: boolean;
  body: Record<string, unknown>;
  version: number;
}

export const useIntegrationTemplates = () =>
  useQuery({ queryKey: ['integration', 'templates'], staleTime: 30_000, queryFn: () => api.get<{ items: IntegrationTemplate[] }>('/integration/templates') });

export const useSaveTemplate = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string | null; body: Partial<IntegrationTemplate>; reason: string; version?: number }>({
    mutationFn: ({ id, body, reason, version }) =>
      id ? api.patch(`/integration/templates/${id}`, { body: { ...body, reason }, version }) : api.post('/integration/templates', { body: { ...body, reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration', 'templates'] }),
  });
};

/** An integration identity (28): a scoped, expiring, IP-restricted machine identity; the secret shows once. */
export interface IntegrationIdentity {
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
  useQuery({ queryKey: ['integration', 'identities', link ?? ''], staleTime: 15_000, queryFn: () => api.get<{ items: IntegrationIdentity[] }>('/integration/identities', { query: { link: link || undefined } }) });

/** The answer of a create: the secret shows exactly once, never again. */
export interface IdentityCreated { id: string; secret: string }

export const useCreateIdentity = () => {
  const qc = useQueryClient();
  return useMutation<IdentityCreated, ApiError, { link_id: string; label: string; prefixes: string[]; expires_at: string; ip_allowlist: string[]; reason: string }>({
    mutationFn: (a) => api.post<IdentityCreated>('/integration/identities', { body: a }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration', 'identities'] }),
  });
};

export const useRevokeIdentity = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { id: string; reason: string }>({
    mutationFn: (a) => api.post(`/integration/identities/${a.id}/revoke`, { body: { reason: a.reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration', 'identities'] }),
  });
};

/** Field ownership (21): register > field, owner this system | ERP | shared; enforced in the record editor, ingest and the outbound build. */
export interface OwnershipRow { register_key: string; field: string; owner: 'this_system' | 'erp' | 'shared'; warn_on_edit: boolean }

export const useOwnership = (register?: string) =>
  useQuery({ queryKey: ['integration', 'ownership', register ?? ''], staleTime: 30_000, queryFn: () => api.get<{ items: OwnershipRow[] }>('/integration/ownership', { query: { register: register || undefined } }) });

export const useSaveOwnership = () => {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { rows: OwnershipRow[]; reason: string }>({
    mutationFn: (a) => api.patch('/integration/ownership', { body: a }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration', 'ownership'] }),
  });
};

/** The full per-link policy block (the Link editor): every per-link setting of the Settings matrix, fetched and saved as one document with If-Match. */
export type LinkPolicies = Record<string, unknown> & { id: string; version: number };

export const useLinkPolicies = (id: string | null) =>
  useQuery({ queryKey: ['integration', 'link-policies', id], enabled: !!id, queryFn: () => api.get<LinkPolicies>(`/integration/links/${id}/policies`) });

export const useSaveLinkPolicies = () => {
  const qc = useQueryClient();
  return useMutation<LinkPolicies, ApiError, { id: string; value: LinkPolicies; reason: string }>({
    mutationFn: ({ id, value, reason }) => api.patch<LinkPolicies>(`/integration/links/${id}/policies`, { body: { ...value, reason }, version: value.version }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['integration', 'link-policies'] }); void qc.invalidateQueries({ queryKey: ['integration', 'links'] }); },
  });
};

export const useCreateLink = () => {
  const qc = useQueryClient();
  return useMutation<{ id: string }, ApiError, { code: string; label: string; channel: LinkChannel; template?: string; reason: string }>({
    mutationFn: (a) => api.post<{ id: string }>('/integration/links', { body: a }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['integration', 'links'] }),
  });
};
