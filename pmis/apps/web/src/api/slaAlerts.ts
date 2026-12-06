import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1560 (migration 1560): the SLA alerts of the interface features, each one off by default (Settings > Notifications > SLA). */
export interface SlaClock { register_key: string; from_field: string; to_field: string; days: number; enabled?: boolean }
export interface UiSlaAlerts {
  start_alert: boolean; start_after_pct: number; to_assignee: boolean; to_leads: boolean;
  missing_attachment: boolean; missing_after_pct: number; warn_before_breach: boolean; warn_at_pct: number; overdue_escalate: boolean; overdue_after_days: number; clocks: SlaClock[];
}

/** The look before anything is saved (the seed of migration 1560). */
export const SLA_ALERTS_SEED: UiSlaAlerts = { start_alert: false, start_after_pct: 50, to_assignee: true, to_leads: true, missing_attachment: false, missing_after_pct: 80, warn_before_breach: false, warn_at_pct: 80, overdue_escalate: false, overdue_after_days: 1, clocks: [] };

/** The setting, complete (the seed fills what the server did not send). */
export function useSlaAlerts(): UiSlaAlerts {
  const d = (useUiFeatures() as unknown as { sla_alerts?: Partial<UiSlaAlerts> }).sla_alerts;
  return { ...SLA_ALERTS_SEED, ...d };
}
