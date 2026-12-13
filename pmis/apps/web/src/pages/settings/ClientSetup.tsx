import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useClientSetup, useSetClientBranding, useSetClientTrial, type ClientBrandingInput, type ClientTrialInput } from '@/api/clientSetup';
import { usePutUiLogo } from '@/api/settings';
import { API_BASE } from '@/api/client';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Client Setup (migration 10860): the one place for everything client-related at installation.
 * Client branding (the client fingerprint: name, logo, colours, surfaces) and the trial period. Both are admin
 * settings, off by default; the logo is the workspace logo of the identity, uploaded here or in Identity & themes.
 */
function Check({ testid, label, value, disabled, onChange }: { testid: string; label: string; value: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={testid} checked={value} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function Text({ testid, label, value, disabled, maxLength, onChange }: { testid: string; label: string; value: string; disabled?: boolean; maxLength?: number; onChange: (v: string) => void }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">{label}</span>
      <input className="input w-full" data-testid={testid} value={value} disabled={disabled} maxLength={maxLength} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

export function ClientBrandingSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useClientSetup(), set = useSetClientBranding(), putLogo = usePutUiLogo();
  const [draft, setDraft] = useState<ClientBrandingInput | null>(null);
  const [open, setOpen] = useState(false);
  const [logoOpen, setLogoOpen] = useState(false);
  const logoFile = useRef<File | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="client-branding-loading" />;
  const cur = q.data.branding;
  const { logo, updated_at, updated_by, version, ...curInput } = cur;
  const v = draft ?? curInput;
  const dirty = JSON.stringify(v) !== JSON.stringify(curInput);
  const valid = !v.enabled || v.client_name.trim().length >= 2;
  const patch = (p: Partial<ClientBrandingInput>) => setDraft({ ...v, ...p });
  const dis = !q.data.can_edit;
  return (
    <section className="card space-y-4 p-4" data-testid="client-branding">
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('clientSetup.branding_title')}
        onSave={async (reason) => { if (!valid) return false; await set.mutateAsync({ version, body: { ...v, reason } }); setDraft(null); return true; }} />
      <div>
        <h2 className="text-lg font-bold">{t('clientSetup.branding_title')}</h2>
        <p className="text-sm text-mute">{t('clientSetup.branding_note')}</p>
      </div>
      <Check testid="client-branding-enabled" label={t('clientSetup.branding_enabled')} value={v.enabled} disabled={dis} onChange={(x) => patch({ enabled: x })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Text testid="client-branding-name" label={t('clientSetup.client_name')} value={v.client_name} disabled={dis} maxLength={60} onChange={(x) => patch({ client_name: x })} />
        <Text testid="client-branding-short" label={t('clientSetup.short_name')} value={v.short_name} disabled={dis} maxLength={24} onChange={(x) => patch({ short_name: x })} />
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('clientSetup.primary_color')}</span>
          <span className="flex items-center gap-2">
            <input type="color" data-testid="client-branding-primary-picker" value={v.primary_color || '#12545c'} disabled={dis} onChange={(e) => patch({ primary_color: e.target.value })} />
            <input className="input w-32" data-testid="client-branding-primary" value={v.primary_color} disabled={dis} maxLength={7} placeholder="#12545c" onChange={(e) => patch({ primary_color: e.target.value })} />
          </span>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('clientSetup.accent_color')}</span>
          <span className="flex items-center gap-2">
            <input type="color" data-testid="client-branding-accent-picker" value={v.accent_color || '#12545c'} disabled={dis} onChange={(e) => patch({ accent_color: e.target.value })} />
            <input className="input w-32" data-testid="client-branding-accent" value={v.accent_color} disabled={dis} maxLength={7} placeholder="#12545c" onChange={(e) => patch({ accent_color: e.target.value })} />
          </span>
        </label>
        <Text testid="client-branding-footer" label={t('clientSetup.footer_text')} value={v.footer_text} disabled={dis} maxLength={200} onChange={(x) => patch({ footer_text: x })} />
        <Text testid="client-branding-support" label={t('clientSetup.support_email')} value={v.support_email} disabled={dis} maxLength={120} onChange={(x) => patch({ support_email: x })} />
        <Text testid="client-branding-website" label={t('clientSetup.website')} value={v.website} disabled={dis} maxLength={200} onChange={(x) => patch({ website: x })} />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">{t('clientSetup.surfaces')}</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <Check testid="client-branding-on-login" label={t('clientSetup.show_on_login')} value={v.show_on_login} disabled={dis} onChange={(x) => patch({ show_on_login: x })} />
          <Check testid="client-branding-in-app" label={t('clientSetup.show_in_app')} value={v.show_in_app} disabled={dis} onChange={(x) => patch({ show_in_app: x })} />
          <Check testid="client-branding-in-reports" label={t('clientSetup.show_in_reports')} value={v.show_in_reports} disabled={dis} onChange={(x) => patch({ show_in_reports: x })} />
          <Check testid="client-branding-in-emails" label={t('clientSetup.show_in_emails')} value={v.show_in_emails} disabled={dis} onChange={(x) => patch({ show_in_emails: x })} />
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3" data-testid="client-branding-logo">
        {logo?.enabled
          ? <img src={`${API_BASE}/ui/assets/logo?v=${logo.version}`} alt="" className="h-10 w-10 rounded-md object-contain" />
          : <span className="text-sm text-mute">{t('clientSetup.logo_none')}</span>}
        <span className="text-sm">{t('clientSetup.logo_note')}</span>
        {!dis && (
          <label className="btn cursor-pointer">
            {t('clientSetup.logo_upload')}
            <input type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" className="sr-only" data-testid="client-branding-logo-file"
              onChange={(e) => { logoFile.current = e.target.files?.[0] ?? null; if (logoFile.current) setLogoOpen(true); }} />
          </label>
        )}
        <Link className="btn" to="/admin/settings/identity">{t('clientSetup.logo_identity')}</Link>
      </div>
      <div aria-hidden className="overflow-hidden rounded-md border border-line" data-testid="client-branding-preview">
        <div className="flex items-center gap-2 px-3 py-2 font-bold" style={{ background: v.primary_color || undefined, color: v.primary_color ? '#fff' : undefined }}>
          {logo?.enabled && <img src={`${API_BASE}/ui/assets/logo?v=${logo.version}`} alt="" className="h-6 w-6 rounded object-contain" />}
          {v.client_name || t('clientSetup.preview_name')}
        </div>
        <div className="flex items-center gap-2 px-3 py-2 text-sm">
          <span className="rounded px-2 py-0.5 font-semibold" style={{ background: v.accent_color || undefined, color: v.accent_color ? '#fff' : undefined }}>{t('clientSetup.preview_action')}</span>
          <span className="text-mute">{v.footer_text}</span>
        </div>
      </div>
      {updated_at && <p className="text-xs text-mute">{t('clientSetup.updated', { when: fmtDateTime(updated_at, i18n.language), who: updated_by?.display_name ?? '' })}</p>}
      {!valid && <p className="text-xs text-lateInk" role="alert" data-testid="client-branding-invalid">{t('clientSetup.name_required')}</p>}
      {!dis && <button className="btn btn-accent" data-testid="client-branding-save" disabled={!dirty || !valid} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="client-branding-dialog" title={t('clientSetup.branding_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version, body: { ...v, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('clientSetup.branding_confirm')}</p>
        </FormDialog>
      )}
      {logoOpen && (
        <FormDialog open onClose={() => setLogoOpen(false)} testid="client-branding-logo-dialog" title={t('clientSetup.logo_upload')} busy={putLogo.isPending} error={putLogo.isError ? errText(putLogo.error, t) : null}
          onSubmit={(reason) => { if (logoFile.current) putLogo.mutate({ file: logoFile.current, reason, version: logo?.version ?? null }, { onSuccess: () => { toast(t('settings.audited')); setLogoOpen(false); } }); }}>
          <p className="text-sm text-mute">{t('clientSetup.logo_confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}

export function ClientTrialSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useClientSetup(), set = useSetClientTrial();
  const [draft, setDraft] = useState<ClientTrialInput | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="client-trial-loading" />;
  const cur = q.data.trial;
  const curInput: ClientTrialInput = {
    enabled: cur.enabled, duration_days: cur.duration_days, started_at: cur.started_at, demo_data: cur.demo_data,
    demo_seeded_at: cur.demo_seeded_at, show_banner: cur.show_banner, banner_text: cur.banner_text, warn_days: cur.warn_days,
    expiry_behaviour: cur.expiry_behaviour, visible_to: cur.visible_to,
  };
  const v = draft ?? curInput;
  const dirty = JSON.stringify(v) !== JSON.stringify(curInput);
  const patch = (p: Partial<ClientTrialInput>) => setDraft({ ...v, ...p });
  const dis = !q.data.can_edit;
  const num = (x: string, fallback: number) => { const n = Number(x); return Number.isFinite(n) ? Math.trunc(n) : fallback; };
  return (
    <section className="card space-y-4 p-4" data-testid="client-trial">
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('clientSetup.trial_title')}
        onSave={async (reason) => { await set.mutateAsync({ version: cur.version, body: { ...v, reason } }); setDraft(null); return true; }} />
      <div>
        <h2 className="text-lg font-bold">{t('clientSetup.trial_title')}</h2>
        <p className="text-sm text-mute">{t('clientSetup.trial_note')}</p>
      </div>
      <p className="text-sm" data-testid="client-trial-status">
        {t(`clientSetup.status_${cur.status}`)}
        {cur.ends_at && <> · {t('clientSetup.ends', { when: fmtDateTime(cur.ends_at, i18n.language) })}</>}
        {cur.days_remaining !== null && cur.status !== 'expired' && <> · {t('clientSetup.days_left', { days: cur.days_remaining })}</>}
      </p>
      <Check testid="client-trial-enabled" label={t('clientSetup.trial_enabled')} value={v.enabled} disabled={dis} onChange={(x) => patch({ enabled: x })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('clientSetup.duration_days')}</span>
          <input type="number" min={1} max={365} className="input w-full" data-testid="client-trial-duration" value={v.duration_days} disabled={dis}
            onChange={(e) => patch({ duration_days: num(e.target.value, v.duration_days) })} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('clientSetup.warn_days')}</span>
          <input type="number" min={0} max={90} className="input w-full" data-testid="client-trial-warn" value={v.warn_days} disabled={dis}
            onChange={(e) => patch({ warn_days: num(e.target.value, v.warn_days) })} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('clientSetup.demo_data')}</span>
          <select className="input w-full" data-testid="client-trial-demo" value={v.demo_data} disabled={dis} onChange={(e) => patch({ demo_data: e.target.value as ClientTrialInput['demo_data'] })}>
            <option value="none">{t('clientSetup.demo_none')}</option>
            <option value="sample">{t('clientSetup.demo_sample')}</option>
            <option value="full">{t('clientSetup.demo_full')}</option>
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('clientSetup.expiry_behaviour')}</span>
          <select className="input w-full" data-testid="client-trial-expiry" value={v.expiry_behaviour} disabled={dis} onChange={(e) => patch({ expiry_behaviour: e.target.value as ClientTrialInput['expiry_behaviour'] })}>
            <option value="notify_only">{t('clientSetup.expiry_notify_only')}</option>
            <option value="read_only">{t('clientSetup.expiry_read_only')}</option>
            <option value="block_signin">{t('clientSetup.expiry_block_signin')}</option>
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('clientSetup.visible_to')}</span>
          <select className="input w-full" data-testid="client-trial-visible" value={v.visible_to} disabled={dis} onChange={(e) => patch({ visible_to: e.target.value as ClientTrialInput['visible_to'] })}>
            <option value="all">{t('clientSetup.visible_all')}</option>
            <option value="admins">{t('clientSetup.visible_admins')}</option>
          </select>
        </label>
        <Text testid="client-trial-banner-text" label={t('clientSetup.banner_text')} value={v.banner_text} disabled={dis} maxLength={200} onChange={(x) => patch({ banner_text: x })} />
      </div>
      <Check testid="client-trial-show-banner" label={t('clientSetup.show_banner')} value={v.show_banner} disabled={dis} onChange={(x) => patch({ show_banner: x })} />
      <p className="text-xs text-mute">{t('clientSetup.demo_note')}</p>
      {cur.updated_at && <p className="text-xs text-mute">{t('clientSetup.updated', { when: fmtDateTime(cur.updated_at, i18n.language), who: cur.updated_by?.display_name ?? '' })}</p>}
      {!dis && <button className="btn btn-accent" data-testid="client-trial-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="client-trial-dialog" title={t('clientSetup.trial_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, body: { ...v, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('clientSetup.trial_confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
