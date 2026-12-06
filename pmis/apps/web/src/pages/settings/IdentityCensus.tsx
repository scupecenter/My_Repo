import { Users } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useExportIdentityCensus, useIdentityCensus, useIdentityCensusSettings, useSetIdentityCensusSettings } from '@/api/settings';
import type { IdentityCensusSettings } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const KINDS = ['person', 'guest', 'break_glass', 'service_token', 'support_grant'] as const;
type Draft = Omit<IdentityCensusSettings, 'updated_at' | 'updated_by' | 'version' | 'can_edit'>;

/** Settings > Security > Identity census (migration 8036): unified identities, dormancy, permissions, audited export. */
export function IdentityCensusSettingsPage() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useIdentityCensusSettings();
  const set = useSetIdentityCensusSettings();
  const exporter = useExportIdentityCensus();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<'json' | 'csv' | null>(null);
  const [kind, setKind] = useState<string | null>(null);
  const [dormantOnly, setDormantOnly] = useState(false);
  const census = useIdentityCensus(q.data?.enabled === true, kind, dormantOnly);
  if (!q.data) return <QueryFallback queries={[q]} testid="idcensus-loading" />;
  const cur = q.data;
  const v: Draft = draft ?? {
    enabled: cur.enabled, export_enabled: cur.export_enabled, dormancy_days: cur.dormancy_days,
    include_guests: cur.include_guests, include_service_identities: cur.include_service_identities,
    include_support_grants: cur.include_support_grants, max_rows: cur.max_rows,
  };
  const dirty = JSON.stringify(v) !== JSON.stringify({
    enabled: cur.enabled, export_enabled: cur.export_enabled, dormancy_days: cur.dormancy_days,
    include_guests: cur.include_guests, include_service_identities: cur.include_service_identities,
    include_support_grants: cur.include_support_grants, max_rows: cur.max_rows,
  });
  const save = (reason: string, done?: (ok: boolean) => void) => {
    set.mutate({ version: cur.version, ...v, reason },
      { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); done?.(true); }, onError: () => done?.(false) });
  };
  const doExport = (reason: string) => {
    if (!exportFormat) return;
    exporter.mutate({ format: exportFormat, reason }, {
      onSuccess: (data) => {
        const text = exportFormat === 'json' ? JSON.stringify(data, null, 2)
          : ['kind,name,email,status,dormant,permission_count', ...data.identities.map((r) => [r.kind, r.name, r.email ?? '', r.status, String(r.dormant), String(r.permissions.permission_count)].map((x) => `"${String(x).replaceAll('"', '""')}"`).join(','))].join('\n');
        const url = URL.createObjectURL(new Blob([text], { type: exportFormat === 'json' ? 'application/json' : 'text/csv' }));
        const a = document.createElement('a'); a.href = url; a.download = `identity-census.${exportFormat}`; a.click();
        URL.revokeObjectURL(url); setExportFormat(null); toast(t('settings.audited'));
      },
    });
  };
  const ar = i18n.language === 'ar';
  const rows = census.data?.identities ?? [];
  const check = (key: keyof Draft, label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={`idcensus-${key}`} checked={Boolean(v[key])}
        onChange={(e) => setDraft({ ...v, [key]: e.target.checked })} />{label}
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="page-identity-census">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Users size={16} aria-hidden />{t('idcensus.title')}</h2>
        <p className="text-sm text-mute">{t('idcensus.note')}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {check('enabled', t('idcensus.enabled'))}
        {check('export_enabled', t('idcensus.export_enabled'))}
        {check('include_guests', t('idcensus.include_guests'))}
        {check('include_service_identities', t('idcensus.include_service_identities'))}
        {check('include_support_grants', t('idcensus.include_support_grants'))}
        <label className="text-sm font-semibold">{t('idcensus.dormancy_days')}
          <input className="input mt-1 w-full" type="number" min={7} max={365} data-testid="idcensus-dormancy_days" value={v.dormancy_days}
            onChange={(e) => setDraft({ ...v, dormancy_days: Number(e.target.value) })} />
        </label>
        <label className="text-sm font-semibold">{t('idcensus.max_rows')}
          <input className="input mt-1 w-full" type="number" min={50} max={5000} data-testid="idcensus-max_rows" value={v.max_rows}
            onChange={(e) => setDraft({ ...v, max_rows: Number(e.target.value) })} />
        </label>
      </div>
      <button className="btn btn-accent" data-testid="idcensus-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('idcensus.title')} onSave={(reason) => new Promise<boolean>((res) => save(reason, res))} />
      {open && <FormDialog open onClose={() => setOpen(false)} testid="idcensus-dialog" title={t('idcensus.title')} busy={set.isPending}
        error={set.isError ? errText(set.error, t) : null} onSubmit={(reason) => save(reason)}><p className="text-sm text-mute">{t('idcensus.note')}</p></FormDialog>}
      {cur.enabled && (
        <div className="space-y-3 border-t border-line pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <select className="input" data-testid="idcensus-kind" value={kind ?? ''} onChange={(e) => setKind(e.target.value || null)}>
              <option value="">{t('idcensus.all_kinds')}</option>
              {KINDS.map((k) => <option key={k} value={k}>{t(`idcensus.kind_${k}`)}</option>)}
            </select>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="idcensus-dormant-only" checked={dormantOnly} onChange={(e) => setDormantOnly(e.target.checked)} />
              {t('idcensus.dormant_only')}
            </label>
            {cur.export_enabled && <>
              <button className="btn" data-testid="idcensus-export-json" onClick={() => setExportFormat('json')}>{t('idcensus.export_json')}</button>
              <button className="btn" data-testid="idcensus-export-csv" onClick={() => setExportFormat('csv')}>{t('idcensus.export_csv')}</button>
            </>}
            {census.data && <span className="text-sm text-mute" data-testid="idcensus-total">{t('idcensus.total')}: {census.data.totals.filtered} / {census.data.totals.all}</span>}
          </div>
          {!census.data && <QueryFallback queries={[census]} testid="idcensus-rows-loading" />}
          {census.data && (rows.length === 0
            ? <p className="text-sm text-mute" data-testid="idcensus-empty">{t('idcensus.empty')}</p>
            : <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="idcensus-table">
                <thead><tr className="border-b border-line text-start text-xs text-mute">
                  <th className="px-2 py-1 text-start font-semibold">{t('idcensus.col_identity')}</th>
                  <th className="px-2 py-1 text-start font-semibold">{t('idcensus.col_kind')}</th>
                  <th className="px-2 py-1 text-start font-semibold">{t('idcensus.col_status')}</th>
                  <th className="px-2 py-1 text-start font-semibold">{t('idcensus.col_last_seen')}</th>
                  <th className="px-2 py-1 text-start font-semibold">{t('idcensus.col_permissions')}</th>
                </tr></thead>
                <tbody>{rows.map((r) => (
                  <tr key={`${r.kind}-${r.id}`} className="border-b border-line" data-testid={`idcensus-row-${r.id}`}>
                    <td className="px-2 py-1 font-semibold">{r.name}<span className="block text-xs font-normal text-mute">{r.email ?? ''}</span></td>
                    <td className="px-2 py-1">{t(`idcensus.kind_${r.kind}`, { defaultValue: r.kind })}</td>
                    <td className="px-2 py-1">{r.status}{r.dormant ? ` · ${t('idcensus.dormant')}` : ''}</td>
                    <td className="px-2 py-1" dir="ltr">{r.last_seen_at ? fmtDateTime(r.last_seen_at, ar ? 'ar' : 'en') : '—'}</td>
                    <td className="px-2 py-1 text-mute">{r.permissions.permission_count} · {(r.permissions.modules ?? []).join(', ')}</td>
                  </tr>))}
                </tbody></table></div>)}
        </div>
      )}
      {exportFormat && <FormDialog open onClose={() => setExportFormat(null)} testid="idcensus-export-dialog" title={t('idcensus.title')} busy={exporter.isPending}
        error={exporter.isError ? errText(exporter.error, t) : null} onSubmit={doExport}><p className="text-sm text-mute">{t('idcensus.note')}</p></FormDialog>}
    </section>
  );
}
