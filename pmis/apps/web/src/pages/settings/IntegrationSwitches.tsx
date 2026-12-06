import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useIntegrationSwitches, useSetIntegrationSwitches } from '@/api/settings';
import { InlinePanel } from '@/components/InlinePanel';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { registerErrorMessage } from '@/lib/registerErrors';

const KEYS = ['smtp', 'web_push', 'jobs'] as const;
type Key = (typeof KEYS)[number];

/** AUTO-ACT: the admin's switch for each server integration (SMTP mail, Web Push, background jobs). Off holds it; on changes nothing by itself (the server settings still decide). Reason, version and audit are the server's. */
export function IntegrationSwitches() {
  const { t } = useTranslation();
  const q = useIntegrationSwitches();
  const save = useSetIntegrationSwitches();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<Key, boolean>>({ smtp: true, web_push: true, jobs: true });
  const cur = q.data;
  if (!cur) return null;
  return (
    <section className="card p-3" data-testid="integration-switches">
      <h2 className="mb-2 font-semibold">{t('schedules.sw_title')}</h2>
      <p className="text-sm text-mute">{t('schedules.sw_note')}</p>
      <ul className="mt-2 text-sm" data-testid="integration-switches-state">
        {KEYS.map((k) => <li key={k} data-testid={`isw-state-${k}`}>{t(`schedules.sw_${k}`)}: {cur[k] ? t('schedules.sw_state_on') : t('schedules.sw_state_off')}</li>)}
      </ul>
      {cur.can_edit && <button type="button" className="btn mt-2" data-testid="isw-edit" onClick={() => { setDraft({ smtp: cur.smtp, web_push: cur.web_push, jobs: cur.jobs }); setOpen(true); }}>{t('schedules.sw_edit')}</button>}
      {open && (
        <div className="mt-3">
          <InlinePanel testid="isw-panel" title={t('schedules.sw_title')} onClose={() => setOpen(false)} busy={save.isPending}
            error={save.isError ? registerErrorMessage(t, save.error) : null}
            onSubmit={(reason) => save.mutate({ version: cur.version, ...draft, reason }, { onSuccess: () => setOpen(false) })}>
            {KEYS.map((k) => (
              <label key={k} className="flex items-center gap-2">
                <input type="checkbox" data-testid={`isw-${k}`} checked={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.checked })} />
                {t(`schedules.sw_${k}`)}
              </label>
            ))}
          </InlinePanel>
        </div>
      )}
      <UnsavedGuard scope="settings" dirty={open && (draft.smtp !== cur.smtp || draft.web_push !== cur.web_push || draft.jobs !== cur.jobs)} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: cur.version, ...draft, reason }, { onSuccess: () => { setOpen(false); res(true); }, onError: () => res(false) }))} />
    </section>
  );
}
