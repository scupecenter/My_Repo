import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";

/** O&M operations (999724, carrier 5/8) over corrective_work_orders. AI can_execute stays false. */
export interface OmTicket {
  id: string; source_ref: string; region_id: number; priority: "P1" | "P2" | "P3" | "P4";
  work_type: "fault" | "PM" | "CM" | "EM"; status: string; opened_at: string;
  assignee_user_id: string | null; work_order_record_id: string | null;
  sla: { response_due_at: string; resolution_due_at: string; paused_seconds: number;
         response_state: string; resolution_state: string; breached: boolean };
}
export interface OmPmPlan {
  id: string; code: string; name_en: string; job_title: string; interval_days: number;
  first_due_at: string; next_due_at: string; active: boolean;
}
export interface OmBoard {
  enabled: boolean; can_execute: false;
  tickets: OmTicket[]; pm_plans: OmPmPlan[];
  noc_events: { id: string; source_ref: string; severity: string; alarm_code: string | null; started_at: string; restored_at: string | null }[];
  oncall_shifts: { id: string; user_id: string | null; role: string; starts_at: string; ends_at: string; acknowledged_at: string | null }[];
  runbooks: { id: string; code: string; version: number; title_en: string }[];
}

export const useOmBoard = () =>
  useQuery({ queryKey: ["om-operations-board"], queryFn: () => api.get<OmBoard>("/om/operations/board") });

function useOmMutation<TBody>(fn: (body: TBody) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, TBody>({
    mutationFn: fn,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["om-operations-board"] }); },
  });
}

export const useOmFault = () => useOmMutation<Record<string, unknown>>(
  (body) => api.post("/om/operations/faults", { body }));
export const useOmTransition = () => useOmMutation<{ id: string; body: Record<string, unknown> }>(
  ({ id, body }) => api.post(`/om/operations/tickets/${id}/transition`, { body }));
export const useOmSlaSweep = () => useOmMutation<void>(
  () => api.post("/om/operations/sla/sweep", { body: {} }));
export const useOmPmPlan = () => useOmMutation<Record<string, unknown>>(
  (body) => api.post("/om/operations/pm-plans", { body }));
export const useOmPmGenerate = () => useOmMutation<string>(
  (id) => api.post(`/om/operations/pm-plans/${id}/generate`, { body: {} }));
export const useOmOncallAck = () => useOmMutation<string>(
  (id) => api.post(`/om/operations/oncall-shifts/${id}/ack`, { body: {} }));
