import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { useTestVoiceProvider, useVoiceProviderDashboard } from '@/api/voice';

/** CON-15: provider state, the short-sample test and the run evidence on the Voice settings screen. */
export function VoiceProviderPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useVoiceProviderDashboard();
  const test = useTestVoiceProvider();
  const [open, setOpen] = useState(false);
  const d = q.data;
  return (
    <section className="card space-y-3 p-4" data-testid="con15-panel">
      <div><h2 className="font-bold">{t('con15.title')}</h2><p className="text-sm text-mute">{t('con15.note')}</p></div>
      {d && (
        <p className="text-sm">
          {t('con15.state', {
            provider: d.provider.provider,
            model: d.provider.provider_model || '—',
            key: d.provider.provider_key_set ? t('con15.key_set') : t('con15.key_unset'),
            residency: d.provider.data_residency,
            enabled: d.cfg.enabled ? t('con15.on') : t('con15.off'),
          })}
        </p>
      )}
      {d && <p className="text-sm text-mute">{t('con15.kpi', { tests: d.kpi.tests_ok, done: d.kpi.transcribed, failed: d.kpi.failed })}</p>}
      <button type="button" className="btn" data-testid="con15-test" disabled={test.isPending} onClick={() => setOpen(true)}>
        {t('con15.test')}
      </button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="con15-dialog" title={t('con15.test')}
          busy={test.isPending} error={test.isError ? errText(test.error, t) : null}
          onSubmit={(reason) => test.mutate({ reason }, { onSuccess: () => { toast(t('con15.test_ok')); setOpen(false); } })} />
      )}
      {d && d.runs.length > 0 && (
        <ul className="space-y-1 text-sm">
          {d.runs.slice(0, 10).map((run) => (
            <li key={run.id}>{run.action} · {run.provider} · {run.model} · {run.state} · {run.created_at}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
