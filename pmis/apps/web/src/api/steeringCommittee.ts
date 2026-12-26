import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';

/** Steering committee (item 11, migration 12340): one unified screen payload. */
interface SteeringMember {
  user_id: string; display_name: string; role: string; status: string;
  term_start: string; term_end: string | null; expired: boolean;
  alternate_user_id: string | null; delegate_user_id: string | null;
  delegate_from: string | null; delegate_to: string | null; coi_declared_at: string | null;
}
interface SteeringCommitteeRow {
  id: string; code: string; name_en: string; name_ar: string | null;
  scope_kind: string; project_code: string | null; party_key: string | null;
  project_id?: string | null; parent_committee_id?: string | null; portfolio_id?: string | null;
  enabled: boolean; members: SteeringMember[]; settings: Record<string, unknown>;
}
interface SteeringEvidence {
  id: string; kind: string; ref: string; version_label: string;
  sha256: string; title: string; status: string;
}
interface SteeringVote {
  seat_user_id: string; voter_id: string; via: string; choice: string;
  coi_declared: boolean; note: string;
}
interface SteeringAction {
  id: string; kind: string; title: string; owner_id: string; due_at: string;
  status: string; escalation_level: number; evidence_note: string | null;
  evidence_required?: boolean; delivery_status?: string; effect_kind?: string | null;
  effect_key?: string | null; pmis_task_id?: string | null;
  closed_by: string | null; closed_at: string | null;
}
interface SteeringEffect {
  id: string; decision_id: string; action_id: string | null; effect_kind: string;
  effect_key: string; status: string; attempts: number; last_error: string | null;
  next_retry_at: string | null; escalated_at: string | null; result: Record<string, unknown>;
}
interface SteeringNotice {
  event_kind: string; user_id: string; role_key: string | null; channel: string;
  status: string; link: string | null; created_at: string;
}
interface SteeringDecision {
  id: string; outcome: string; binding: boolean; returned_to_id: string | null; rationale: string; evidence_pack_sha256: string;
  decision_sha256: string; signed_by: string | null; signed_at: string | null;
  minutes_sha256: string | null; minutes_signed_by: string | null;
  minutes_signed_at: string | null; status: string; created_at: string;
  effect_status?: string; ack_deadline?: string | null; signature_label?: string;
  pack_still_valid: boolean; actions: SteeringAction[];
}
interface SteeringConnectBridge {
  vote_without_meeting: boolean; meeting_required: boolean;
  minutes_is_evidence_only: boolean; alert_payload: string;
  meeting: {
    link_id: string; meeting_id: string; round: number; link_status: string;
    pack_sha256_at_link: string; pack_still_current: boolean;
    title: string; starts_at: string; ends_at: string; provider: string;
    location: string | null; status: string; join_url: string | null;
    participants: number; minutes_sha256: string | null;
    minutes_captured_at: string | null; link: string;
  } | null;
  decision_alerts: Array<{
    decision_id: string; event_kind: string; dedupe_key: string; outcome: string; status: string;
    attempts: number; last_error: string | null; link: string;
    emitted_at: string | null; deliveries: number;
  }>;
}
export interface SteeringSubmission {
  id: string; committee_id: string; project_code: string | null; party_key: string | null;
  kind: string; title: string; summary: string; presenter_id: string;
  sponsor_id: string | null; stage: string; due_at: string | null; version: number;
  raised_by_level: string; deviation_summary: string; risks_summary: string;
  options_summary: string; recommendation: string; exceeds_pmo_delegation: boolean;
  delegation_basis: string; amount: number | null; currency: string | null;
  quorum_policy_id: string | null; deficiencies: string[];
  baseline_ref: string | null; previous_baseline_ref: string | null;
  change_request_ref: string | null; parent_submission_id: string | null;
  gate_ref: string | null; voting_deadline: string | null; voting_round: number;
  portfolio_id?: string | null; project_id?: string | null; site_id?: string | null;
  schedule_delta_days?: number | null; delegation_calc?: Record<string, unknown>;
  effect_status?: string; meeting_id?: string | null; meeting_mode?: string;
  ack_deadline?: string | null; escalated_level?: number;
  settings_snapshot?: Record<string, unknown>; settings_sources?: Record<string, { layer: string }>;
  connect_bridge?: SteeringConnectBridge;
  tally?: { represented: number; needed: number; seats_total: number; quorum_met: boolean; no_response: number;
    veto?: number; veto_active?: boolean; veto_overridden?: boolean };
  effects?: SteeringEffect[]; notifications?: SteeringNotice[];
  responses: Array<{ actor_id: string; kind: string; note: string; gate_ref: string | null; created_at: string }>;
  acknowledgements: Array<{ user_id: string; level: string; decision_id: string | null; created_at: string }>;
  levels: Array<{ level: string; actor_id?: string; state: string }>;
  approval_stamp: { approved_by: string; outcome: string; binding: boolean;
    decision_sha256: string; evidence_pack_sha256: string; signed_by: string | null;
    signed_at: string | null; status: string; pack_still_valid: boolean } | null;
  created_at: string; evidence_pack_sha256: string;
  evidence: SteeringEvidence[];
  reviews: Array<{ level: string; reviewer_id: string; outcome: string; note: string; created_at: string }>;
  votes: SteeringVote[]; decisions: SteeringDecision[];
  events: Array<{ event: string; actor_id: string | null; detail: Record<string, unknown>; created_at: string }>;
}
interface SteeringReport {
  submissions_total: number; by_stage: Record<string, number>;
  by_kind: Record<string, number>; decisions_total: number;
  by_outcome: Record<string, number>; actions_open: number;
  actions_overdue: number; actions_escalated: number; actions_closed: number;
  ack_overdue: number;
  risk_escalations: Array<{ submission_id: string; title: string; kind: string;
    project_code: string | null; stage: string; escalated_level: number;
    risks_summary: string; due_at: string | null; link: string }>;
  decision_follow_up: Array<{ action_id: string; kind: string; title: string;
    owner_id: string; due_at: string; status: string; overdue: boolean;
    escalation_level: number; decision_id: string; outcome: string;
    submission_id: string; submission_title: string;
    project_code: string | null; link: string }>;
}
interface ProjectBoardSection {
  enabled: boolean; default_escalation_policy: string; required_for_high_value: boolean;
  authority_matrix_enabled: boolean; command_center_badge: number;
  standard_seats: string[]; optional_seats: string[]; escalation_rules: string[]; events: string[];
  boards: Array<{ id: string; code: string; name_en: string; name_ar: string | null;
    project_id: string | null; project_code: string | null; parent_committee_id: string | null;
    enabled: boolean; pending_submissions: number;
    seats: Array<{ user_id: string; role: string; status: string }> }>;
  zero_code_template: { id: string; optional: boolean; name_en: string; name_ar: string; seats: string[] };
  copilot_template: { key: string; mode: string; proposal_only: boolean; prompt_en: string; prompt_ar: string };
}
interface SteeringScreen {
  project_board?: ProjectBoardSection;
  generated_at: string; settings: Record<string, unknown>;
  report?: SteeringReport;
  settings_sources?: Record<string, { layer: string }>;
  selected_submission_id?: string | null;
  committees: SteeringCommitteeRow[]; submissions: SteeringSubmission[];
}
/** Real activation-test result, shown as-is including ok=false + reasons. */
export interface SteeringActivationTest {
  ok: boolean; reasons?: string[]; committees: number; enabled_committees: number;
  active_chairs: number; pending_at_committee: number; report_ready?: boolean;
  open_follow_up_actions?: number; risk_escalations?: number;
  settings?: Record<string, unknown>; tested_at?: string;
}
export interface SteeringCommitteeClear {
  wiped: boolean; committee_deleted: boolean; committee_disabled: boolean;
  settings_rows: number; submissions_kept: number; decisions_kept: number;
  evidence_kept: number; note?: string;
}
interface SteeringUnification {
  settings: {
    enabled: boolean; mirror_legacy_to_steering: boolean; mirror_steering_to_legacy: boolean;
    default_committee_code: string; default_committee_name_en: string;
    default_committee_name_ar: string; route_proposals_to_plc_decisions: boolean;
    route_decisions_to_pmo_register: boolean; route_decisions_to_initiation: boolean;
    route_votes_to_plc22: boolean; route_votes_to_plc_decisions: boolean; version: number;
  };
  links: number;
  sources: Record<string, { total: number; linked: number }>;
}
interface SteeringRoutedProposal {
  submission_id: string; committee_id: string; plc_decision_id: string | null;
  stage: string; next_level: string; exceeds_pmo_delegation: boolean;
  delegation_calc: Record<string, unknown>; idempotent_replay?: boolean;
}
interface SteeringRoutedDecision {
  decision_id: string; decision_ref: string; submission_id: string; stage: string;
  returned_to_id: string; ack_deadline: string | null;
  pmo_register_id: string | null; plc_decision_id: string | null;
  initiation_decision_id: string | null; idempotent_replay?: boolean;
}
const KEY = ['steering-committee'] as const;
export const useSteeringUnification = () => useQuery({
  queryKey: [...KEY, 'unification'] as const, retry: false,
  queryFn: () => api.get<SteeringUnification>('/steering-committee/unification'),
});
export const useSteeringCommittee = (submissionId?: string | null) => useQuery({
  queryKey: [...KEY, submissionId ?? 'all'] as const, retry: false,
  queryFn: () => api.get<SteeringScreen>(
    submissionId ? `/steering-committee?submission=${encodeURIComponent(submissionId)}` : '/steering-committee'),
});
export function useSteeringOps() {
  const qc = useQueryClient();
  const opts = { onSettled: () => void qc.invalidateQueries({ queryKey: KEY }) };
  return {
    saveCommittee: useMutation<SteeringScreen, ApiError, Record<string, unknown>>({
      mutationFn: (body) => api.put('/steering-committee', { body }), ...opts }),
    saveSettings: useMutation<SteeringScreen, ApiError, Record<string, unknown>>({
      mutationFn: (body) => api.put('/steering-committee/settings', { body }), ...opts }),
    submit: useMutation<SteeringScreen, ApiError, Record<string, unknown>>({
      mutationFn: (body) => api.post('/steering-committee/submissions', { body }), ...opts }),
    review: useMutation<SteeringScreen, ApiError, { id: string; body: Record<string, unknown> }>({
      mutationFn: ({ id, body }) => api.post(`/steering-committee/submissions/${id}/review`, { body }), ...opts }),
    vote: useMutation<SteeringScreen, ApiError, { id: string; body: Record<string, unknown> }>({
      mutationFn: ({ id, body }) => api.post(`/steering-committee/submissions/${id}/vote`, { body }), ...opts }),
    decide: useMutation<SteeringScreen, ApiError, { id: string; body: Record<string, unknown> }>({
      mutationFn: ({ id, body }) => api.post(`/steering-committee/submissions/${id}/decide`, { body }), ...opts }),
    evidence: useMutation<SteeringScreen, ApiError, { id: string; body: Record<string, unknown> }>({
      mutationFn: ({ id, body }) => api.post(`/steering-committee/submissions/${id}/evidence`, { body }), ...opts }),
    closeAction: useMutation<SteeringScreen, ApiError, { id: string; body: Record<string, unknown> }>({
      mutationFn: ({ id, body }) => api.post(`/steering-committee/actions/${id}/close`, { body }), ...opts }),
    acknowledge: useMutation<SteeringScreen, ApiError, { id: string; body: Record<string, unknown> }>({
      mutationFn: ({ id, body }) => api.post(`/steering-committee/submissions/${id}/acknowledge`, { body }), ...opts }),
    escalate: useMutation<SteeringScreen, ApiError, { id: string; body: Record<string, unknown> }>({
      mutationFn: ({ id, body }) => api.post(`/steering-committee/submissions/${id}/escalate`, { body }), ...opts }),
    respond: useMutation<SteeringScreen, ApiError, { id: string; body: Record<string, unknown> }>({
      mutationFn: ({ id, body }) => api.post(`/steering-committee/submissions/${id}/respond`, { body }), ...opts }),
    meeting: useMutation<SteeringScreen, ApiError, { id: string; body: Record<string, unknown> }>({
      mutationFn: ({ id, body }) => api.post(`/steering-committee/submissions/${id}/meeting`, { body }), ...opts }),
    scheduleMeeting: useMutation<SteeringScreen, ApiError, { id: string; body: Record<string, unknown> }>({
      mutationFn: ({ id, body }) => api.post(`/steering-committee/submissions/${id}/connect-meeting`, { body }), ...opts }),
    captureMinutes: useMutation<SteeringScreen, ApiError, { id: string; body: Record<string, unknown> }>({
      mutationFn: ({ id, body }) => api.post(`/steering-committee/submissions/${id}/connect-meeting/minutes-capture`, { body }), ...opts }),
    retryEffects: useMutation<SteeringScreen, ApiError, { id: string; body: Record<string, unknown> }>({
      mutationFn: ({ id, body }) => api.post(`/steering-committee/submissions/${id}/effects/retry`, { body }), ...opts }),
    tick: useMutation<Record<string, number>, ApiError, void>({
      mutationFn: () => api.post('/steering-committee/tick', { body: {} }), ...opts }),
    activationTest: useMutation<SteeringActivationTest, ApiError, void>({
      mutationFn: () => api.post('/steering-committee/activation-test', { body: {} }), ...opts }),
    activationWipe: useMutation({ mutationFn: (body: { reason: string }) => api.post('/steering-committee/activation-wipe', { body }), ...opts }),
    committeeClear: useMutation<SteeringCommitteeClear, ApiError, { reason: string; committee_id: string }>({
      mutationFn: (body) => api.post('/steering-committee/committee-clear', { body }), ...opts }),
    unificationSettings: useMutation<SteeringUnification, ApiError, Record<string, unknown>>({
      mutationFn: (body) => api.put('/steering-committee/unification/settings', { body }), ...opts }),
    unificationBackfill: useMutation<SteeringUnification, ApiError, { reason: string }>({
      mutationFn: (body) => api.post('/steering-committee/unification/backfill', { body }), ...opts }),
    routeProposal: useMutation<SteeringRoutedProposal, ApiError, Record<string, unknown>>({
      mutationFn: (body) => api.post('/steering-committee/unification/proposals', { body }), ...opts }),
    routeDecision: useMutation<SteeringRoutedDecision, ApiError, Record<string, unknown>>({
      mutationFn: (body) => api.post('/steering-committee/unification/decisions', { body }), ...opts }),
    omProposal: useMutation<SteeringRoutedProposal, ApiError, Record<string, unknown>>({
      mutationFn: (body) => api.post('/steering-committee/om-proposals', { body }), ...opts }),
  };
}
