import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useMyProfile, useUpdateMyProfile } from '@/api/profile';
import { useSettingsSystem, useSaveSettingsSystem, type SettingsSystemNotify } from '@/api/settingsSystem';
import { useNeverSaved } from '@/api/settingsDefaults';
import { useAuditLog, EMPTY_FILTER } from '@/api/logs';
import { useSettingsPrefs, BANNER_PREFIX, STARS_DRAFT_KEY } from '@/lib/settingsPrefs';
import { APPEARANCE_DEFAULTS } from '@/lib/appearance';
import { discardDraft } from '@/api/views';
import { ScopedValue } from '@/components/ScopedValue';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { auditRowsToCsv, auditRowsToJson, downloadTextFile, pmoAuditRows } from '@/lib/auditExport';
import { FieldErr } from './Calendar';

/** The sensitive categories a sensitive-change notice covers (migration 10182, contract 0.15.10182). */
const SENSITIVE_CATEGORIES = ['security', 'identity', 'mail-policy', 'retention', 'pmo'] as const;

const PREF_ROWS = [
  { key: 'settings_default_page', options: ['start', 'all', 'last'] },
  { key: 'settings_show_goals', options: ['on', 'off'] },
  { key: 'settings_show_changed_by_others', options: ['on', 'off'] },
  { key: 'settings_show_changed_dots', options: ['on', 'off'] },
  { key: 'settings_show_defaults', options: ['on', 'off'] },
  { key: 'settings_search_shortcut', options: ['on', 'off'] },
] as const;

type PrefKey = (typeof PREF_ROWS)[number]['key'];

/**
 * Administration > Settings > Data > System (migration 10182): the settings of the Settings themselves.
 * Card 1: your own behaviour (the six personal preferences, saved at once on your profile). Card 2: the
 * sensitive-change notification (admin only: on or off, the channel, the sensitive list). Card 3: re-show the
 * dismissed banners and clear the starred sections (each with confirmation). Card 4: the audit retention link
 * with the warning that the Audit Log is kept 10 years and is never purged. Card 5: the PMO settings audit
 * export (the PMO changes, as JSON or CSV, for the evidence packs).
 */
export function SettingsSystem() {
  const { t } = useTranslation();
  const toast = useToast();
  const profile = useMyProfile();
  const profileSave = useUpdateMyProfile();
  const system = useSettingsSystem();
  const systemSave = useSaveSettingsSystem();
  const prefs = useSettingsPrefs();
  const [sys, setSys] = useState<SettingsSystemNotify | null>(null);
  const [sysOpen, setSysOpen] = useState(false);
  const [bannersOpen, setBannersOpen] = useState(false);
  const [starsOpen, setStarsOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [actor, setActor] = useState('');
  const neverSaved = useNeverSaved('settings.system');
  const audit = useAuditLog({ ...EMPTY_FILTER, entity_type: 'setting', from, to });
  const errs = fieldErrors(systemSave.error);
  if (profile.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="settings-system-error">{errText(profile.error, t)}</p>;
  if (!profile.data) return <QueryFallback queries={[profile]} />;
  const ui = profile.data.ui_prefs ?? {};
  const savePref = (key: PrefKey, value: string) =>
    profileSave.mutate({ version: profile.data!.version, patch: { ui_prefs: { [key]: value } } }, { onSuccess: () => toast(t('settings.audited')) });
  const sysVal: SettingsSystemNotify = sys ?? system.data?.notify ?? { enabled: false, channel: 'in_app', sensitive: [...SENSITIVE_CATEGORIES] };
  const sysDirty = sys !== null;
  const today = new Date().toISOString().slice(0, 10);
  const pmoRows = pmoAuditRows(audit.items).filter((r) => !actor.trim() || (r.actor?.display_name ?? '').toLowerCase().includes(actor.trim().toLowerCase()));
  return (
    <div className="space-y-4" data-testid="page-settings-system">
      <section className="card space-y-4 p-4">
        <div>
          <h2 className="font-bold">{t('settingsSystem.mine_title')}</h2>
          <p className="text-sm text-mute">{t('settingsSystem.mine_note')}</p>
        </div>
        {profileSave.isError && <p role="alert" className="text-lateInk">{errText(profileSave.error, t)}</p>}
        {PREF_ROWS.map((row) => {
          const cur = (ui as Record<string, string>)[row.key] ?? (APPEARANCE_DEFAULTS as Record<string, string>)[row.key];
          const def = (APPEARANCE_DEFAULTS as Record<string, string>)[row.key];
          return (
            <div key={row.key} className="flex flex-wrap items-center gap-2">
              <label className="min-w-56 flex-1 text-sm font-semibold" htmlFor={`sys-pref-${row.key}`}>{t(`settingsSystem.pref_${row.key}`)}</label>
              <select id={`sys-pref-${row.key}`} className="input w-auto" data-testid={`sys-pref-${row.key}`} value={cur}
                onChange={(e) => savePref(row.key, e.target.value)}>
                {row.options.map((o) => <option key={o} value={o}>{t(`settingsSystem.opt_${row.key}_${o}`)}</option>)}
              </select>
              {prefs.showDefaults && <span className="text-sm text-mute">{t('settingsSystem.default_is', { value: t(`settingsSystem.opt_${row.key}_${def}`) })}</span>}
              {(row.key === 'settings_show_goals' || row.key === 'settings_show_changed_by_others') && <span className="w-full text-sm text-mute">{t('settingsSystem.start_page_note')}</span>}
            </div>
          );
        })}
      </section>

      {system.data && (
        <section className="card space-y-4 p-4">
          <div>
            <h2 className="font-bold">{t('settingsSystem.notify_title')}</h2>
            <p className="text-sm text-mute">{t('settingsSystem.notify_note')}</p>
          </div>
          {neverSaved && <p className="text-sm text-mute" data-testid="settings-system-never-saved">{t('settingsSystem.never_saved')}</p>}
          <ScopedValue settingKey="settings.system" />
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" data-testid="sys-notify-enabled" checked={sysVal.enabled} onChange={(e) => setSys({ ...sysVal, enabled: e.target.checked })} />
            {t('settingsSystem.notify_enabled')}
            {prefs.showDefaults && <span className="font-normal text-mute">{t('settingsSystem.default_is', { value: t('settingsSystem.off') })}</span>}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-sm font-semibold" htmlFor="sys-notify-channel">{t('settingsSystem.notify_channel')}</label>
            <select id="sys-notify-channel" className="input w-auto" data-testid="sys-notify-channel" value={sysVal.channel} disabled={!sysVal.enabled}
              onChange={(e) => setSys({ ...sysVal, channel: e.target.value as SettingsSystemNotify['channel'] })}>
              <option value="in_app">{t('settingsSystem.channel_in_app')}</option>
              <option value="email">{t('settingsSystem.channel_email')}</option>
            </select>
            {prefs.showDefaults && <span className="text-sm text-mute">{t('settingsSystem.default_is', { value: t('settingsSystem.channel_in_app') })}</span>}
          </div>
          <fieldset>
            <legend className="text-sm font-semibold">{t('settingsSystem.notify_sensitive')}</legend>
            {prefs.showDefaults && <p className="text-sm text-mute">{t('settingsSystem.sensitive_default')}</p>}
            <div className="mt-1 flex flex-wrap gap-2">
              {SENSITIVE_CATEGORIES.map((c) => (
                <label key={c} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" data-testid={`sys-sensitive-${c}`} disabled={!sysVal.enabled}
                    checked={sysVal.sensitive.includes(c)}
                    onChange={(e) => setSys({ ...sysVal, sensitive: e.target.checked ? [...sysVal.sensitive, c] : sysVal.sensitive.filter((x) => x !== c) })} />
                  {t(`settingsSystem.sensitive_${c}`)}
                </label>
              ))}
            </div>
          </fieldset>
          <FieldErr errs={errs} path="/notify" />
          <button type="button" className="btn" data-testid="sys-notify-save" disabled={!sysDirty || systemSave.isPending} onClick={() => { systemSave.reset(); setSysOpen(true); }}>
            {t('settingsSystem.save')}
          </button>
          {sysOpen && (
            <FormDialog open onClose={() => setSysOpen(false)} testid="settings-system-dialog" danger title={t('settingsSystem.notify_title')} busy={systemSave.isPending}
              error={systemSave.isError ? errText(systemSave.error, t) : null}
              onSubmit={(reason) => systemSave.mutate({ notify: sysVal, reason, version: system.data!.version }, { onSuccess: () => { toast(t('settings.audited')); setSys(null); setSysOpen(false); } })}>
              <p className="text-sm text-mute">{t('settingsSystem.notify_confirm')}</p>
            </FormDialog>
          )}
        </section>
      )}
      {system.isError && <p className="text-sm text-mute" data-testid="settings-system-admin-only">{t('settingsSystem.admin_only')}</p>}

      <section className="card space-y-4 p-4">
        <div>
          <h2 className="font-bold">{t('settingsSystem.reset_title')}</h2>
          <p className="text-sm text-mute">{t('settingsSystem.reset_note')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" data-testid="sys-reshow-banners" onClick={() => setBannersOpen(true)}>{t('settingsSystem.reshow_banners')}</button>
          <button type="button" className="btn" data-testid="sys-clear-stars" onClick={() => setStarsOpen(true)}>{t('settingsSystem.clear_stars')}</button>
        </div>
        {bannersOpen && (
          <FormDialog open onClose={() => setBannersOpen(false)} testid="settings-system-banners-dialog" danger title={t('settingsSystem.reshow_banners')} busy={false}
            error={null}
            onSubmit={() => {
              for (const k of Object.keys(localStorage)) if (k.startsWith(BANNER_PREFIX)) localStorage.removeItem(k);
              toast(t('settingsSystem.banners_done'));
              setBannersOpen(false);
            }}>
            <p className="text-sm text-mute">{t('settingsSystem.banners_confirm')}</p>
          </FormDialog>
        )}
        {starsOpen && (
          <FormDialog open onClose={() => setStarsOpen(false)} testid="settings-system-stars-dialog" danger title={t('settingsSystem.clear_stars')} busy={false}
            error={null}
            onSubmit={async () => {
              await discardDraft(STARS_DRAFT_KEY);
              toast(t('settingsSystem.stars_done'));
              setStarsOpen(false);
            }}>
            <p className="text-sm text-mute">{t('settingsSystem.stars_confirm')}</p>
          </FormDialog>
        )}
      </section>

      <section className="card space-y-4 p-4">
        <div>
          <h2 className="font-bold">{t('settingsSystem.retention_title')}</h2>
          <p className="text-sm text-mute">{t('settingsSystem.retention_note')}</p>
          <p className="mt-1 text-sm text-mute">{t('settingsSystem.retention_warn')}</p>
          <Link to="/admin/settings/security/retention" className="btn mt-2 px-2 py-1 text-xs" data-testid="sys-retention-open">{t('settingsSystem.retention_open')}</Link>
        </div>
      </section>

      <section className="card space-y-4 p-4">
        <div>
          <h2 className="font-bold">{t('settingsSystem.export_title')}</h2>
          <p className="text-sm text-mute">{t('settingsSystem.export_note')}</p>
        </div>
        {audit.isError && <p role="alert" className="text-lateInk">{errText(audit.error, t)}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm" htmlFor="sys-export-from">{t('settingsSystem.export_from')}</label>
          <input id="sys-export-from" type="date" className="input w-auto" data-testid="sys-export-from" value={from} onChange={(e) => setFrom(e.target.value)} />
          <label className="text-sm" htmlFor="sys-export-to">{t('settingsSystem.export_to')}</label>
          <input id="sys-export-to" type="date" className="input w-auto" data-testid="sys-export-to" value={to} onChange={(e) => setTo(e.target.value)} />
          <label className="text-sm" htmlFor="sys-export-actor">{t('settingsSystem.export_actor')}</label>
          <input id="sys-export-actor" type="search" className="input w-auto" data-testid="sys-export-actor" value={actor} onChange={(e) => setActor(e.target.value)} placeholder={t('settingsSystem.export_actor_ph')} />
        </div>
        <p className="text-sm text-mute" data-testid="sys-export-count">{t('settingsSystem.export_count', { pmo: pmoRows.length, loaded: audit.items.length })}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn" data-testid="sys-export-more" disabled={!audit.hasNextPage || audit.isFetchingNextPage} onClick={() => void audit.fetchNextPage()}>{t('settingsSystem.export_more')}</button>
          <button type="button" className="btn" data-testid="sys-export-json" disabled={pmoRows.length === 0} onClick={() => downloadTextFile(`pmo-settings-audit-${today}.json`, auditRowsToJson(pmoRows), 'application/json')}>{t('settingsSystem.export_json')}</button>
          <button type="button" className="btn" data-testid="sys-export-csv" disabled={pmoRows.length === 0} onClick={() => downloadTextFile(`pmo-settings-audit-${today}.csv`, auditRowsToCsv(pmoRows), 'text/csv')}>{t('settingsSystem.export_csv')}</button>
        </div>
      </section>
    </div>
  );
}
