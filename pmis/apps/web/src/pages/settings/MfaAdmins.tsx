import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMfaAdmins, useSetMfaAdmins } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

/**
 * Settings, Security, Two-factor for administrators (S-1 of the security review; migration 3011, contract 0.15.3011): while on, a System Admin without two-factor cannot
 * sign in with a password alone. Off in the database, so an upgrade changes nothing; a fresh or unattended install never turns it on (decZ88). System Admin only, a
 * reason, a step-up, audited. The global require-mfa switch of 0143 is untouched; the MFA exemption rules still count. Turning the policy off is as easy as turning it on.
 */
export function MfaAdmins() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useMfaAdmins(), set = useSetMfaAdmins();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="mfaadmins-loading" />;
  const cur = q.data;
  const v = draft ?? cur.enabled;
  const dirty = v !== cur.enabled;
  const ro = !cur.can_edit;
  const ar = i18n.language === 'ar';
  return (
    <section className="card space-y-4 p-4" data-testid="page-mfa-admins">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><ShieldCheck size={16} aria-hidden />{t('mfaadmins.title')}</h2>
        <p className="text-sm text-mute">{t('mfaadmins.note')}</p>
      </div>
      <p className="text-sm"><Link to="/profile#two-factor" className="text-link underline" data-testid="mfaadmins-self-enrol">{t('mfaadmins.self_enrol')}</Link></p>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="mfaadmins-enabled" checked={v} disabled={ro} onChange={(e) => setDraft(e.target.checked)} />
        <span>
          <span className="font-semibold">{t('mfaadmins.enabled')}</span>
          {cur.enabled && <span className="chip ms-2 bg-state-locked-bg text-state-locked-fg" data-testid="mfaadmins-in-force">{t('seclocks.in_force')}</span>}
          <span className="block text-xs text-mute">{t('mfaadmins.enabled_note')}</span>
          <span className="block text-xs text-mute" data-testid="mfaadmins-global-note">{t('mfaadmins.global_note')}</span>
        </span>
      </label>
      <p className="text-xs text-mute" data-testid="mfaadmins-updated">
        {cur.updated_by && cur.updated_at ? t('seclocks.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('mfaadmins.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="mfaadmins-readonly">{t('seclocks.readonly')}</p>
        : <button className="btn btn-accent" data-testid="mfaadmins-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, enabled: v, reason }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="mfaadmins-dialog" title={t('mfaadmins.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, enabled: v, reason },
            { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="mfaadmins-confirm">
            {t('mfaadmins.confirm', { state: t(v ? 'locks.on' : 'locks.off') })}
          </p>
        </FormDialog>
      )}
    </section>
  );
}
