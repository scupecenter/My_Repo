import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, downloadFile } from './client';

/** O&M metrics (999748, PR6): Uptime/MTTR/MTBF/SLA/DLP aging. Off by default. */
interface OmMetricsReport {
  project_id: string;
  period_from: string;
  period_to: string;
  formula_version: number;
  period_hours: number;
  approved_maintenance_hours: number;
  downtime_hours: number;
  uptime_pct: number | null;
  uptime_target_pct: number;
  failures: number;
  mttr_hours: number | null;
  mtbf_hours: number | null;
  restored_total: number;
  restored_on_time: number;
  sla_compliance_pct: number | null;
  sla_response_pct: number | null;
  sla_by_priority: Record<string, {
    response_total: number; response_on_time: number; response_pct: number | null;
    resolution_total: number; resolution_on_time: number; resolution_pct: number | null;
  }>;
  dlp_aging: {
    bucket_0_30: number; bucket_31_60: number; bucket_61_90: number;
    bucket_91_plus: number; open_total: number;
  };
  ai_can_execute: false;
  snapshot_id?: string;
  computed_at?: string;
}

export function useOmMetrics(projectId: string | null, from: string, to: string) {
  return useQuery({
    queryKey: ['om-metrics', projectId, from, to],
    enabled: !!projectId,
    queryFn: () => api.get<OmMetricsReport>('/om/metrics', {
      query: { project_id: projectId ?? '', period_from: from, period_to: to },
    }),
  });
}

export function useOmMetricsSnapshot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { project_id: string; period_from: string; period_to: string }) =>
      api.post<OmMetricsReport>('/om/metrics/snapshots', { body: input }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['om-metrics'] }),
  });
}

/** Items 36/40/46 (999753): actual TCO + telemetry display + audit packs.
 * Audit packs are built from system data only; the create body carries
 * no rows. TCO names its currency, period, components and missing
 * prices/sources; settings OFF by default. */
export interface OmTcoSummary {
  can_execute: false;
  enabled: boolean;
  currency: string;
  period: { from: string; to: string; days: number; months: number;
    default_period_days: number };
  settings: { fuel_price_per_litre: number | null;
    energy_price_per_kwh: number | null; include_lease: boolean;
    include_fuel: boolean; include_energy: boolean };
  sources: { telemetry_readings: boolean; lease_obligations: boolean };
  energy_rows: { site_id: string | null; asset_id: string | null;
    fuel_litres: number | null; energy_kwh: number | null;
    specific_consumption_l_per_kwh: number | null; readings: number;
    fuel_cost: number | null; energy_cost: number | null }[];
  telemetry: { readings: number; mapped: number; unmapped: number;
    mapped_pct: number | null; latest_at: string | null;
    by_metric: { metric_code: string; unit: string; readings: number;
      latest_at: string | null; avg_value: number | null }[];
    by_source: { source_type: string; readings: number }[] };
  lease_rows: { site_id: string | null; project_id: string | null;
    obligations: number; monthly_amount: number | null;
    period_amount: number | null }[];
  lease_monthly_total: number | null;
  lease_period_amount: number | null;
  lease_excluded_currency_count: number;
  lease_currencies: string[];
  components: { lease: number | null; fuel: number | null;
    energy: number | null };
  tco_total: number | null;
  tco_complete: boolean;
  missing: string[];
}
export interface OmAuditPackRow {
  id: string; audience: string; status: string; pack_sha256: string;
  expires_at: string; created_at: string;
  region_id?: number; created_by?: string | null;
  source_sha256?: string | null; signed?: boolean;
}
interface OmAuditPackCreate {
  region_id: number;
  project_id?: string;
  signature?: string;
  signing_key_ref?: string;
  audience: 'internal' | 'customer' | 'regulator';
  period_from?: string;
  period_to?: string;
}
export function useOmTcoSummary(from?: string, to?: string) {
  return useQuery({ queryKey: ['om-tco-summary', from ?? '', to ?? ''],
    queryFn: () => api.get<OmTcoSummary>('/om/tco-summary', {
      query: { ...(from ? { from } : {}), ...(to ? { to } : {}) },
    }) });
}
export function useOmAuditPacks() {
  return useQuery({ queryKey: ['om-audit-packs'],
    queryFn: () => api.get<{ can_execute: false; rows: OmAuditPackRow[] }>('/om/audit-packs') });
}
export function useOmAuditPackCreate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: OmAuditPackCreate) => api.post('/om/audit-packs', { body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['om-audit-packs'] }),
  });
}
export function useOmAuditPackRevoke() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post(`/om/audit-packs/${id}/revoke`, { body: {} }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['om-audit-packs'] }),
  });
}

/** Download the stored audit-pack ZIP (summary.pdf + data.xlsx + data.csv
 * + manifest.json); the API/DB enforce actor, region, expiry and revoke. */
export function downloadOmAuditPack(id: string): Promise<string> {
  return downloadFile(`/om/audit-packs/${id}/download`);
}
