import { useUiFeatures } from './uiFeatures';

/** Contract 0.15.1461 (migration 1461): the SLA alerts of the interface features, each one off by default (Settings > Notifications > SLA). */
export interface UiSlaAlerts { start_alert: boolean; start_after_pct: number; to_assignee: boolean; to_leads: boolean }

/** The look before anything is saved (the seed of migration 1461). */
export const SLA_ALERTS_SEED: UiSlaAlerts = { start_alert: false, start_after_pct: 50, to_assignee: true, to_leads: true };

/** The setting, complete (the seed fills what the server did not send). */
export function useSlaAlerts(): UiSlaAlerts {
  const d = (useUiFeatures() as unknown as { sla_alerts?: Partial<UiSlaAlerts> }).sla_alerts;
  return { ...SLA_ALERTS_SEED, ...d };
}
