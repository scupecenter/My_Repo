import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFlowSettings, useSetFlowSettings, type FlowSettings } from '@/api/dashboardFlow';
import { QueryFallback } from '@/components/States';
import { FormDialog, errText } from '@/components/FormDialog';
import { UnsavedGuard } from '@/lib/unsavedGuard';

export function FlowSettingsPanel() {
  const { t } = useTranslation();
  const q = useFlowSettings();
  const save = useSetFlowSettings();
  const [draft, setDraft] = useState<FlowSettings | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="flow-settings-loading" />;
  const s = draft ?? q.data;
  const invalid = !Number.isInteger(s.weeks) || s.weeks < 2 || s.weeks > 26;
  const changed = s.enabled !== q.data.enabled || s.weeks !== q.data.weeks || s.task_series !== q.data.task_series;
  const submit = (reason: string, ok: () => void, fail: () => void) => save.mutate({ version: q.data!.version, body: { enabled: s.enabled, weeks: s.weeks, task_series: s.task_series, reason } }, { onSuccess: () => { setDraft(null); setOpen(false); ok(); }, onError: fail });
  return <fieldset className="space-y-3 rounded border border-line p-3" data-testid="flow-settings"><legend className="px-1 font-semibold">{t('dash.flow.settings')}</legend>
    <p className="text-xs text-mute">{t('dash.flow.settings_note')}</p>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.enabled} onChange={(e) => setDraft({ ...s, enabled: e.target.checked })} data-testid="flow-settings-enabled" />{t('dash.flow.enabled')}</label>
    <label className="flex items-center gap-2 text-sm">{t('dash.flow.weeks')}<input type="number" min={2} max={26} className="input w-24" value={s.weeks} onChange={(e) => setDraft({ ...s, weeks: Number(e.target.value) })} data-testid="flow-settings-weeks" /></label>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.task_series} onChange={(e) => setDraft({ ...s, task_series: e.target.checked })} data-testid="flow-settings-tasks" />{t('dash.flow.task_toggle')}</label>
    <UnsavedGuard scope="settings" dirty={changed && !invalid} needsReason label={t('dash.flow.settings')} onSave={(reason) => new Promise<boolean>((resolve) => submit(reason, () => resolve(true), () => resolve(false)))} />
    <button type="button" className="btn" data-testid="flow-settings-save" disabled={!changed || invalid} onClick={() => setOpen(true)}>{t('common.save')}</button>
    {open && <FormDialog open onClose={() => setOpen(false)} testid="flow-settings-dialog" title={t('dash.flow.settings')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null} onSubmit={(reason) => submit(reason, () => undefined, () => undefined)} />}
  </fieldset>;
}
