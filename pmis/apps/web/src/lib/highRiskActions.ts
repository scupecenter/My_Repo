/** C2-8: the central registry of high-risk actions, as the API returns it (GET /settings/high-risk-actions). */
export type RiskLevel = 'high' | 'critical';
export interface HighRiskAction {
  action_key: string;
  risk_level: RiskLevel;
  countdown_seconds: number;
  confirm_required: boolean;
  reason_required: boolean;
  step_up_required: boolean;
  title_en: string;
  title_ar: string;
  updated_at?: string;
}

/** The countdown default of a level (high 5 s, critical 10 s) — the same default the database door fills in. */
export function defaultCountdownForLevel(level: RiskLevel): number {
  return level === 'critical' ? 10 : 5;
}

/** The registry row for an action, or undefined when the action is not high-risk. */
export function resolveHighRiskAction(registry: readonly HighRiskAction[] | undefined, actionKey: string): HighRiskAction | undefined {
  return registry?.find((a) => a.action_key === actionKey);
}

/** Whether the action deserves the countdown confirm at all (registered and confirm required). */
export function isHighRiskAction(registry: readonly HighRiskAction[] | undefined, actionKey: string): boolean {
  const row = resolveHighRiskAction(registry, actionKey);
  return row !== undefined && row.confirm_required;
}
