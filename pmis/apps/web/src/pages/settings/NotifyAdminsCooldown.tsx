import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotifyAdminsCooldown, useSetNotifyAdminsCooldown } from '@/api/settings';
import { useSettingChanges } from '@/api/logs';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { diffConfig } from '@/lib/configDiff';
import { fmtDateTime } from '@/lib/time';

const SIGN = { added: '+', removed: '-', changed: '~' } as const;
const TONE = { added: 'text-okText', removed: 'text-dangerText', changed: 'text-warnText' } as const;

/**
 * Settings, Alerts, notify the System Admins: the cooldown between two requests (migration 9640, contract 0.15.9640).
 * The key notify_admins.cooldown_minutes is guarded since 0143; it changes only through the door, with a reason and a
 * step-up (audited). Every signed-in user reads it. The change log below lists the audit rows the saves already write.
 */
export function NotifyAdminsCooldown() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const q = useNotifyAdminsCooldown(), set = useSetNotifyAdminsCooldown();
  const trail = useSettingChanges('notify_admins.cooldown_minutes');
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="notify-admins-cooldown-loading" />;
  const cur = q.data;
  const v = draft ?? String(cur.cooldown_minutes);
  const n = Number(v);
  const valid = v.trim() !== '' && Number.isInteger(n) && n >= 1 && n <= 1440;
  const dirty = valid && n !== cur.cooldown_minutes;
  const ro = !cur.can_edit;
  return (
    <section className="card space-y-4 p-4" data-testid="page-notify-admins-cooldown">
      <div>
        <h2 className="font-bold">{t('notifyAdminsCooldown.title')}</h2>
        <p className="text-sm text-mute">{t('notifyAdminsCooldown.note')}</p>
      </div>
      <fieldset>
        <legend className="mb-1 text-sm font-semibold">{t('notifyAdminsCooldown.field')}</legend>
        <p className="mb-2 text-xs text-mute">{t('notifyAdminsCooldown.field_note')}</p>
        <div className="flex flex-wrap items-center gap-2">
          <input className="input w-32" dir="ltr" inputMode="numeric" data-testid="notify-admins-cooldown-minutes" value={v} disabled={ro}
            aria-label={t('notifyAdminsCooldown.field')} onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))} />
          <span className="text-sm text-mute">{t('notifyAdminsCooldown.minutes')}</span>
          {!ro && <button className="btn btn-accent" data-testid="notify-admins-cooldown-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
        </div>
        {draft !== null && !valid && <p className="mt-1 text-xs text-lateInk" role="alert" data-testid="notify-admins-cooldown-invalid">{t('notifyAdminsCooldown.invalid')}</p>}
      </fieldset>
      <p className="text-xs text-mute" data-testid="notify-admins-cooldown-updated">
        {cur.updated_by && cur.updated_at
          ? t('notifyAdminsCooldown.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, lang) })
          : t('notifyAdminsCooldown.never')}
      </p>
      {ro && <p className="text-sm text-mute" data-testid="notify-admins-cooldown-readonly">{t('notifyAdminsCooldown.readonly')}</p>}
      <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="notify-admins-cooldown-trail">
        <legend className="px-1 text-sm font-semibold">{t('changeLog.title')}</legend>
        <p className="text-xs text-mute">{t('changeLog.note')}</p>
        {trail.isLoading || trail.isError ? <QueryFallback queries={[trail]} testid="notify-admins-cooldown-trail-loading" /> : trail.items.length === 0 ? (
          <p className="text-sm text-mute" data-testid="notify-admins-cooldown-trail-empty">{t('changeLog.empty')}</p>
        ) : (
          <ul className="space-y-2" aria-label={t('changeLog.title')}>
            {trail.items.map((r) => {
              const lines = diffConfig(r.before, r.after);
              return (
                <li key={r.id} className="rounded border border-line p-2 text-sm" data-testid="notify-admins-cooldown-trail-row">
                  <p className="mt-1 text-xs text-mute">{t('configChanges.by', { name: r.actor?.display_name ?? t('configChanges.system'), when: fmtDateTime(r.at, lang) })}</p>
                  {r.reason && <p className="mt-1" data-testid={`notify-admins-cooldown-trail-reason-${r.id}`}>{t('configChanges.reason')}: {r.reason}</p>}
                  {lines.length === 0 ? <p className="mt-2 text-xs text-mute">{t('configChanges.no_values')}</p> : (
                    <ul className="mt-2 space-y-1 font-mono text-xs" dir="ltr" data-testid={`notify-admins-cooldown-trail-diff-${r.id}`}>
                      {lines.map((l) => (
                        <li key={l.path} className={TONE[l.kind]}>{SIGN[l.kind]} {l.path}: {l.kind === 'changed' ? `${l.from} -> ${l.to}` : l.kind === 'added' ? l.to : l.from}</li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {trail.hasNextPage && <button type="button" className="btn" data-testid="notify-admins-cooldown-trail-more" disabled={trail.isFetchingNextPage} onClick={() => void trail.fetchNextPage()}>{t('configChanges.more')}</button>}
      </fieldset>
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, cooldown_minutes: n, reason }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="notify-admins-cooldown-dialog" title={t('notifyAdminsCooldown.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, cooldown_minutes: n, reason },
            { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="notify-admins-cooldown-confirm">
            {t('notifyAdminsCooldown.confirm', { minutes: n })}
          </p>
        </FormDialog>
      )}
    </section>
  );
}
