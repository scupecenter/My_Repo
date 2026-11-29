import { Radio } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePresenceSettings, useSetPresenceSettings } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Security > Presence (N-103; migration 0903, contract 0.15.903). The shared-presence door: while enabled, a
 * person who opted in on their Profile shows their online/idle status (nothing else: no location, no IP, no screen) to the
 * holders of the listed roles. Off with no roles by default. A System Admin changes the door with a reason and a step-up
 * (audited presence_settings_update). The person's own choice lives on the Profile page and is never set here.
 */
export function PresenceSettingsPage() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = usePresenceSettings(), set = useSetPresenceSettings();
  const [draft, setDraft] = useState<{ enabled: boolean; roles: string[] } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="presence-loading" />;
  const cur = q.data;
  const v = draft ?? { enabled: cur.enabled, roles: cur.visible_to_roles };
  const dirty = draft !== null && (v.enabled !== cur.enabled || JSON.stringify([...v.roles].sort()) !== JSON.stringify([...cur.visible_to_roles].sort()));
  const toggle = (code: string) => setDraft({ ...v, roles: v.roles.includes(code) ? v.roles.filter((x) => x !== code) : [...v.roles, code] });
  const save = (reason: string, done?: (ok: boolean) => void) => {
    set.mutate({ version: cur.version, enabled: v.enabled, visible_to_roles: [...v.roles].sort(), reason },
      { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); done?.(true); }, onError: () => done?.(false) });
  };
  const ar = i18n.language === 'ar';
  return (
    <section className="card space-y-4 p-4" data-testid="page-presence">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Radio size={16} aria-hidden />{t('presence.title')}</h2>
        <p className="text-sm text-mute">{t('presence.note')}</p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="presence-enabled" checked={v.enabled} onChange={(e) => setDraft({ ...v, enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('presence.enabled')}</span><span className="block text-xs text-mute">{t('presence.enabled_note')}</span></span>
      </label>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t('presence.roles')}</legend>
        <p className="text-xs text-mute">{t('presence.roles_note')}</p>
        {cur.known_roles.map((r) => (
          <label key={r.code} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`presence-role-${r.code}`} checked={v.roles.includes(r.code)} onChange={() => toggle(r.code)} />
            <span>{ar ? r.name_ar : r.name_en}<span className="ms-1 text-xs text-mute" dir="ltr">{r.code}</span></span>
          </label>
        ))}
      </fieldset>
      <p className="text-xs text-mute" data-testid="presence-updated">
        {cur.updated_by && cur.updated_at ? t('training.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('presence.never')}
      </p>
      <button className="btn btn-accent" data-testid="presence-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('presence.title')} onSave={(reason) => new Promise<boolean>((res) => save(reason, res))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="presence-dialog" title={t('presence.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => save(reason)}>
          <p className="text-sm text-mute" data-testid="presence-confirm">{t(v.enabled ? 'presence.confirm_on' : 'presence.confirm_off', { count: v.roles.length })}</p>
        </FormDialog>
      )}
    </section>
  );
}
