import { History } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetSettingHistorySettings, useSettingHistorySettings } from '@/api/settingHistory';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = { enabled: boolean; restore: boolean; rows: number };

/**
 * Settings > Screens > History (SL-4; migration 0940, contract 0.15.940). On by default. Off hides the History button of every section. Restore off keeps the history and removes the
 * Restore buttons. Rows is how many changes a list shows. A System Admin changes them with a reason and a step-up (audited).
 */
export function SettingHistorySettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useSettingHistorySettings(), set = useSetSettingHistorySettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="sh-settings-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, restore: cur.restore, rows: cur.rows };
  const v = draft ?? base;
  const valid = Number.isInteger(v.rows) && v.rows >= 5 && v.rows <= 200;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  return (
    <section className="card space-y-4 p-4" data-testid="page-sh-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><History size={16} aria-hidden />{t('sh.settings_title')}</h2>
        <p className="text-sm text-mute">{t('sh.settings_note')}</p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="sh-enabled" disabled={ro} checked={v.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('sh.enabled')}</span><span className="block text-xs text-mute">{t('sh.enabled_note')}</span></span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="sh-restore-on" disabled={ro || !v.enabled} checked={v.restore} onChange={(e) => patch({ restore: e.target.checked })} />
        <span><span className="font-semibold">{t('sh.restore_on')}</span><span className="block text-xs text-mute">{t('sh.restore_on_note')}</span></span>
      </label>
      <label className="block text-sm">
        <span className="font-semibold">{t('sh.rows')}</span>
        <input type="number" min={5} max={200} step={5} className="input mt-1 w-40" data-testid="sh-rows" disabled={ro || !v.enabled} value={v.rows} aria-invalid={!valid || undefined}
          onChange={(e) => patch({ rows: Number(e.target.value) })} />
        <span className="block text-xs text-mute">{t('sh.rows_note')}</span>
        {!valid && <span role="alert" className="block text-xs text-lateInk" data-testid="sh-rows-error">{t('sh.rows_error')}</span>}
      </label>
      <p className="text-xs text-mute" data-testid="sh-updated">
        {cur.updated_by && cur.updated_at ? t('sh.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('sh.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="sh-readonly">{t('sh.readonly')}</p>
        : <button className="btn btn-accent" data-testid="sh-save" disabled={!dirty || !valid} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('sh.settings_title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="sh-dialog-settings" title={t('sh.settings_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="sh-confirm">{t('sh.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
