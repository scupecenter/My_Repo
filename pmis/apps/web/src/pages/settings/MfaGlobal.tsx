import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { useDeleteMfaGlobal, useMfaGlobal, useSetMfaGlobal } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Security > MFA (audit gap P10, Q621; migration 9633, contract 0.15.9633): the global MFA switch.
 * Off by default. Turning it on requires MFA of everyone at sign-in and step-up, except users with a per-user
 * exemption in force (0142); it does not enrol anyone and never touches MFA enforced by Entra Conditional Access.
 * An administrator of the settings changes it with a reason and a step-up (audited), or deletes the setting from
 * this screen (reason, step-up, audited) so the safe default off applies again; the audit trail below lists
 * the last 20 changes.
 */
export function MfaGlobalSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useMfaGlobal(), set = useSetMfaGlobal(), del = useDeleteMfaGlobal();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const [delOpen, setDelOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="mfaglobal-loading" />;
  const cur = q.data;
  const v = draft ?? cur.enabled;
  const dirty = v !== cur.enabled;
  const ro = !cur.can_edit;
  const ar = i18n.language === 'ar';
  const save = (reason: string, done?: (ok: boolean) => void) =>
    set.mutate({ version: cur.version, enabled: v, reason },
      { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); done?.(true); }, onError: () => done?.(false) });
  return (
    <section className="card space-y-4 p-4" data-testid="page-mfa-global">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><ShieldCheck size={16} aria-hidden />{t('mfa_global.title')}</h2>
        <p className="text-sm text-mute">{t('mfa_global.note')}</p>
      </div>
      <p className="text-sm" data-testid="mfaglobal-state">
        <span className="font-semibold">{v ? t('mfa_global.on') : t('mfa_global.off')}</span>
        <span className="block text-xs text-mute">{t('mfa_global.state_note')}</span>
      </p>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="mfaglobal-enabled" checked={v} disabled={ro} onChange={(e) => setDraft(e.target.checked)} />
        <span><span className="font-semibold">{t('mfa_global.enabled')}</span><span className="block text-xs text-mute">{t('mfa_global.enabled_note')}</span></span>
      </label>
      <p className="text-sm text-mute" data-testid="mfaglobal-exemptions">
        {t('mfa_global.exemptions', { count: cur.exemptions_in_force })}{' '}
        <NavLink to="/admin/users" className="underline">{t('mfa_global.exemptions_link')}</NavLink>
      </p>
      <p className="text-xs text-mute" data-testid="mfaglobal-updated">
        {cur.updated_by && cur.updated_at ? t('seclocks.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('mfa_global.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="mfaglobal-readonly">{t('seclocks.readonly')}</p>
        : (
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn btn-accent" data-testid="mfaglobal-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
            <button className="btn" data-testid="mfaglobal-delete" disabled={!cur.is_set} onClick={() => setDelOpen(true)}>{t('mfa_global.delete')}</button>
            <span className="text-xs text-mute">{t('mfa_global.delete_note')}</span>
          </div>
        )}
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('mfa_global.title')} onSave={(reason) => new Promise<boolean>((res) => save(reason, res))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="mfaglobal-dialog" title={t('mfa_global.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => save(reason)}>
          <p className="text-sm text-mute" data-testid="mfaglobal-confirm">{t(v ? 'mfa_global.confirm_on' : 'mfa_global.confirm_off')}</p>
        </FormDialog>
      )}
      {delOpen && (
        <FormDialog open onClose={() => setDelOpen(false)} testid="mfaglobal-delete-dialog" title={t('mfa_global.delete')} busy={del.isPending} error={del.isError ? errText(del.error, t) : null}
          onSubmit={(reason) => del.mutate({ version: cur.version, reason }, { onSuccess: () => { toast(t('settings.audited')); setDelOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="mfaglobal-delete-confirm">{t('mfa_global.confirm_delete')}</p>
        </FormDialog>
      )}
      <div>
        <h3 className="font-bold">{t('mfa_global.trail_title')}</h3>
        {cur.audit_trail.length === 0
          ? <p className="text-sm text-mute" data-testid="mfaglobal-trail-empty">{t('mfa_global.trail_empty')}</p>
          : (
            <ul className="space-y-2" data-testid="mfaglobal-trail">
              {cur.audit_trail.map((e, i) => (
                <li key={`${e.at}-${i}`} className="text-sm">
                  <span className="font-semibold">{e.before?.require_mfa ? t('mfa_global.on') : t('mfa_global.off')} → {e.after?.require_mfa ? t('mfa_global.on') : t('mfa_global.off')}</span>
                  {' · '}{e.actor?.display_name ?? ''}{' · '}{fmtDateTime(e.at, ar ? 'ar' : 'en')}
                  {e.reason ? <span className="block text-xs text-mute">{t('mfa.reason_is', { reason: e.reason })}</span> : null}
                </li>
              ))}
            </ul>
          )}
      </div>
    </section>
  );
}
