import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDeleteHighRiskAction, useHighRiskActions, useSaveHighRiskAction, type HighRiskActionSave } from '@/api/highRiskActions';
import { defaultCountdownForLevel, type RiskLevel } from '@/lib/highRiskActions';
import { useToast } from '@/components/Toast';

/**
 * C2-8: the management page of the central high-risk registry (Settings > Data > High-risk actions, System Admin
 * only). Each row is one action: its risk level, its countdown seconds and whether the confirm, a reason and a
 * step-up are required. Changing a row writes one audit row with the reason. An action with no row is not
 * high-risk: its confirm stays the plain dialog.
 */
export function HighRiskActionsSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const list = useHighRiskActions();
  const save = useSaveHighRiskAction();
  const remove = useDeleteHighRiskAction();
  const [form, setForm] = useState<HighRiskActionSave & { key: string }>({
    key: '', action_key: '', risk_level: 'high', countdown_seconds: undefined,
    confirm_required: true, reason_required: true, step_up_required: false,
    title_en: '', title_ar: '', reason: '',
  });
  const [delReason, setDelReason] = useState('');

  const edit = (a: { action_key: string; risk_level: RiskLevel; countdown_seconds: number; confirm_required: boolean; reason_required: boolean; step_up_required: boolean; title_en: string; title_ar: string }) =>
    setForm({ key: a.action_key, ...a, countdown_seconds: a.countdown_seconds, reason: '' });
  const reset = () => setForm({
    key: '', action_key: '', risk_level: 'high', countdown_seconds: undefined,
    confirm_required: true, reason_required: true, step_up_required: false, title_en: '', title_ar: '', reason: '',
  });
  const submit = () => {
    const { key: _k, ...body } = form;
    save.mutate(body, { onSuccess: () => { toast(t('highrisk.saved_toast')); reset(); } });
  };
  const rows = list.data ?? [];
  return (
    <div className="card space-y-3 p-4" data-testid="high-risk-actions">
      <h2 className="font-bold">{t('settings.section_data_high-risk')}</h2>
      <p className="text-xs text-mute">{t('highrisk.intro')}</p>
      {list.isPending && <p className="text-xs text-mute">{t('common.loading')}</p>}
      {rows.length > 0 && (
        <table className="w-full text-sm">
          <thead><tr className="text-start text-xs text-mute">
            <th className="p-1 text-start">{t('highrisk.action')}</th>
            <th className="p-1 text-start">{t('highrisk.level')}</th>
            <th className="p-1 text-start">{t('highrisk.seconds')}</th>
            <th className="p-1 text-start">{t('highrisk.confirm')}</th>
            <th className="p-1 text-start">{t('highrisk.reason')}</th>
            <th className="p-1 text-start">{t('highrisk.stepup')}</th>
            <th className="p-1" />
          </tr></thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.action_key} className="border-t border-line" data-testid={`high-risk-row-${a.action_key}`}>
                <td className="p-1 font-mono text-xs">{a.action_key}</td>
                <td className="p-1">{t(`highrisk.level_${a.risk_level}`)}</td>
                <td className="p-1">{a.countdown_seconds}s</td>
                <td className="p-1">{a.confirm_required ? t('common.yes') : t('common.no')}</td>
                <td className="p-1">{a.reason_required ? t('common.yes') : t('common.no')}</td>
                <td className="p-1">{a.step_up_required ? t('common.yes') : t('common.no')}</td>
                <td className="p-1 text-end">
                  <button type="button" className="btn px-2 py-1 text-xs" onClick={() => edit(a)}>{t('common.edit')}</button>
                  {' '}
                  <button type="button" className="btn px-2 py-1 text-xs" disabled={!delReason.trim() || remove.isPending}
                    onClick={() => remove.mutate({ action_key: a.action_key, reason: delReason.trim() }, { onSuccess: () => { toast(t('highrisk.deleted_toast')); setDelReason(''); } })}>
                    {t('common.remove')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-1">{t('highrisk.delete_reason')}
          <input className="input" value={delReason} onChange={(e) => setDelReason(e.target.value)} placeholder={t('highrisk.reason_placeholder')} />
        </label>
      </div>
      <div className="space-y-2 border-t border-line pt-3">
        <h3 className="font-bold text-sm">{form.key ? t('highrisk.edit_action', { key: form.key }) : t('highrisk.new_action')}</h3>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block text-xs">{t('highrisk.action')}
            <input className="input w-full" value={form.action_key} disabled={!!form.key} onChange={(e) => setForm((f) => ({ ...f, action_key: e.target.value }))} placeholder="settings.data_reset" />
          </label>
          <label className="block text-xs">{t('highrisk.level')}
            <select className="input w-full" value={form.risk_level} onChange={(e) => setForm((f) => ({ ...f, risk_level: e.target.value as RiskLevel, countdown_seconds: undefined } as typeof f))}>
              <option value="high">{t('highrisk.level_high')}</option>
              <option value="critical">{t('highrisk.level_critical')}</option>
            </select>
          </label>
          <label className="block text-xs">{t('highrisk.seconds_default', { seconds: defaultCountdownForLevel(form.risk_level) })}
            <input className="input w-full" type="number" min={0} max={120} value={form.countdown_seconds ?? ''}
              onChange={(e) => setForm((f) => ({ ...f, countdown_seconds: e.target.value === '' ? undefined : Number(e.target.value) }))} placeholder={String(defaultCountdownForLevel(form.risk_level))} />
          </label>
          <label className="block text-xs">{t('highrisk.title_en')}
            <input className="input w-full" value={form.title_en} onChange={(e) => setForm((f) => ({ ...f, title_en: e.target.value }))} />
          </label>
          <label className="block text-xs">{t('highrisk.title_ar')}
            <input className="input w-full" value={form.title_ar} onChange={(e) => setForm((f) => ({ ...f, title_ar: e.target.value }))} />
          </label>
          <label className="block text-xs">{t('highrisk.reason_label')}
            <input className="input w-full" value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} placeholder={t('highrisk.reason_placeholder')} />
          </label>
        </div>
        <div className="flex flex-wrap gap-3 text-xs">
          <label className="flex items-center gap-1"><input type="checkbox" checked={form.confirm_required} onChange={(e) => setForm((f) => ({ ...f, confirm_required: e.target.checked }))} />{t('highrisk.confirm')}</label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={form.reason_required} onChange={(e) => setForm((f) => ({ ...f, reason_required: e.target.checked }))} />{t('highrisk.reason')}</label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={form.step_up_required} onChange={(e) => setForm((f) => ({ ...f, step_up_required: e.target.checked }))} />{t('highrisk.stepup')}</label>
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent px-3 py-1 text-xs" disabled={save.isPending || !form.action_key.trim() || !form.title_en.trim() || !form.title_ar.trim() || !form.reason.trim()} onClick={submit}>{t('common.save')}</button>
          {form.key && <button type="button" className="btn px-3 py-1 text-xs" onClick={reset}>{t('common.cancel')}</button>}
        </div>
        {save.isError && <p role="alert" className="text-xs text-lateInk">{t('highrisk.save_failed')}</p>}
      </div>
    </div>
  );
}
