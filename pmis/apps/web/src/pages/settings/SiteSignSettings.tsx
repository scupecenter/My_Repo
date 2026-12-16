import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useSaveSiteSignSetting, useSiteSignSetting, type SiteSignConfig } from '@/api/siteSign';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const SWITCHES = ['enabled', 'require_signature', 'require_photo', 'require_gps', 'allow_partial', 'allow_over_receipt', 'notify_discrepancy', 'notify_outside_geofence', 'packaging_required', 'boq_check', 'auto_claim', 'notify_claim'] as const;

/** Settings > Registers > Site Sign (ISDP-04, migration 12235): every switch of the signed site receipt (POD) - geofence
 * radius, signature/photo/GPS requirements, partial and over-receipt policy, discrepancy and outside-area notifications.
 * System Admin only; saving needs a reason and step-up. */
export function SiteSignSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSiteSignSetting(), save = useSaveSiteSignSetting();
  const [draft, setDraft] = useState<Partial<SiteSignConfig>>({});
  const [open, setOpen] = useState(false);
  if (q.isError && q.error instanceof ApiError && q.error.status === 403) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="site-sign-settings-loading" />;
  const cur = q.data;
  const val = <K extends keyof SiteSignConfig>(k: K): SiteSignConfig[K] => draft[k] ?? cur[k];
  const dirty = Object.keys(draft).some((k) => draft[k as keyof SiteSignConfig] !== cur[k as keyof SiteSignConfig]);
  return (
    <section className="card space-y-3 p-4" data-testid="page-site-sign-settings">
      <h2 className="font-bold">{t('siteSign.settings_title')}</h2>
      <p className="text-sm text-mute">{t('siteSign.settings_note')}</p>
      <p className="mono text-xs text-mute">{t('scopeMatch.version', { version: cur.version })}{dirty && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      {SWITCHES.map((k) => (
        <label key={k} className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid={`site-sign-set-${k}`} checked={Boolean(val(k))} onChange={(e) => setDraft({ ...draft, [k]: e.target.checked })} />
          {t(`siteSign.set_${k}`)}
        </label>
      ))}
      <label className="block text-sm font-semibold">{t('siteSign.set_geofence_radius_m')}
        <input type="number" min={50} max={5000} step={10} className="input mt-1 w-40 font-normal" data-testid="site-sign-set-radius"
          value={val('geofence_radius_m')} onChange={(e) => setDraft({ ...draft, geofence_radius_m: Number(e.target.value) })} /></label>
      <label className="block text-sm font-semibold">{t('siteSign.set_claim_due_days')}
        <input type="number" min={1} max={90} step={1} className="input mt-1 w-40 font-normal" data-testid="site-sign-set-claim-days"
          value={val('claim_due_days')} onChange={(e) => setDraft({ ...draft, claim_due_days: Number(e.target.value) })} /></label>
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('siteSign.settings_title')}
        onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: cur.version, reason, ...draft }, { onSuccess: () => { setDraft({}); res(true); }, onError: () => res(false) }))} />
      <button className="btn btn-accent" data-testid="site-sign-settings-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="site-sign-settings-dialog" title={t('siteSign.settings_title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: cur.version, reason, ...draft }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft({}); } })}>
          <p className="text-sm text-mute">{t('siteSign.settings_confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
