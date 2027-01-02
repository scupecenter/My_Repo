import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/**
 * Governed AI actions (Ahmed's AI-actions decision): the model only proposes a
 * closed, typed action; a person approves, edits or rejects it on the unified
 * Action Proposal Card, and only then does the existing service run it as that
 * person. Auto-execution is possible only for a capability an admin put on the
 * auto-allowlist, and only while that capability is low risk and reversible.
 * Nothing here can change permissions, roles, settings, security or locks, and
 * the whole surface is off by default (`ai.actions.enabled` = false).
 *
 * Backend contract (REST under /ai/actions, migration 999992, adapted to this app's api
 * client: JSON bodies, Problem errors, If-Match version on the settings save,
 * Idempotency-Key header + `idempotency_key` body field on confirm/undo):
 *   GET  /ai/actions/proposals                 -> { items, enabled?, can_view_log? } | Proposal[]
 *   POST /ai/actions/proposals/:id/confirm     { idempotency_key } -> Proposal (executed)
 *   POST /ai/actions/proposals/:id/edit        { changes } | { after } -> Proposal (still proposed)
 *   POST /ai/actions/proposals/:id/reject      { reason? } -> Proposal (rejected)
 *   POST /ai/actions/proposals/:id/undo        { idempotency_key } -> Proposal (undone)
 *   GET  /ai/actions/log                       -> { items } | LogRow[]   (admin/reviewer only; 403 otherwise)
 *   GET  /ai/actions/settings                  -> { settings, version?, can_edit? } | Settings
 *   PUT  /ai/actions/settings                  { ...settings, reason } (+ If-Match when version is known)
 * The normalisers below accept both the wrapped and the bare shape and
 * translate the stored names to the card's: execution_mode
 * suggest_only|confirm_to_run|auto_low_risk -> mode propose|confirm|auto,
 * status confirmed|auto_approved|running|undoing -> executing (applied,
 * proposed, rejected, expired, failed, undone pass through), risk_level ->
 * risk, action_key -> capability, undo_expires_at -> undo_deadline,
 * decided_by -> approved_by, error_code -> error. The backend row already
 * carries title/changes/citations/source_record; the normaliser only fills
 * gaps so either side can evolve without breaking the card.
 */

type AiActionRisk = 'low' | 'medium';
/** off: capability disabled. propose: card only, never auto. confirm: card + Approve & Execute. auto: allowlisted low+reversible only. */
export type AiActionMode = 'off' | 'propose' | 'confirm' | 'auto';
export const AI_ACTION_MODES = ['off', 'propose', 'confirm', 'auto'] as const;

/** Hard proposal-only capabilities (items 170-172 + BUILD-B3 media export
 * proposal): Impact Evaluation, Risk Review and Governance Memo on change_control. can_execute=false; the mode
 * ceiling is propose, confirm/auto are refused by the server and never
 * offered here, and the card carries no Approve & Execute. */
const AI_ACTION_PROPOSAL_ONLY = [
  'change_control.impact_evaluation',
  'change_control.risk_review',
  'change_control.governance_memo',
  'media.export_proposal',
] as const;
const isAiActionProposalOnly = (capability: string): boolean =>
  (AI_ACTION_PROPOSAL_ONLY as readonly string[]).includes(capability);

type AiActionStatus =
  | 'proposed' | 'executing' | 'executed' | 'applied' | 'failed'
  | 'rejected' | 'expired' | 'undone' | 'undo_failed';

interface AiActionSource {
  entity: string;
  id: string;
  display: string;
  href?: string;
  excerpt?: string;
}

export interface AiActionChange {
  field: string;
  label?: string;
  before: unknown;
  after: unknown;
}

export interface AiActionProposal {
  id: string;
  title: string;
  capability: string;
  risk: AiActionRisk;
  status: AiActionStatus;
  mode?: AiActionMode;
  project_id?: string | null;
  /** The one record the action would change. */
  source_record?: AiActionSource | null;
  /** Records the model read to propose this; shown as citations on the card. */
  citations?: AiActionSource[];
  /** Field-level Before -> After preview; preferred over before/after objects. */
  changes?: AiActionChange[];
  before?: unknown;
  after?: unknown;
  created_at?: string;
  expires_at?: string | null;
  reversible?: boolean;
  executed_at?: string | null;
  /** Absolute undo deadline; or undo_window_minutes counted from executed_at. */
  undo_deadline?: string | null;
  undo_window_minutes?: number | null;
  undo_status?: string | null;
  acting_user_id?: string | null;
  approved_by?: string | null;
  error?: string | null;
  /** Optimistic-concurrency version (ETag) of the proposal row. */
  version?: number;
  can_execute?: boolean;
  /** Hard proposal-only (170-172): never confirmable into execution. */
  proposal_only?: boolean;
}

export interface AiActionLogRow {
  id: string;
  proposal_id?: string;
  created_at?: string;
  executed_at?: string | null;
  acting_user_id?: string | null;
  approved_by?: string | null;
  mode?: AiActionMode | string | null;
  capability: string;
  project_id?: string | null;
  title?: string;
  before?: unknown;
  after?: unknown;
  changes?: AiActionChange[];
  status: string;
  undo_status?: string | null;
  error?: string | null;
}

export interface AiActionCapability {
  key: string;
  label?: string;
  risk: AiActionRisk;
  reversible: boolean;
  can_execute?: boolean;
  /** Hard proposal-only (170-172): mode ceiling is propose. */
  proposal_only?: boolean;
}

export interface AiActionsSettings {
  /** `ai.actions.enabled`; false by default, the master switch. */
  enabled: boolean;
  modes: Record<string, AiActionMode>;
  /** Capability keys allowed to auto-execute; only low-risk reversible ones may sit here. */
  auto_allowlist: string[];
  caps: {
    per_user_daily: number;
    global_daily: number;
    per_project_daily: number;
  };
  proposal_ttl_hours: number;
  undo_window_minutes: number;
  /** Server catalogue driving the schema-driven governance form. */
  capabilities?: AiActionCapability[];
}

const AI_ACTIONS_DEFAULTS: AiActionsSettings = {
  enabled: false,
  modes: {},
  auto_allowlist: [],
  caps: { per_user_daily: 20, global_daily: 50, per_project_daily: 100 },
  proposal_ttl_hours: 24,
  undo_window_minutes: 60,
  capabilities: [],
};

interface AiActionsProposalsState {
  items: AiActionProposal[];
  enabled?: boolean;
  can_view_log?: boolean;
}

interface AiActionsSettingsState {
  settings: AiActionsSettings;
  version?: number;
  can_edit?: boolean;
}

const UI_MODE: Record<string, AiActionMode> = {
  off: 'off', propose: 'propose', confirm: 'confirm', auto: 'auto',
  suggest_only: 'propose', confirm_to_run: 'confirm', auto_low_risk: 'auto',
};
const uiMode = (m: unknown): AiActionMode | undefined =>
  (typeof m === 'string' ? UI_MODE[m] : undefined);

const UI_STATUS: Record<string, AiActionStatus> = {
  proposed: 'proposed', confirmed: 'executing', auto_approved: 'executing',
  running: 'executing', undoing: 'executing', executing: 'executing',
  applied: 'applied', executed: 'executed', failed: 'failed',
  rejected: 'rejected', expired: 'expired', undone: 'undone',
  undo_failed: 'undo_failed',
};

type RawRow = Record<string, unknown>;
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** Stored proposal row -> card proposal (see the contract note above). */
function normalizeAiActionProposal(raw: unknown): AiActionProposal {
  const r = (raw ?? {}) as RawRow;
  const capability = str(r.capability) ?? str(r.action_key) ?? '';
  const payload = (r.payload && typeof r.payload === 'object' && !Array.isArray(r.payload))
    ? r.payload as RawRow : undefined;
  const original = (r.original_payload && typeof r.original_payload === 'object')
    ? r.original_payload as RawRow : undefined;
  let changes = Array.isArray(r.changes) ? r.changes as AiActionChange[] : undefined;
  if (!changes?.length && payload) {
    const identity = new Set(['record_id', 'register_key', 'meeting_id', 'expected_version', 'site_id']);
    changes = Object.entries(payload)
      .filter(([k]) => !identity.has(k))
      .map(([field, after]) => ({ field, before: original?.[field] ?? null, after }));
  }
  return {
    ...(r as unknown as AiActionProposal),
    id: String(r.id ?? ''),
    title: str(r.title) ?? capability,
    capability,
    proposal_only: r.proposal_only === true || isAiActionProposalOnly(capability),
    risk: (str(r.risk) ?? str(r.risk_level)) === 'low' ? 'low' : 'medium',
    status: UI_STATUS[String(r.status ?? '')] ?? (r.status as AiActionStatus),
    mode: uiMode(r.mode) ?? uiMode(r.execution_mode),
    changes,
    before: r.before ?? original,
    after: r.after ?? payload,
    citations: Array.isArray(r.citations) ? r.citations as AiActionSource[] : [],
    undo_deadline: str(r.undo_deadline) ?? str(r.undo_expires_at) ?? null,
    executed_at: str(r.executed_at)
      ?? (r.status === 'applied' || r.status === 'undone' ? str(r.finished_at) : undefined)
      ?? null,
    approved_by: str(r.approved_by) ?? str(r.decided_by) ?? null,
    error: str(r.error) ?? str(r.error_code) ?? null,
  };
}

function normalizeAiActionLogRow(raw: unknown): AiActionLogRow {
  const r = (raw ?? {}) as RawRow;
  const p = normalizeAiActionProposal(r);
  return {
    ...(r as unknown as AiActionLogRow),
    id: String(r.id ?? ''),
    proposal_id: str(r.proposal_id) ?? p.id,
    capability: p.capability,
    mode: p.mode ?? null,
    title: p.title,
    before: p.before, after: p.after, changes: p.changes,
    status: p.status,
    undo_status: str(r.undo_status) ?? null,
    approved_by: p.approved_by ?? null,
    error: p.error ?? null,
    executed_at: p.executed_at ?? null,
  };
}

function asSettings(raw: Partial<AiActionsSettings> | null | undefined): AiActionsSettings {
  const s = (raw ?? {}) as Partial<AiActionsSettings> & RawRow;
  const modes: Record<string, AiActionMode> = {};
  for (const [cap, mode] of Object.entries(s.modes ?? {})) {
    const m = uiMode(mode);
    if (m) modes[cap] = m;
  }
  return {
    enabled: s.enabled === true,
    modes,
    auto_allowlist: Array.isArray(s.auto_allowlist) ? s.auto_allowlist : [],
    caps: {
      ...AI_ACTIONS_DEFAULTS.caps,
      ...(typeof s.max_auto_per_day === 'number' ? { global_daily: s.max_auto_per_day } : {}),
      ...(s.caps ?? {}),
    },
    proposal_ttl_hours: s.proposal_ttl_hours ?? AI_ACTIONS_DEFAULTS.proposal_ttl_hours,
    undo_window_minutes: s.undo_window_minutes ?? AI_ACTIONS_DEFAULTS.undo_window_minutes,
    capabilities: Array.isArray(s.capabilities) ? s.capabilities : [],
  };
}

export const useAiActionProposals = (enabled = true) => useQuery({
  queryKey: ['ai-actions-proposals'],
  enabled,
  // Confirm/undo queue on the outbox: poll while anything is executing so
  // the applied row (and its Undo button) arrives without a manual reload.
  refetchInterval: (q) => (q.state.data?.items.some((i) => i.status === 'executing') ? 2000 : false),
  queryFn: async (): Promise<AiActionsProposalsState> => {
    const raw = await api.get<AiActionsProposalsState | AiActionProposal[]>('/ai/actions/proposals');
    const items = (Array.isArray(raw) ? raw : raw.items ?? []).map(normalizeAiActionProposal);
    return Array.isArray(raw) ? { items } : { ...raw, items };
  },
});

function useProposalAction<TBody extends { id: string }>(
  action: 'confirm' | 'edit' | 'reject' | 'undo',
  bodyOf: (body: TBody) => Record<string, unknown>,
  idempotencyKeyOf?: (body: TBody) => string | undefined,
) {
  const qc = useQueryClient();
  return useMutation<AiActionProposal, ApiError, TBody>({
    mutationFn: async (body) => normalizeAiActionProposal(
      await api.post<unknown>(`/ai/actions/proposals/${body.id}/${action}`, {
        body: bodyOf(body),
        idempotencyKey: idempotencyKeyOf?.(body),
      })),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['ai-actions-proposals'] });
      void qc.invalidateQueries({ queryKey: ['ai-actions-log'] });
    },
  });
}

/** Approve & Execute. The same idempotency_key is resent on a retry, so a double click or a lost response never executes twice. */
export const useConfirmAiAction = () => useProposalAction<{ id: string; idempotency_key: string }>(
  'confirm',
  ({ idempotency_key }) => ({ idempotency_key }),
  ({ idempotency_key }) => idempotency_key,
);

/** Edit the proposed After values before executing; the proposal stays proposed with the edited preview. */
export const useEditAiAction = () => useProposalAction<{ id: string; changes?: AiActionChange[]; after?: unknown }>(
  'edit',
  ({ changes, after }) => (changes ? { changes } : { after }),
);

export const useRejectAiAction = () => useProposalAction<{ id: string; reason?: string }>(
  'reject',
  ({ reason }) => (reason?.trim() ? { reason: reason.trim() } : {}),
);

/** Undo a reversible execution inside its undo window; idempotent like confirm. */
export const useUndoAiAction = () => useProposalAction<{ id: string; idempotency_key: string }>(
  'undo',
  ({ idempotency_key }) => ({ idempotency_key }),
  ({ idempotency_key }) => idempotency_key,
);

/** The AI Actions Log. Admin/reviewer only: the server answers 403 to everyone else and the tab says so. */
export const useAiActionsLog = (enabled = true) => useQuery({
  queryKey: ['ai-actions-log'],
  enabled,
  retry: false,
  queryFn: async (): Promise<{ items: AiActionLogRow[] }> => {
    const raw = await api.get<{ items: AiActionLogRow[] } | AiActionLogRow[]>('/ai/actions/log');
    const items = (Array.isArray(raw) ? raw : raw.items ?? []).map(normalizeAiActionLogRow);
    return { items };
  },
});

export const useAiActionsSettings = (enabled = true) => useQuery({
  queryKey: ['ai-actions-settings'],
  enabled,
  retry: false,
  queryFn: async (): Promise<AiActionsSettingsState> => {
    const raw = await api.get<AiActionsSettingsState | AiActionsSettings>('/ai/actions/settings');
    if (raw && typeof raw === 'object' && 'settings' in raw) {
      const wrapped = raw as AiActionsSettingsState;
      return { settings: asSettings(wrapped.settings), version: wrapped.version, can_edit: wrapped.can_edit };
    }
    return { settings: asSettings(raw as AiActionsSettings) };
  },
});

/** Saved like every AI Settings block: a mandatory reason (FormDialog) and If-Match on the known version. */
export const useSetAiActionsSettings = () => {
  const qc = useQueryClient();
  return useMutation<AiActionsSettingsState, ApiError, { version?: number; settings: AiActionsSettings; reason: string }>({
    mutationFn: async ({ version, settings, reason }) => {
      const raw = await api.put<AiActionsSettingsState | AiActionsSettings>('/ai/actions/settings', {
        version,
        body: { ...settings, reason },
      });
      if (raw && typeof raw === 'object' && 'settings' in raw) {
        const wrapped = raw as AiActionsSettingsState;
        return { settings: asSettings(wrapped.settings), version: wrapped.version, can_edit: wrapped.can_edit };
      }
      return { settings: asSettings((raw as AiActionsSettings) ?? settings) };
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['ai-actions-settings'] });
      void qc.invalidateQueries({ queryKey: ['ai-actions-proposals'] });
    },
  });
};
