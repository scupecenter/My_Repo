import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useReportSources } from '@/api/reportLibrary';
import { useReportsSettings, useSaveReportsSettings, type ReportsConfig } from '@/api/reportsSettings';

const FORMATS = ['csv', 'pdf', 'email'] as const;

/**
 * Settings > Data > Reports (migration 0897, items #677, #837). The full Reports settings: logo and headers, per-role
 * formats, row limit, hidden reports, delivery-log and snapshot retention, default recipients per team, default send
 * format, mail language, scope-aware PMO settings and certified sources. System Admin (or an all-regions admin.settings
 * delegate) only; every save carries a reason and is audited with before and after.
 */
export function ReportsSettingsScreen() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useReportsSettings();
  const sources = useReportSources();
  const save = useSaveReportsSettings();
  const [f, setF] = useState<ReportsConfig | null>(null);
  const [reason, setReason] = useState('');
  const ar = i18n.language.startsWith('ar');
  useEffect(() => { if (q.data && !f) setF(q.data.config); }, [q.data, f]);
  if (!q.data || !f) return <section className="card p-4" data-testid="page-reports-settings"><QueryFallback queries={[q]} testid="reports-settings-loading" /></section>;
  const cfg = f;
  const set = (patch: Partial<ReportsConfig>) => setF({ ...cfg, ...patch });
  const setScope = (patch: Partial<ReportsConfig['scope']>) => setF({ ...cfg, scope: { ...cfg.scope, ...patch } });
  const toggleHidden = (key: string) => set({ hidden: cfg.hidden.includes(key) ? cfg.hidden.filter((k) => k !== key) : [...cfg.hidden, key] });
  const toggleCertified = (key: string) => set({ certified_sources: cfg.certified_sources.includes(key) ? cfg.certified_sources.filter((k) => k !== key) : [...cfg.certified_sources, key] });
  const formatRows = Object.entries(cfg.formats);
  const setFormats = (role: string, list: string[]) => {
    const next = { ...cfg.formats };
    if (list.length) next[role] = list; else delete next[role];
    set({ formats: next });
  };
  const submit = () => {
    const { ...patch } = cfg;
    save.mutate({ version: q.data.version, reason: reason.trim(), patch }, { onSuccess: () => { setReason(''); toast(t('reportsSettings.saved')); } });
  };
  const nameOf = (s: { name_en: string; name_ar: string | null }) => (ar && s.name_ar ? s.name_ar : s.name_en);
  return (
    <section className="card space-y-4 p-4" data-testid="page-reports-settings">
      <h2 className="font-bold">{t('reportsSettings.title')}</h2>
      <p className="text-sm text-mute">{t('reportsSettings.note')}</p>
      {!q.data.can_edit && <p className="rounded bg-waitBg p-2 text-sm text-waitInk" data-testid="reports-settings-readonly">{t('reportsSettings.readonly')}</p>}
      <div className="grid gap-4 md:grid-cols-2">
        <fieldset className="space-y-2 rounded border border-line p-3 text-sm">
          <legend className="font-semibold">{t('reportsSettings.identity')}</legend>
          <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.logo} onChange={(e) => set({ logo: e.target.checked })} data-testid="reports-settings-logo" />{t('reportsSettings.logo')}</label>
          <label className="block">{t('reportsSettings.header_en')}<input className="input mt-1 w-full" maxLength={120} value={cfg.header_en} onChange={(e) => set({ header_en: e.target.value })} data-testid="reports-settings-header-en" /></label>
          <label className="block">{t('reportsSettings.header_ar')}<input className="input mt-1 w-full" maxLength={120} value={cfg.header_ar} onChange={(e) => set({ header_ar: e.target.value })} data-testid="reports-settings-header-ar" /></label>
          <label className="block">{t('reportsSettings.row_limit')}<input className="input mt-1 w-32" type="number" min={100} max={5000} value={cfg.row_limit} onChange={(e) => set({ row_limit: Number(e.target.value) })} data-testid="reports-settings-row-limit" /></label>
          <label className="block">{t('reportsSettings.default_format')}
            <select className="input mt-1 w-full" value={cfg.default_format} onChange={(e) => set({ default_format: e.target.value as ReportsConfig['default_format'] })} data-testid="reports-settings-format">
              <option value="pdf">PDF</option><option value="xlsx">Spreadsheet (xlsx)</option><option value="csv">CSV</option>
            </select>
          </label>
          <label className="block">{t('reportsSettings.mail_language')}
            <select className="input mt-1 w-full" value={cfg.mail_language} onChange={(e) => set({ mail_language: e.target.value as ReportsConfig['mail_language'] })} data-testid="reports-settings-language">
              <option value="recipient">{t('reportsSettings.language_recipient')}</option><option value="ar">العربية</option><option value="en">English</option>
            </select>
          </label>
        </fieldset>
        <fieldset className="space-y-2 rounded border border-line p-3 text-sm">
          <legend className="font-semibold">{t('reportsSettings.retention')}</legend>
          <label className="block">{t('reportsSettings.retention_days')}<input className="input mt-1 w-32" type="number" min={30} max={3650} value={cfg.retention_days} onChange={(e) => set({ retention_days: Number(e.target.value) })} data-testid="reports-settings-retention" /></label>
          <label className="block">{t('reportsSettings.snapshot_retention_days')}<input className="input mt-1 w-32" type="number" min={7} max={3650} value={cfg.snapshot_retention_days} onChange={(e) => set({ snapshot_retention_days: Number(e.target.value) })} data-testid="reports-settings-snapshot-retention" /></label>
          <label className="block">{t('reportsSettings.default_recipients')}
            <input className="input mt-1 w-full" value={Object.entries(cfg.default_recipients_per_team).map(([team, ids]) => `${team}:${ids.join(',')}`).join(' | ')} placeholder={t('reportsSettings.recipients_hint')}
              onChange={(e) => {
                const next: Record<string, string[]> = {};
                for (const part of e.target.value.split('|')) {
                  const [team, ids] = part.split(':');
                  if (team?.trim()) next[team.trim()] = (ids ?? '').split(',').map((s) => s.trim()).filter(Boolean);
                }
                set({ default_recipients_per_team: next });
              }} data-testid="reports-settings-recipients" />
          </label>
        </fieldset>
        <fieldset className="space-y-2 rounded border border-line p-3 text-sm">
          <legend className="font-semibold">{t('reportsSettings.formats')}</legend>
          {formatRows.length === 0 && <p className="text-mute">{t('reportsSettings.formats_none')}</p>}
          {formatRows.map(([role, list]) => (
            <div key={role} className="flex flex-wrap items-center gap-2" data-testid={`reports-settings-format-${role}`}>
              <span className="min-w-24 font-semibold">{role}</span>
              {FORMATS.map((fmt) => (
                <label key={fmt} className="flex items-center gap-1"><input type="checkbox" checked={list.includes(fmt)} onChange={(e) => setFormats(role, e.target.checked ? [...list, fmt] : list.filter((x) => x !== fmt))} data-testid={`reports-settings-format-${role}-${fmt}`} />{fmt}</label>
              ))}
              <button type="button" className="btn px-2" onClick={() => setFormats(role, [])} data-testid={`reports-settings-format-remove-${role}`}>{t('common.remove')}</button>
            </div>
          ))}
          <AddFormatRow onAdd={(role) => setFormats(role, ['pdf'])} />
        </fieldset>
        <fieldset className="space-y-2 rounded border border-line p-3 text-sm">
          <legend className="font-semibold">{t('reportsSettings.scope')}</legend>
          <label className="block">{t('reportsSettings.portfolio_key')}<input className="input mt-1 w-full" maxLength={40} value={cfg.scope.portfolio_key ?? ''} onChange={(e) => setScope({ portfolio_key: e.target.value || undefined })} data-testid="reports-settings-portfolio" /></label>
          <label className="block">{t('reportsSettings.project_key')}<input className="input mt-1 w-full" maxLength={40} value={cfg.scope.project_key ?? ''} onChange={(e) => setScope({ project_key: e.target.value || undefined })} data-testid="reports-settings-project" /></label>
          <label className="block">{t('reportsSettings.spi_low')}<input className="input mt-1 w-32" type="number" min={0} max={2} step={0.05} value={cfg.scope.evm_thresholds.spi_low} onChange={(e) => setScope({ evm_thresholds: { ...cfg.scope.evm_thresholds, spi_low: Number(e.target.value) } })} data-testid="reports-settings-spi" /></label>
          <label className="block">{t('reportsSettings.cpi_low')}<input className="input mt-1 w-32" type="number" min={0} max={2} step={0.05} value={cfg.scope.evm_thresholds.cpi_low} onChange={(e) => setScope({ evm_thresholds: { ...cfg.scope.evm_thresholds, cpi_low: Number(e.target.value) } })} data-testid="reports-settings-cpi" /></label>
          <label className="block">{t('reportsSettings.health_green')}<input className="input mt-1 w-32" type="number" min={1} max={100} value={cfg.scope.health_bands.green} onChange={(e) => setScope({ health_bands: { ...cfg.scope.health_bands, green: Number(e.target.value) } })} data-testid="reports-settings-green" /></label>
          <label className="block">{t('reportsSettings.health_amber')}<input className="input mt-1 w-32" type="number" min={0} max={99} value={cfg.scope.health_bands.amber} onChange={(e) => setScope({ health_bands: { ...cfg.scope.health_bands, amber: Number(e.target.value) } })} data-testid="reports-settings-amber" /></label>
        </fieldset>
      </div>
      <fieldset className="space-y-2 rounded border border-line p-3 text-sm">
        <legend className="font-semibold">{t('reportsSettings.sources')}</legend>
        {sources.data ? (
          <ul className="max-h-64 space-y-1 overflow-auto" data-testid="reports-settings-sources">
            {sources.data.map((s) => (
              <li key={s.key} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">{nameOf(s)}{s.kind === 'pmo' && <span className="ms-1 text-mute">({t('reportLibrary.pmo')})</span>}{!s.available && <span className="ms-1 text-warn">({t('reportLibrary.not_available')}: {s.dependency})</span>}</span>
                <label className="flex items-center gap-1"><input type="checkbox" checked={cfg.certified_sources.includes(s.key)} onChange={() => toggleCertified(s.key)} data-testid={`reports-settings-certified-${s.key}`} />{t('reportsSettings.certified')}</label>
                <label className="flex items-center gap-1"><input type="checkbox" checked={cfg.hidden.includes(s.key)} onChange={() => toggleHidden(s.key)} data-testid={`reports-settings-hidden-${s.key}`} />{t('reportsSettings.hidden')}</label>
              </li>
            ))}
          </ul>
        ) : <QueryFallback queries={[sources]} testid="reports-settings-sources-loading" />}
      </fieldset>
      {q.data.can_edit && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <input className="input flex-1" maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('reportsSettings.reason')} aria-label={t('reportsSettings.reason')} data-testid="reports-settings-reason" />
          <button type="button" className="btn btn-primary" disabled={reason.trim().length < 3 || save.isPending} onClick={submit} data-testid="reports-settings-save">{t('common.save')}</button>
          {save.error && <span className="text-bad" data-testid="reports-settings-error">{errText(save.error, t)}</span>}
        </div>
      )}
      {q.data.updated_by && <p className="text-xs text-mute" data-testid="reports-settings-updated">{t('reportsSettings.updated', { name: q.data.updated_by.display_name, at: q.data.updated_at ? new Date(q.data.updated_at).toLocaleString() : '' })}</p>}
    </section>
  );
}

function AddFormatRow({ onAdd }: { onAdd: (role: string) => void }) {
  const { t } = useTranslation();
  const [role, setRole] = useState('');
  return (
    <div className="flex items-center gap-2">
      <input className="input" maxLength={60} value={role} onChange={(e) => setRole(e.target.value)} placeholder={t('reportsSettings.role_hint')} aria-label={t('reportsSettings.role_hint')} data-testid="reports-settings-role" />
      <button type="button" className="btn" disabled={!role.trim()} onClick={() => { onAdd(role.trim()); setRole(''); }} data-testid="reports-settings-role-add">{t('reportsSettings.role_add')}</button>
    </div>
  );
}
