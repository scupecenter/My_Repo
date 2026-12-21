import type { WeightTotal } from '../../../api/workflowEditor';

export type WeightState = { counts: boolean; value: number; group: string | null };

/** The total a weight group would have after the change: the saved total, minus what this task adds now, plus what it adds after the change. */
export function projectedTotal(totals: WeightTotal[], group: string, current: WeightState, next: WeightState): number {
  const saved = totals.find((x) => x.group === group)?.total ?? 0;
  const minus = current.counts && current.group === group ? current.value : 0;
  const plus = next.counts && next.group === group ? next.value : 0;
  return Math.round((saved - minus + plus) * 1000) / 1000;
}

/** Groups that would not total 100 after the change. Shown as a warning in the draft; publishing refuses them. */
export function groupWarnings(totals: WeightTotal[], current: WeightState, next: WeightState): { group: string; total: number }[] {
  const groups = new Set(totals.map((x) => x.group));
  if (next.counts && next.group) groups.add(next.group);
  return [...groups].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).map((g) => ({ group: g, total: projectedTotal(totals, g, current, next) })).filter((x) => x.total !== 100);
}

/** Migration 10030 (M5-2): a milestone's explicit weight that differs from the sum of the weights of its counting tasks. A warning only: the weight is display only. */
export function milestoneWeightWarning(weight: WeightState, taskWeightSum: number): { value: number; sum: number } | null {
  if (!weight.counts) return null;
  const sum = Math.round(taskWeightSum * 1000) / 1000;
  if (Math.round(weight.value * 1000) / 1000 === sum) return null;
  return { value: weight.value, sum };
}

export type MilestoneWeightSuggestionSetting = {
  enabled: boolean; show_difference: boolean; warn_over_100: boolean; allow_apply: boolean;
};

export type MilestoneWeightSuggestion = {
  suggested: number; diff: number; applicable: boolean; over100: boolean; show: boolean; canApply: boolean;
};

/** Migration 10570 (C5-2): the auto-suggested milestone weight is the sum of the weights of its counting tasks. Advice only: this helper only describes it; applying is an explicit user action through the existing weight endpoint, never automatic. */
export function milestoneWeightSuggestion(
  weight: WeightState, taskWeightSum: number, taskWeightTasks: number,
  setting: MilestoneWeightSuggestionSetting,
): MilestoneWeightSuggestion {
  const suggested = Math.round(taskWeightSum * 1000) / 1000;
  const current = weight.counts ? weight.value : 0;
  const applicable = taskWeightTasks > 0 && suggested >= 0 && suggested <= 100;
  return {
    suggested,
    diff: Math.round((suggested - current) * 1000) / 1000,
    applicable,
    over100: suggested > 100,
    show: setting.enabled,
    canApply: setting.enabled && setting.allow_apply && applicable,
  };
}
