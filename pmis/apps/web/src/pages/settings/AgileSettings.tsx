import { CalendarRange } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAgileSettings, useSetAgileSettings } from '@/api/agile';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = { enabled: boolean; default_length_days: number; max_length_days: number; allow_scope_change_after_start: boolean; velocity_window: number };

/**
 * Settings > Workflow > Sprints (FT-28/29/30; migration 4285, contract 0.15.4285). On by default. Whether sprints can be planned, the default and the longest
 * length, whether items can join an active sprint, and how many completed sprints velocity covers. A System Admin saves with a reason and a step-up (audited).
 */
export function AgileSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useAgileSettings(), set = useSetAgileSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="agile-settings-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, default_length_days: cur.default_length_days, max_length_days: cur.max_length_days, allow_scope_change_after_start: cur.allow_scope_change_after_start, velocity_window: cur.velocity_window };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const bad = v.default_length_days < 1 || v.default_length_days > 60 || v.max_length_days < 1 || v.max_length_days > 90 || v.default_length_days > v.max_length_days || v.velocity_window < 1 || v.velocity_window > 24;
  const num = (key: 'default_length_days' | 'max_length_days' | 'velocity_window', id: string, label: string, note: string, lo: number, hi: number) => (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-semibold">{label}</span>
      <input type="number" className="input w-28" min={lo} max={hi} data-testid={`agile-${id}`} disabled={ro || !v.enabled} value={v[key]} onChange={(e) => patch({ [key]: Math.trunc(Number(e.target.value) || 0) })} />
      <span className="text-xs text-mute">{note}</span>
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="page-agile-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><CalendarRange size={16} aria-hidden />{t('agileSettings.title')}</h2>
        <p className="text-sm text-mute">{t('agileSettings.note')} <Link className="underline" to="/dashboard/agile" data-testid="agile-open-page">{t('agileSettings.open')}</Link></p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="agile-enabled" disabled={ro} checked={v.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('agileSettings.enabled')}</span><span className="block text-xs text-mute">{t('agileSettings.enabled_note')}</span></span>
      </label>
      <div className="flex flex-wrap gap-4">
        {num('default_length_days', 'default-length', t('agileSettings.default_length'), t('agileSettings.default_length_note'), 1, 60)}
        {num('max_length_days', 'max-length', t('agileSettings.max_length'), t('agileSettings.max_length_note'), 1, 90)}
        {num('velocity_window', 'window', t('agileSettings.window'), t('agileSettings.window_note'), 1, 24)}
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="agile-scope-change" disabled={ro || !v.enabled} checked={v.allow_scope_change_after_start} onChange={(e) => patch({ allow_scope_change_after_start: e.target.checked })} />
        <span><span className="font-semibold">{t('agileSettings.scope_change')}</span><span className="block text-xs text-mute">{t('agileSettings.scope_change_note')}</span></span>
      </label>
      {bad && <p role="alert" className="text-sm text-lateInk" data-testid="agile-settings-invalid">{t('agileSettings.invalid')}</p>}
      <p className="text-xs text-mute" data-testid="agile-settings-updated">
        {cur.updated_by && cur.updated_at ? t('agileSettings.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('agileSettings.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="agile-settings-readonly">{t('agileSettings.readonly')}</p>
        : <button className="btn btn-accent" data-testid="agile-settings-save" disabled={!dirty || bad} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro && !bad} needsReason label={t('agileSettings.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="agile-settings-dialog" title={t('agileSettings.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="agile-settings-confirm">{t('agileSettings.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
