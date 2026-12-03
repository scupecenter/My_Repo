import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useKbSettings, useSetKbSettings } from '@/api/knowledgeBase';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/** Settings > Screens > Knowledge Base (N-135): the module switch (off until turned on) and the Help button in the top bar. Changes carry a reason and are audited. */
export function KnowledgeBaseSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useKbSettings(), set = useSetKbSettings();
  const [form, setForm] = useState<{ enabled: boolean; help_button: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return q.isError
    ? <p role="alert" className="text-mute" data-testid="kbs-loading">{errText(q.error, t)}</p>
    : <p className="text-mute" data-testid="kbs-loading">{t('common.loading')}</p>;
  const f = form ?? { enabled: q.data.enabled, help_button: q.data.help_button };
  const body = (reason: string) => ({ version: q.data.version, reason, enabled: f.enabled, help_button: f.help_button });
  return (
    <section className="space-y-4" data-testid="page-kb-settings">
      <div className="card space-y-1 p-4">
        <h2 className="font-bold">{t('kbSettings.title')}</h2>
        <p className="text-sm text-mute">{t('kbSettings.note')}</p>
      </div>
      <div className="card space-y-3 p-4">
        <label className="flex items-center gap-2 text-sm font-semibold" data-testid="kbs-enabled">
          <input type="checkbox" checked={f.enabled} disabled={!q.data.can_edit} onChange={(e) => setForm({ ...f, enabled: e.target.checked })} />{t('kbSettings.enabled')}
          <span className="text-xs font-normal text-mute">{t('kbSettings.enabled_hint')}</span>
        </label>
        <label className="flex items-center gap-2 text-sm font-semibold" data-testid="kbs-help">
          <input type="checkbox" checked={f.help_button} disabled={!q.data.can_edit} onChange={(e) => setForm({ ...f, help_button: e.target.checked })} />{t('kbSettings.help_button')}
          <span className="text-xs font-normal text-mute">{t('kbSettings.help_button_hint')}</span>
        </label>
      </div>
      {q.data.can_edit && <div className="flex gap-2"><button type="button" className="btn btn-accent" data-testid="kbs-save" disabled={!form} onClick={() => setOpen(true)}>{t('common.save')}</button></div>}
      <UnsavedGuard scope="settings" dirty={!!form} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate(body(reason), { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="kbs-dialog" title={t('kbSettings.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setForm(null); } })} />
      )}
    </section>
  );
}
