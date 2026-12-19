import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { RegisterRecord } from './types';

/** Contract 0.15.0: fleet availability, assignment readiness, booking extension and advance top-up. */
export type FleetVehicle = { vehicle_id: string; plate_no: string; vehicle_type?: string | null; model?: string | null; home_region?: string | null; driver_name?: string | null };
export type Readiness = { readiness: 'awaiting_vehicle' | 'awaiting_advance' | 'awaiting_both' | 'ready_to_mobilize' | null; ready_date?: string | null; approved: boolean };
export type FleetQuery = { from?: string; to?: string; home_region?: string; vehicle_type?: string; exclude_booking_id?: string };

export const useFleetAvailability = (q: FleetQuery) =>
  useQuery({
    queryKey: ['fleet-availability', q], enabled: !!q.from && !!q.to && q.from <= q.to,
    queryFn: () => api.get<{ items: FleetVehicle[] }>('/fleet/availability', { query: { ...q } }).then((r) => r.items),
  });

export const useReadiness = (id: string | null) =>
  useQuery({ queryKey: ['readiness', id], enabled: !!id, queryFn: () => api.get<Readiness>(`/registers/procurement/records/${id}/readiness`) });

export const useExtendBooking = (id: string) => {
  const qc = useQueryClient();
  return useMutation<RegisterRecord, ApiError, { to_date: string; version: number }>({
    mutationFn: ({ version, ...body }) => api.post(`/registers/car_dispatcher/records/${id}/extend`, { body, version }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['register-records', 'car_dispatcher'] }),
  });
};

export const useTopUp = (id: string) => {
  const qc = useQueryClient();
  return useMutation<RegisterRecord, ApiError, { requested_amount?: number; period_to?: string; version: number }>({
    mutationFn: ({ version, ...body }) => api.post(`/registers/financial_advances/records/${id}/top-up`, { body, version }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['register-records', 'financial_advances'] }),
  });
};

/** 0.15.803 (migration 0824): the field trip request - a vehicle and/or an advance from any plan step or visit. */
export type TripRequest = {
  site_id: string;
  task_id?: string | null;
  engineer_user_ids: string[];
  from_date: string;
  to_date: string;
  vehicle: boolean;
  advance: boolean;
  letter?: boolean;
  reason: TripReason;
  note?: string | null;
};
export type TripReason = 'installation' | 'handover' | 'inspection' | 'warranty' | 'surprise' | 'theft' | 'other';
export type TripResult = { field_trip_ref: string; bookings: { record_id: string; engineer: string }[]; advances: { record_id: string; engineer: string }[]; site_requests?: { record_id: string; engineer: string; request_kind: string }[]; existing: { kind: string; engineer: string }[] };
export type TripOpenItem = { kind: 'advance' | 'booking'; entity_id: string; label: string; state: string; amount: number | null };

export const useRequestTrip = () => {
  const qc = useQueryClient();
  return useMutation<TripResult, ApiError, TripRequest>({
    mutationFn: (body) => api.post('/field-trips', { body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['register-records', 'car_dispatcher'] });
      void qc.invalidateQueries({ queryKey: ['register-records', 'financial_advances'] });
      void qc.invalidateQueries({ queryKey: ['field-trip-open'] });
    },
  });
};

/** What is already open for one engineer at one site (the extend-instead prompt). */
export const useTripOpen = (siteId: string | null, engineerId: string | null) =>
  useQuery({
    queryKey: ['field-trip-open', siteId, engineerId], enabled: !!siteId && !!engineerId,
    queryFn: () => api.get<{ items: TripOpenItem[] }>('/field-trips/open', { query: { site_id: siteId, engineer_user_id: engineerId } }).then((r) => r.items),
  });

/** The plan-row request dots one status per request kind of a site - green done, yellow waiting, red late or rejected. */
type TripDotState = 'green' | 'yellow' | 'red';
export type TripKindStatus = { record_id: string; state: TripDotState; holder: string | null; engineer: string | null };
type TripBlockers = { procurement: boolean; access: boolean };
export type TripStatus = { blockers?: TripBlockers; vehicle: TripKindStatus | null; advance: TripKindStatus | null; letter: TripKindStatus | null };

export const useTripStatus = (siteId: string | null) =>
  useQuery({
    queryKey: ['field-trip-status', siteId], enabled: !!siteId,
    queryFn: () => api.get<TripStatus>('/field-trips/status', { query: { site_id: siteId } }),
  });

/** The assigned engineer or the requester escalates a waiting request to the register's entry holders. */
export const useEscalateTrip = () => {
  const qc = useQueryClient();
  return useMutation<{ notified: number; message: string }, ApiError, { record_id: string; note?: string; recipient_user_id?: string }>({
    mutationFn: (body) => api.post('/field-trips/escalate', { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['field-trip-status'] }),
  });
};

/** PMO-central fleet report (12429): allocation by project, utilisation, overdue returns. */
type FleetPmoProject = {
  project_id?: string | null; project_code?: string | null; bookings: number; vehicle_days: number;
  waiting_vehicle: number; on_trip: number; returned: number; overdue: number;
};
type FleetPmoReport = {
  owner: 'PMO'; dispatcher_role: string; from: string; to: string; vehicles: number;
  booked_vehicle_days: number; utilisation_percent: number;
  by_project: FleetPmoProject[];
  overdue_returns: { booking_id: string; vehicle_id?: string | null; project_id?: string | null; project_code?: string | null; site_id?: string | null; engineer_user_id?: string | null; to_date: string; booking_state: string }[];
};
export const useFleetPmoReport = (q: { from?: string; to?: string } = {}) =>
  useQuery({
    queryKey: ['fleet-pmo-report', q],
    queryFn: () => api.get<FleetPmoReport>('/fleet/pmo-report', { query: { ...q } }),
  });

/** PMO assignment in the system (12431): PMO chooses the executor from its agreed positions,
 * the chosen executor drafts here, PMO issues/uploads in the system and closes the request.
 * The printed letter is a copy of the issued system record only. */
export type PmoAssignmentState = 'requested' | 'drafting' | 'ready' | 'issued' | 'uploaded' | 'closed';
type PmoAssignment = {
  record_id: string; entity_id: string; state: PmoAssignmentState;
  executor_user_id: string | null; executor_position: string | null; draft_text: string | null;
  issued_by_user_id: string | null; issued_at: string | null; uploaded_at: string | null;
  closed_by_user_id: string | null; closed_at: string | null;
  stamp: { text_en: string; text_ar: string; issuer_user_id: string; issuer_position: string;
    issued_at: string; fingerprint: string } | null;
  returned_to_plan_at: string | null;
  pmo_request_id: string | null; project_id: string | null;
  unified_request: { id: string; state: string; project_id: string | null;
    register_record_id: string | null; locked: boolean } | null;
  work_type: { en: string; ar: string } | null; reason: string | null;
  origin_task_code: string | null; draft_template: string;
  plan: { field_trip_ref: string | null; site_id: string | null;
    vehicle: { exists: boolean; complete: boolean };
    advance: { exists: boolean; complete: boolean };
    assignment: { exists: boolean; state: PmoAssignmentState; complete: boolean; returned_to_plan: boolean };
    all_complete: boolean };
  settings: { enabled: boolean; executor_position_codes: string[]; issuer_position_codes: string[];
    require_uploaded_copy: boolean; print_only_letter: boolean; link_unified_request?: boolean };
  eligible_executors: { user_id: string; display_name: string; position_code: string }[];
};
type PmoAssignmentHubItem = {
  record_id: string; entity_id: string; state: PmoAssignmentState;
  work_type: { en: string; ar: string } | null; reason: string | null;
  origin_task_code: string | null; field_trip_ref: string | null;
  site_id: string | null; site_code: string | null;
  project_id: string | null; project_code: string | null;
  engineer_user_id: string | null; engineer_name: string | null;
  executor_user_id: string | null; executor_position: string | null;
  from_date: string | null; to_date: string | null; created_at: string;
  age_hours: number; overdue: boolean; escalated: boolean; sla_breached: boolean;
  next_owner: { kind: string; action: string; positions?: string[]; user_id?: string | null; position?: string | null };
  plan: PmoAssignment['plan'];
  links: { hub: string; dashboard: string; car_hub: string; financial_hub: string; site: string | null };
};
type PmoAssignmentHub = {
  hub: string; owner: string; screen: string; dashboard_display_only: boolean;
  counters: Record<'requested' | 'drafting' | 'ready' | 'issued' | 'uploaded' | 'closed' | 'open' | 'overdue' | 'escalated' | 'closed_today', number>;
  items: PmoAssignmentHubItem[];
  relations: {
    car_hub: { screen: string; available_vehicles: number; reserved_vehicles: number; vehicles: number; utilisation_percent: number };
    financial_hub: { screen: string; expenses: { count: number; total: number } };
    dashboard: { screen: string; display_only: boolean; cards_open_hub: string };
    reports: { fleet_pmo_report: string };
  };
};
export const usePmoAssignmentHub = (state?: PmoAssignmentState) =>
  useQuery({
    queryKey: ['pmo-assignment-hub', state ?? 'all'],
    queryFn: () => api.get<PmoAssignmentHub>(`/field-trips/assignment-hub${state ? `?state=${state}` : ''}`),
  });
export const usePmoAssignment = (recordId: string | null) =>
  useQuery({
    queryKey: ['pmo-assignment', recordId], enabled: !!recordId,
    queryFn: () => api.get<PmoAssignment>(`/field-trips/assignment/${recordId}`),
  });
const usePmoAssignmentAction = <B,>(recordId: string, action: string) => {
  const qc = useQueryClient();
  return useMutation<PmoAssignment, ApiError, B>({
    mutationFn: (body) => api.post(`/field-trips/assignment/${recordId}/${action}`, { body: body ?? {} }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ['pmo-assignment', recordId] });
      void qc.invalidateQueries({ queryKey: ['pmo-assignment-hub'] });
    },
  });
};
export const usePmoAssignmentChoose = (recordId: string) =>
  usePmoAssignmentAction<{ executor_user_id: string; position_code: string }>(recordId, 'choose-executor');
export const usePmoAssignmentDraft = (recordId: string) =>
  usePmoAssignmentAction<{ draft_text: string }>(recordId, 'draft');
export const usePmoAssignmentIssue = (recordId: string) =>
  usePmoAssignmentAction<undefined>(recordId, 'issue');
export const usePmoAssignmentClose = (recordId: string) =>
  usePmoAssignmentAction<undefined>(recordId, 'close');
/** Link/repair the unified assignment request to this one hub record (12528, idempotent). */
export const usePmoAssignmentLink = () => {
  const qc = useQueryClient();
  return useMutation<{ linked: boolean; created?: boolean; record_id?: string }, ApiError, string>({
    mutationFn: (requestId) => api.post(`/field-trips/assignment/link/${requestId}`, { body: {} }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['pmo-assignment-hub'] }); },
  });
};
