import { Globe } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConnectExternalChannels } from '@/api/types';
import { useConnectExternalSettings, useSetConnectExternalSettings } from '@/api/msg';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Connect > External channels (migration 8078, contract 0.15.9879; design docs/spec/connect-external-channel.md).
 * OFF by default: while off, no channel can be opened as external and every external door refuses. Every option of the
 * shape is editable here; a change takes a reason and a step-up and is audited (who, when, old and new value).
 * Read-only without the admin.settings right.
 */
export function ConnectExternalSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useConnectExternalSettings(), set = useSetConnectExternalSettings();
  const [draft, setDraft] = useState<ConnectExternalChannels | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="ext-set-loading" />;
  const cur = q.data;
  const base: ConnectExternalChannels = {
    enabled: cur.enabled, allowed_inviter_roles: cur.allowed_inviter_roles ?? ['channel_admin'], guest_session_days: cur.guest_session_days,
    email_bridge: cur.email_bridge, digest_frequency: cur.digest_frequency, max_guests_per_channel: cur.max_guests_per_channel,
  };
  const v = draft ?? base;
  /** The door's default inviter is channel_admin (migration 8078); the generated type leaves the field optional. */
  const roles = v.allowed_inviter_roles ?? ['channel_admin'];
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<ConnectExternalChannels>) => setDraft({ ...v, ...p });
  const toggleRole = (r: 'channel_admin' | 'system_admin') =>
    patch({ allowed_inviter_roles: roles.includes(r) ? roles.filter((x) => x !== r) : [...roles, r] });
  return (
    <section className="card space-y-4 p-4" data-testid="page-connect-external-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Globe size={16} aria-hidden />{t('ext_set.title')}</h2>
        <p className="text-sm text-mute">{t('ext_set.note')}</p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="ext-set-enabled" disabled={ro} checked={!!v.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('ext_set.enabled')}</span><span className="block text-xs text-mute">{t('ext_set.enabled_note')}</span></span>
      </label>
      <fieldset className="space-y-3 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('ext_set.options')}</legend>
        <div>
          <span className="text-sm">{t('ext_set.inviters')}</span>
          <label className="mt-1 flex items-center gap-2 text-sm"><input type="checkbox" data-testid="ext-set-inviter-channel-admin" checked={roles.includes('channel_admin')} onChange={() => toggleRole('channel_admin')} />{t('ext_set.inviter_channel_admin')}</label>
          <label className="mt-1 flex items-center gap-2 text-sm"><input type="checkbox" data-testid="ext-set-inviter-system-admin" checked={roles.includes('system_admin')} onChange={() => toggleRole('system_admin')} />{t('ext_set.inviter_system_admin')}</label>
        </div>
        <label className="flex items-center gap-2 text-sm">{t('ext_set.session_days')}
          <input type="number" min={1} max={365} className="input w-28" data-testid="ext-set-session-days" value={v.guest_session_days ?? 30}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 1) patch({ guest_session_days: Math.min(365, Math.floor(n)) }); }} />
          <span className="text-xs text-mute">{t('ext_set.session_days_note')}</span></label>
        <label className="flex items-center gap-2 text-sm">{t('ext_set.max_guests')}
          <input type="number" min={1} max={500} className="input w-28" data-testid="ext-set-max-guests" value={v.max_guests_per_channel ?? 50}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 1) patch({ max_guests_per_channel: Math.min(500, Math.floor(n)) }); }} />
          <span className="text-xs text-mute">{t('ext_set.max_guests_note')}</span></label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" data-testid="ext-set-bridge" checked={!!v.email_bridge} onChange={(e) => patch({ email_bridge: e.target.checked })} />
          <span><span className="font-semibold">{t('ext_set.bridge')}</span><span className="block text-xs text-mute">{t('ext_set.bridge_note')}</span></span>
        </label>
        <label className="flex items-center gap-2 text-sm">{t('ext_set.digest')}
          <select className="input w-36" data-testid="ext-set-digest" value={v.digest_frequency ?? 'hourly'} disabled={!v.email_bridge}
            onChange={(e) => patch({ digest_frequency: e.target.value as ConnectExternalChannels['digest_frequency'] })}>
            <option value="immediate">{t('ext_set.digest_immediate')}</option>
            <option value="hourly">{t('ext_set.digest_hourly')}</option>
            <option value="daily">{t('ext_set.digest_daily')}</option>
          </select>
          <span className="text-xs text-mute">{t('ext_set.digest_note')}</span></label>
      </fieldset>
      <p className="text-xs text-mute" data-testid="ext-set-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="ext-set-readonly">{t('threads.readonly')}</p>
        : <button className="btn btn-accent" data-testid="ext-set-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('ext_set.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ext-set-dialog" title={t('ext_set.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="ext-set-confirm">{t('ext_set.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
