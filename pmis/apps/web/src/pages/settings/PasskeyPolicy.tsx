import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDeletePasskeyPolicy, usePasskeyPolicy, useSetPasskeyPolicy } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

interface Draft { discoverable_enabled: boolean; stepup_signing_seconds: number; notify_on_revoke: boolean; notify_on_clone: boolean }

/**
 * Settings, Security, Passkeys: the passkey policy (trust item 22, migration 12522, setting
 * security.passkey_policy). Discoverable credentials, the fresh step-up window for high-assurance
 * signing, and the revoke/clone notices. User verification is always required and cannot be turned
 * off here. Deleting the setting restores the safe defaults (discoverable on, 120 seconds, notices on).
 */
export function PasskeyPolicy() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language === 'ar';
  const q = usePasskeyPolicy();
  const set = useSetPasskeyPolicy();
  const del = useDeletePasskeyPolicy();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const [openDelete, setOpenDelete] = useState(false);
  if (q.isError && (q.error as { status?: number }).status === 403) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="passkey-policy-loading" />;
  const cur = q.data;
  const v: Draft = draft ?? {
    discoverable_enabled: cur.discoverable_enabled,
    stepup_signing_seconds: cur.stepup_signing_seconds,
    notify_on_revoke: cur.notify_on_revoke,
    notify_on_clone: cur.notify_on_clone,
  };
  const dirty = v.discoverable_enabled !== cur.discoverable_enabled
    || v.stepup_signing_seconds !== cur.stepup_signing_seconds
    || v.notify_on_revoke !== cur.notify_on_revoke
    || v.notify_on_clone !== cur.notify_on_clone;
  const valid = Number.isInteger(v.stepup_signing_seconds) && v.stepup_signing_seconds >= 30 && v.stepup_signing_seconds <= 900;
  const check = (key: 'discoverable_enabled' | 'notify_on_revoke' | 'notify_on_clone', label: string, note: string, testid: string) => (
    <label aria-label={label} className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" data-testid={testid} checked={v[key]} disabled={!cur.can_edit}
        onChange={(e) => setDraft({ ...v, [key]: e.target.checked })} />
      <span><span className="font-semibold">{label}</span><span className="block text-xs text-mute">{note}</span></span>
    </label>
  );
  return (
    <section className="space-y-4 border-t pt-4" data-testid="passkey-policy">
      <div>
        <h3 className="font-bold">{t('passkeys.policy_title')}</h3>
        <p className="text-sm text-mute">{t('passkeys.policy_note')}</p>
      </div>
      {check('discoverable_enabled', t('passkeys.policy_discoverable'), t('passkeys.policy_discoverable_note'), 'passkey-policy-discoverable')}
      <p className="text-sm text-mute" data-testid="passkey-policy-uv">{t('passkeys.policy_uv')}</p>
      <label className="block text-sm">
        <span className="font-semibold">{t('passkeys.policy_seconds')}</span>
        <span className="block text-xs text-mute">{t('passkeys.policy_seconds_note')}</span>
        <input type="number" min={30} max={900} step={1} className="input mt-1 w-32" data-testid="passkey-policy-seconds"
          value={v.stepup_signing_seconds} disabled={!cur.can_edit}
          onChange={(e) => setDraft({ ...v, stepup_signing_seconds: Number(e.target.value) })} />
      </label>
      {check('notify_on_revoke', t('passkeys.policy_notify_revoke'), t('passkeys.policy_notify_revoke_note'), 'passkey-policy-notify-revoke')}
      {check('notify_on_clone', t('passkeys.policy_notify_clone'), t('passkeys.policy_notify_clone_note'), 'passkey-policy-notify-clone')}
      <div className="flex gap-2">
        <button className="btn btn-accent" data-testid="passkey-policy-save" disabled={!dirty || !valid || !cur.can_edit} onClick={() => setOpen(true)}>{t('passkeys.save')}</button>
        <button className="btn" data-testid="passkey-policy-delete" disabled={!cur.is_set || !cur.can_edit} onClick={() => setOpenDelete(true)}>{t('passkeys.policy_delete')}</button>
      </div>
      {!cur.is_set && <p className="text-xs text-mute" data-testid="passkey-policy-default">{t('passkeys.policy_default')}</p>}
      {cur.updated_at && <p className="text-xs text-mute" data-testid="passkey-policy-updated">{t('passkeys.updated', { name: (cur.updated_by as { display_name?: string } | null)?.display_name ?? '', when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') })}</p>}
      {cur.audit_trail.length > 0 && (
        <ul className="space-y-1 text-xs text-mute" data-testid="passkey-policy-trail">
          {cur.audit_trail.map((a, i) => (
            <li key={i}>{fmtDateTime(a.at, ar ? 'ar' : 'en')} — {(a.actor as { display_name?: string } | null)?.display_name ?? ''}{a.reason ? `: ${a.reason}` : ''}</li>
          ))}
        </ul>
      )}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="passkey-policy-dialog" title={t('passkeys.policy_title')} busy={set.isPending} error={set.isError ? errText(set.error as never, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('passkeys.policy_confirm')}</p>
        </FormDialog>
      )}
      {openDelete && (
        <FormDialog open onClose={() => setOpenDelete(false)} testid="passkey-policy-delete-dialog" title={t('passkeys.policy_delete')} busy={del.isPending} error={del.isError ? errText(del.error as never, t) : null}
          onSubmit={(reason) => del.mutate({ version: cur.version, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpenDelete(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('passkeys.policy_delete_confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
