import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSavedViewOps, useSavedViews } from '@/api/views';
import { Tip } from './Tip';
import { useToast } from './Toast';
import { Combobox } from '@/components/Combobox';

/** What an assignment template holds (N-046): role(s), level, team, regions, modules, profile and how long the assignment lasts. */
export interface AssignBundle {
  role_ids: string[]; level: string; team: string; regions: 'all' | number[]; modules: 'all' | string[]; profile: string;
  /** Days from the day it is applied; empty = open-ended. Relative, so a saved template never carries a date that has already passed. */
  valid_days: number | null;
}
export const SCREEN = 'assignment-templates';
const DAY = 86_400_000;
export const daysFromToday = (to: string, now = new Date()): number | null => {
  if (!to) return null;
  const d = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / DAY);
  return d >= 0 ? d : null;
};
export const dateAfter = (days: number, now = new Date()): string => new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) + days * DAY).toISOString().slice(0, 10);

/**
 * Saved assignment templates, kept as the caller's own saved views of the screen `assignment-templates` (the existing saved-views store: owner-only,
 * versioned, audited, deactivated rather than deleted). Nothing new on the server; applying a template only fills the dialog, and the assign call
 * and its checks run as always.
 */
export function AssignTemplates({ current, onApply }: { current: AssignBundle; onApply: (b: AssignBundle) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSavedViews(SCREEN);
  const ops = useSavedViewOps(SCREEN);
  const [pick, setPick] = useState('');
  const [name, setName] = useState('');
  const items = (q.data?.items ?? []).filter((v) => v.is_active !== false);
  const chosen = items.find((v) => v.id === pick);
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-md border border-line p-2" data-testid="assign-templates" role="group" aria-label={t('assignTpl.title')}>
      <label className="text-sm font-semibold">{t('assignTpl.title')}
        <Combobox testid="assign-tpl-select" label={items.length ? t('assignTpl.choose') : t('assignTpl.none')} placeholder={items.length ? t('assignTpl.choose') : t('assignTpl.none')} emptyText={t('picker.none')} value={pick}
            options={[{ id: '', label: items.length ? t('assignTpl.choose') : t('assignTpl.none') }, ...items.map((v) => ({ id: v.id, label: v.name }))]} onChange={(id) => setPick(id)} />
      </label>
      <button type="button" className="btn" data-testid="assign-tpl-apply" disabled={!chosen} onClick={() => chosen && onApply(chosen.filters as unknown as AssignBundle)}>{t('assignTpl.apply')}</button>
      <Tip text={t('assignTpl.delete')}>
        <button type="button" className="btn px-2" data-testid="assign-tpl-delete" aria-label={t('assignTpl.delete')} disabled={!chosen || ops.deactivate.isPending} onClick={() => chosen && ops.deactivate.mutate({ view: chosen }, { onSuccess: () => { setPick(''); toast(t('assignTpl.deleted')); } })}><Trash2 size={14} aria-hidden /></button>
      </Tip>
      <label className="ms-auto text-sm font-semibold">{t('assignTpl.save_as')}
        <input className="input mt-1 font-normal" data-testid="assign-tpl-name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <button type="button" className="btn" data-testid="assign-tpl-save" disabled={!name.trim() || current.role_ids.length === 0 || ops.create.isPending}
        onClick={() => ops.create.mutate({ name: name.trim(), filters: { ...current } as unknown as Record<string, unknown> }, { onSuccess: () => { setName(''); toast(t('assignTpl.saved')); } })}>{t('assignTpl.save')}</button>
      {ops.create.isError && <p role="alert" className="w-full text-sm text-lateInk" data-testid="assign-tpl-error">{t('errors.generic')}</p>}
    </div>
  );
}
