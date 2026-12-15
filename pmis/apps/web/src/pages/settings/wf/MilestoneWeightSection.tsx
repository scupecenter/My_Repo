import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMilestoneWeights, useSetMilestoneWeight, type MilestoneWeightItem } from '../../../api/workflowEditor';
import { milestoneWeightWarning, type WeightState } from './slaWeightModel';

type Props = {
  version: number; etag: number; code: string; canEdit: boolean; why?: string | null;
  weight: WeightState; taskWeightSum: number; taskWeightTasks: number;
};

/** Migration 10030 (M5-2): the explicit weight of a milestone, display only. It never enters progress math: PMO progress and EVM keep using task weights. A weight that differs from the sum of the milestone's counting task weights warns, it does not block. */
export function MilestoneWeightSection(p: Props) {
  const { t } = useTranslation();
  const setWeight = useSetMilestoneWeight(p.version, p.etag);
  const items = useMilestoneWeights(p.version);
  const live: MilestoneWeightItem | undefined = items.data?.items.find((x) => x.code === p.code);
  const taskWeightSum = live?.task_weight_sum ?? p.taskWeightSum;
  const taskWeightTasks = live?.task_weight_tasks ?? p.taskWeightTasks;
  const [w, setW] = useState<WeightState>({ ...p.weight });
  const [reason, setReason] = useState('');
  const disabled = !p.canEdit;
  const onlyWhy = p.canEdit ? undefined : p.why ?? undefined;
  const clean = (x: string | null | undefined) => (x && x.trim() ? x.trim() : null);
  const valid = reason.trim().length >= 3;
  const warn = milestoneWeightWarning(w, taskWeightSum);
  return (
    <div className="space-y-2 rounded border border-line p-2" data-testid="wfe-ms-weight">
      <p className="text-sm font-semibold">{t('wfe.ms_weight.title')}</p>
      <p className="text-xs text-muted" data-testid="wfe-ms-weight-display-only">{t('wfe.ms_weight.display_only')}</p>
      <div className="grid grid-cols-2 gap-2 text-sm">
        <label className="flex items-center gap-2 col-span-2"><input type="checkbox" data-testid="wfe-ms-weight-counts" disabled={disabled} title={onlyWhy} checked={w.counts} onChange={(e) => setW({ ...w, counts: e.target.checked })} />{t('wfe.ms_weight.counts')}</label>
        <label>{t('wfe.ms_weight.value')}<input className="input" dir="ltr" type="number" min={0} max={100} step={0.001} data-testid="wfe-ms-weight-value" disabled={disabled || !w.counts} value={w.value} onChange={(e) => setW({ ...w, value: Number(e.target.value) })} /></label>
        <label>{t('wfe.ms_weight.group')}<input className="input" data-testid="wfe-ms-weight-group" disabled={disabled || !w.counts} value={w.group ?? ''} onChange={(e) => setW({ ...w, group: e.target.value.toUpperCase() })} /></label>
      </div>
      <p className="text-xs text-muted" data-testid="wfe-ms-weight-task-sum">{t('wfe.ms_weight.task_sum', { sum: taskWeightSum, tasks: taskWeightTasks })}</p>
      {warn && <p role="alert" className="text-xs text-lateInk" data-testid="wfe-ms-weight-warn">{t('wfe.ms_weight.warn_diff', { value: warn.value, sum: warn.sum })}</p>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex-1 text-sm">{t('wfe.sla_section.reason')}<input className="input w-full" data-testid="wfe-ms-weight-reason" disabled={disabled} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <button type="button" className="btn" data-testid="wfe-ms-weight-save" disabled={disabled || !valid || (w.counts && (!w.group || w.value < 0 || w.value > 100))}
          onClick={() => setWeight.mutate({ code: p.code, counts_in_weight: w.counts, weight_value: w.counts ? w.value : 0, weight_group: w.counts ? clean(w.group) : null, reason: reason.trim() })}>{t('wfe.ms_weight.save')}</button>
      </div>
    </div>
  );
}
