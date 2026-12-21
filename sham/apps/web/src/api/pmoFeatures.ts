import { useQuery } from "@tanstack/react-query";
import { api } from "./client";
import { useKeyedMutation } from "./pmoMutation";
import type { components } from "./schema";

type S = components["schemas"];

/** PMO bundle J-4 (migrations 9690-9699): the missing-features surface (programmes, dependencies, change control, Monte Carlo, optimization, capacity, AI planning, stakeholders, audit packages, roadmap, lessons, benefits rollup, comments, controlled documents, executive portal). */
export type PmoFeaturesSettings = S["PmoFeaturesSettings"];
export type PmoFeaturesSettingsPutInput = S["PmoFeaturesSettingsPutInput"];
export type PmoFeaturesRefs = S["PmoFeaturesRefs"];
export type PmoProgramme = S["PmoProgramme"];
export type PmoProgrammeInput = S["PmoProgrammeInput"];

const KEY = "pmoFeatures";

export const usePmoFeaturesSettings = () =>
  useQuery({ queryKey: [KEY, "settings"], queryFn: () => api.get<PmoFeaturesSettings>("/settings/pmo-features") });

export const usePmoFeaturesRefs = () =>
  useQuery({ queryKey: [KEY, "refs"], queryFn: () => api.get<PmoFeaturesRefs>("/pmo-features/refs") });

export const usePmoProgrammes = () =>
  useQuery({ queryKey: [KEY, "programmes"], queryFn: () => api.get<S["PmoProgrammesList"]>("/pmo-features/programmes") });

function usePmoMutation<T, V>(fn: (v: V) => Promise<T>, keys: string[][] = []) {
  return useKeyedMutation(KEY, fn, keys);
}

export function useSavePmoFeaturesSettings() {
  return usePmoMutation<PmoFeaturesSettings, { version: number; body: PmoFeaturesSettingsPutInput }>(
    ({ version, body }) => api.put("/settings/pmo-features", { version, body }),
    [["settings", "pmo-features"]],
  );
}

export function useCreatePmoProgramme() {
  return usePmoMutation<PmoProgramme, PmoProgrammeInput>((body) => api.post("/pmo-features/programmes", { body }));
}

/** PMO governance settings (9922): delegation limits, tolerances, NPV/IRR appraisal and the red-status narrative. Off by default. */
export interface PmoGovernanceSettings {
  enabled: boolean; currency: string; discount_rate_pct: number; hurdle_rate_pct: number;
  require_red_narrative: boolean; red_narrative_min_chars: number;
  tolerance_defaults: { cost_pct: number; schedule_days: number; scope_pct: number; benefit_pct: number; risk_exposure_pct: number };
  escalation_roles: string[];
}
export interface PmoGovernanceSettingsState { settings: PmoGovernanceSettings; version: number; updated_at: string | null }
export const usePmoGovernanceSettings = () =>
  useQuery({ queryKey: [KEY, "governance-settings"], queryFn: () => api.get<PmoGovernanceSettingsState>("/pmo-features/governance/settings") });
export function useSavePmoGovernanceSettings() {
  return usePmoMutation<PmoGovernanceSettingsState, { settings: PmoGovernanceSettings; reason: string; version?: number }>((body) =>
    api.put("/pmo-features/governance/settings", { body }),
  );
}

/** Initiation stakeholder/configuration/change context (INIT-04 part):
 * compute-only assessment with relations, declared triggers/automation
 * under the stored settings, approval evaluation and a PMO Dashboard
 * payload. AI may draft the proposal for the signed-in user within
 * that user's own permissions; it never approves, releases or sends.
 * Nothing is written or sent by the assessment. */
export interface PmoInitiationContextInput {
  proposed_by_ai?: boolean;
  stakeholders: Array<{
    id: string; project_code: string; phase_code: string; name: string; role: string;
    influence: number; interest: number; owner_id: string;
    channel: "in-app" | "email" | "sms" | "whatsapp"; cadence: string;
    decision_rights: string[];
  }>;
  communications: Array<{
    id: string; project_code: string; stakeholder_ids: string[]; subject: string;
    channel: "in-app" | "email" | "sms" | "whatsapp";
    state: "planned" | "released"; released_by?: string;
    cadence?: "daily" | "weekly" | "monthly" | "on_event";
  }>;
  configuration_items: Array<{
    id: string; project_code: string; name: string; kind: string; version: number;
    state: "draft" | "approved" | "superseded"; owner_id: string;
    baseline_version: number; relations: string[]; approved_by?: string;
  }>;
  change: {
    id: string; project_code: string; title: string; justification: string;
    scope_in: string[]; scope_out: string[];
    impacts: Record<string, string>;
    configuration_item_ids: string[]; notify_stakeholder_ids: string[];
    requested_by: string; current_baseline_version: number;
    decision?: "approved" | "rejected"; decision_reason?: string;
  } | null;
}
export interface PmoInitiationContextResult {
  stakeholders: Array<Record<string, unknown> & { strategy: string }>;
  communicationsPlanned: number;
  configurationItemsChecked: number;
  changeAssessed: boolean;
  relations: {
    stakeholderIds: string[]; configurationItemIds: string[];
    changeConfigurationItemIds: string[]; changeNotifyStakeholderIds: string[];
  };
  automation: {
    triggersDeclared: string[]; triggersFired: string[];
    lockedGuards: { automationNeedsApprovedChange: true; requesterCannotApprove: true };
  };
  decision: {
    decision: "approved" | "rejected"; newBaselineVersion: number | null;
    previousBaselineVersion: number; triggersFired: string[]; decidedBy: string;
  } | null;
  ai: { proposedByAi: boolean; actorUserId: string | null; aiCanApprove: false; aiCanSend: false };
  dashboard: {
    projectCode: string | null; stakeholders: number;
    byStrategy: Record<string, number>;
    communications: { planned: number; released: number };
    configurationItems: Record<string, number>;
    change: {
      assessed: boolean; decision: "approved" | "rejected" | null;
      currentBaselineVersion: number | null; newBaselineVersion: number | null;
      triggersPending: string[]; approvalsNeeded: string[];
    };
  };
  writes: false;
  sends: false;
}
export function useAssessPmoInitiationContext() {
  return usePmoMutation<PmoInitiationContextResult, PmoInitiationContextInput>(
    (body) => api.post("/pmo-features/initiation/context-assess", { body }),
  );
}

/** Live initiation apply/release/undo: writes through the existing
 * stakeholder, communication, change and ai48 doors only. An AI
 * proposal applies as drafts only; release and decision need a real
 * approve grant and the requester never decides. */
interface PmoInitiationApplyInput extends PmoInitiationContextInput {
  portfolio_id: string;
  project_id?: string | null;
  board_id?: string | null;
  programme_id?: string | null;
  baseline_version_id?: string | null;
  change_kind?: "scope" | "schedule" | "cost" | "quality" | "other";
  release_communication_ids?: string[];
  reason: string;
  idempotency_key: string;
}
export interface PmoInitiationApplyResult {
  context_record_id: string;
  version: number;
  replayed: boolean;
  stakeholder_ids: Record<string, string>;
  communication_plan_id: string;
  communication_item_ids: Record<string, string>;
  configuration_record_ids: Record<string, string>;
  superseded_record_ids: string[];
  change_id: string | null;
  released_communication_ids: string[];
  undoable: boolean;
  writes: true;
  sends: boolean;
  assessed: PmoInitiationContextResult;
}
export function useApplyPmoInitiationContext() {
  return usePmoMutation<PmoInitiationApplyResult, PmoInitiationApplyInput>(
    (body) => api.post("/pmo-features/initiation/context-apply", { body }),
  );
}
export function useReleasePmoInitiationCommunication() {
  return usePmoMutation<
    { context_record_id: string; version: number; released_communication_ids: string[]; replayed: boolean },
    { context_record_id: string; communication_id: string; reason: string; idempotency_key: string }
  >((body) => api.post("/pmo-features/initiation/communications/release", { body }));
}
export function useUndoPmoInitiationContext() {
  return usePmoMutation<
    { context_record_id: string; version: number; undone: boolean },
    { id: string; reason: string }
  >(({ id, reason }) => api.post(`/pmo-features/initiation/context/${id}/undo`, { body: { reason } }));
}
