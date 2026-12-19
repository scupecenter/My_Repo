import { PlugZap } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useExternalIntegrations, useSaveExternalIntegration, useScheduleLinks, useSaveScheduleLink, useImportSchedule, useExportSchedule, useJiraLinks, useSaveJiraLink, usePushJiraLink, useJiraSyncNow, useJiraSyncRuns, useJiraTestConnection, useDeleteJiraConnection, useJiraImportTemplate, useImportJiraLinks, type JiraImportResult, useTeamsMessages, useTeamsNotify, type ExtIntegrationSetting } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

type FieldDef = { key: string; label: string; type: 'text' | 'select' | 'multi' | 'number' | 'map'; options?: { value: string; label: string }[] };
const NOTIFY_EVENTS = ['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published'] as const;
const ENTITY_TYPES = ['task', 'record', 'site', 'contractor', 'invoice', 'document'] as const;

const KIND_FIELDS: Record<string, FieldDef[]> = {
  teams: [
    { key: 'channel', label: 'extint.channel', type: 'text' },
    { key: 'team_name', label: 'extint.team_name', type: 'text' },
    { key: 'notify_on', label: 'extint.notify_on', type: 'multi', options: NOTIFY_EVENTS.map((e) => ({ value: e, label: `extint.ev_${e}` })) },
    { key: 'message_format', label: 'extint.message_format', type: 'select', options: [{ value: 'card', label: 'extint.format_card' }, { value: 'text', label: 'extint.format_text' }] },
  ],
  slack: [
    { key: 'channel', label: 'extint.channel', type: 'text' },
    { key: 'workspace_name', label: 'extint.workspace_name', type: 'text' },
    { key: 'notify_on', label: 'extint.notify_on', type: 'multi', options: NOTIFY_EVENTS.map((e) => ({ value: e, label: `extint.ev_${e}` })) },
    { key: 'message_format', label: 'extint.message_format', type: 'select', options: [{ value: 'card', label: 'extint.format_card' }, { value: 'text', label: 'extint.format_text' }] },
    { key: 'base_url', label: 'extint.base_url', type: 'text' },
  ],
  calendar: [
    { key: 'calendar_provider', label: 'extint.calendar_provider', type: 'select', options: [{ value: 'google', label: 'extint.provider_google' }, { value: 'outlook', label: 'extint.provider_outlook' }] },
    { key: 'calendar_id', label: 'extint.calendar_id', type: 'text' },
    { key: 'client_id', label: 'extint.client_id', type: 'text' },
    { key: 'tenant_id', label: 'extint.tenant_id', type: 'text' },
    { key: 'timezone', label: 'extint.timezone', type: 'text' },
    { key: 'direction', label: 'extint.direction', type: 'select', options: [{ value: 'two_way', label: 'extint.dir_two_way' }, { value: 'inbound', label: 'extint.dir_inbound' }, { value: 'outbound', label: 'extint.dir_outbound' }] },
    { key: 'sync_interval_minutes', label: 'extint.sync_interval_minutes', type: 'number' },
  ],
  schedule: [
    { key: 'schedule_provider', label: 'extint.schedule_provider', type: 'select', options: [{ value: 'ms_project', label: 'extint.provider_ms_project' }, { value: 'p6', label: 'extint.provider_p6' }] },
    { key: 'project_key', label: 'extint.project_key', type: 'text' },
    { key: 'base_url', label: 'extint.base_url', type: 'text' },
    { key: 'file_format', label: 'extint.file_format', type: 'select', options: [{ value: 'mpp', label: 'MPP' }, { value: 'xml', label: 'XML' }, { value: 'xer', label: 'XER' }] },
    { key: 'direction', label: 'extint.direction', type: 'select', options: [{ value: 'two_way', label: 'extint.dir_two_way' }, { value: 'inbound', label: 'extint.dir_inbound' }, { value: 'outbound', label: 'extint.dir_outbound' }] },
    { key: 'sync_interval_minutes', label: 'extint.sync_interval_minutes', type: 'number' },
  ],
  jira: [
    { key: 'base_url', label: 'extint.base_url', type: 'text' },
    { key: 'project_key', label: 'extint.project_key', type: 'text' },
    { key: 'push_path', label: 'extint.push_path', type: 'text' },
    { key: 'direction', label: 'extint.direction', type: 'select', options: [{ value: 'two_way', label: 'extint.dir_two_way' }, { value: 'inbound', label: 'extint.dir_inbound' }, { value: 'outbound', label: 'extint.dir_outbound' }] },
    { key: 'conflict_policy', label: 'extint.conflict_policy', type: 'select', options: [{ value: 'manual', label: 'extint.pol_manual' }, { value: 'external_wins', label: 'extint.pol_external_wins' }, { value: 'local_wins', label: 'extint.pol_local_wins' }] },
    { key: 'sync_interval_minutes', label: 'extint.sync_interval_minutes', type: 'number' },
    { key: 'issue_type_map', label: 'extint.issue_type_map', type: 'map', options: ENTITY_TYPES.map((e) => ({ value: e, label: `extint.ent_${e}` })) },
    { key: 'status_map', label: 'extint.status_map', type: 'map' },
  ],
  // __MORE_KIND_FIELDS__
};

/** A record editor (migration 9625): local value to provider value, one row per mapping. */
function MapEditor({ value, keys, onChange }: { value: Record<string, string>; keys?: string[]; onChange: (v: Record<string, string>) => void }) {
  const { t } = useTranslation();
  const [newKey, setNewKey] = useState(keys?.[0] ?? '');
  const [newValue, setNewValue] = useState('');
  const entries = Object.entries(value);
  const unused = (keys ?? []).filter((k) => !(k in value));
  return (
    <div className="space-y-1">
      {entries.map(([k, v]) => (
        <div key={k} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-medium">{keys ? t(`extint.ent_${k}`) : k}</span>
          <input className="input min-w-0 flex-1" value={v} onChange={(e) => onChange({ ...value, [k]: e.target.value })} aria-label={t('extint.map_value')} />
          <button type="button" className="btn btn-secondary" onClick={() => { const next = { ...value }; delete next[k]; onChange(next); }}>{t('extint.map_remove')}</button>
        </div>
      ))}
      <div className="flex items-center gap-2">
        {keys ? (
          <select className="input min-w-0 flex-1" value={newKey} onChange={(e) => setNewKey(e.target.value)} aria-label={t('extint.map_key')}>
            {unused.map((k) => <option key={k} value={k}>{t(`extint.ent_${k}`)}</option>)}
          </select>
        ) : (
          <input className="input min-w-0 flex-1" value={newKey} onChange={(e) => setNewKey(e.target.value)} placeholder={t('extint.map_key')} aria-label={t('extint.map_key')} />
        )}
        <input className="input min-w-0 flex-1" value={newValue} onChange={(e) => setNewValue(e.target.value)} placeholder={t('extint.map_value')} aria-label={t('extint.map_value')} />
        <button type="button" className="btn btn-secondary" disabled={!newKey.trim() || !newValue.trim()} onClick={() => { onChange({ ...value, [newKey.trim()]: newValue.trim() }); setNewValue(''); }}>{t('extint.map_add')}</button>
      </div>
    </div>
  );
}

function IntegrationCard({ item }: { item: ExtIntegrationSetting }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveExternalIntegration();
  const [enabled, setEnabled] = useState(item.enabled);
  const [config, setConfig] = useState<Record<string, unknown>>(item.config);
  const [secret, setSecret] = useState('');
  const [clearSecret, setClearSecret] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(false);
  const jiraTest = useJiraTestConnection();
  const jiraDelete = useDeleteJiraConnection();
  const [testOpen, setTestOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testProof, setTestProof] = useState<{ snapshot: string; expiresAt: number } | null>(null);
  const fields = KIND_FIELDS[item.kind] ?? [];
  const dirty = enabled !== item.enabled || JSON.stringify(config) !== JSON.stringify(item.config) || secret !== '' || clearSecret;
  // Jira activation gate (the server enforces it too): enabling, or changing the base URL,
  // project key or secret while on, needs a successful test of exactly this draft, still fresh.
  // Any change to those fields makes the snapshot differ and invalidates the proof at once.
  const jiraSnapshot = JSON.stringify([config.base_url ?? '', config.project_key ?? '', secret, clearSecret]);
  const jiraConnectionChanged = (config.base_url ?? '') !== (item.config.base_url ?? '')
    || (config.project_key ?? '') !== (item.config.project_key ?? '') || secret !== '' || clearSecret;
  const jiraNeedsTest = item.kind === 'jira' && enabled && (!item.enabled || jiraConnectionChanged);
  const jiraTestFresh = testProof !== null && testProof.snapshot === jiraSnapshot && testProof.expiresAt > Date.now();
  const jiraBlocked = jiraNeedsTest && !jiraTestFresh;
  const setField = (key: string, value: unknown) => setConfig((c) => ({ ...c, [key]: value }));
  return (
    <div className="rounded border border-border p-3" data-testid={`extint-card-${item.kind}`}>
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold">{t(`extint.kind_${item.kind}`)}</h3>
          <p className="text-sm text-mute">{t(`extint.desc_${item.kind}`)}</p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <span>{t('extint.enabled')}</span>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} aria-label={t('extint.enabled')} />
          <span className="text-mute">{enabled ? t('extint.on') : t('extint.off')}</span>
        </label>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {fields.map((f) => (
          <label key={f.key} className="block text-sm">
            <span className="mb-1 block font-medium">{t(f.label)}</span>
            {f.type === 'text' && (
              <input className="input w-full" value={typeof config[f.key] === 'string' ? (config[f.key] as string) : ''} onChange={(e) => setField(f.key, e.target.value)} />
            )}
            {f.type === 'select' && (
              <select className="input w-full" value={typeof config[f.key] === 'string' ? (config[f.key] as string) : ''} onChange={(e) => setField(f.key, e.target.value)}>
                <option value="" />
                {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
              </select>
            )}
            {f.type === 'multi' && (
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {(f.options ?? []).map((o) => {
                  const cur = Array.isArray(config[f.key]) ? (config[f.key] as string[]) : [];
                  return (
                    <label key={o.value} className="flex items-center gap-1">
                      <input type="checkbox" checked={cur.includes(o.value)} onChange={(e) => setField(f.key, e.target.checked ? [...cur, o.value] : cur.filter((v) => v !== o.value))} />
                      {t(o.label)}
                    </label>
                  );
                })}
              </div>
            )}
            {f.type === 'number' && (
              <input className="input w-full" type="number" min={5} max={1440} value={typeof config[f.key] === 'number' ? String(config[f.key]) : ''} onChange={(e) => setField(f.key, e.target.value === '' ? undefined : Number(e.target.value))} />
            )}
            {f.type === 'map' && (
              <MapEditor value={typeof config[f.key] === 'object' && config[f.key] !== null ? (config[f.key] as Record<string, string>) : {}} keys={f.options ? f.options.map((o) => o.value) : undefined} onChange={(v) => setField(f.key, v)} />
            )}
          </label>
        ))}
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.secret')}</span>
          <input className="input w-full" type="password" autoComplete="new-password" value={secret} placeholder={item.has_secret ? t('extint.secret_kept') : t('extint.secret_placeholder')} onChange={(e) => setSecret(e.target.value)} />
          {item.has_secret && (
            <label className="mt-1 flex items-center gap-1 text-xs text-mute">
              <input type="checkbox" checked={clearSecret} onChange={(e) => setClearSecret(e.target.checked)} />
              {t('extint.clear_secret')}
            </label>
          )}
        </label>
      </div>
      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {item.kind === 'jira' && (
          <>
            <button className="btn btn-secondary" disabled={jiraTest.isPending} onClick={() => setTestOpen(true)}>{t('extint.test_connection')}</button>
            <button className="btn btn-secondary" disabled={jiraDelete.isPending} onClick={() => setDeleteOpen(true)}>{t('extint.delete_connection')}</button>
          </>
        )}
        <button className="btn btn-primary" disabled={!dirty || save.isPending || jiraBlocked} onClick={() => setReasonOpen(true)}>{t('extint.save')}</button>
      </div>
      {jiraBlocked && <p className="mt-2 text-sm text-mute" role="status">{t('extint.test_required_before_enable')}</p>}
      {testResult && <p className="mt-2 text-sm" role="status">{testResult}</p>}
      {jiraTest.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(jiraTest.error)}</p>}
      {jiraDelete.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(jiraDelete.error)}</p>}
      <FormDialog open={testOpen} onClose={() => setTestOpen(false)} title={t('extint.test_connection')} reasonRequired onSubmit={async (reason) => {
        const r = await jiraTest.mutateAsync({ config, secret: secret || undefined, reason });
        setTestProof(r.ok && r.activation_proof_expires_at
          ? { snapshot: jiraSnapshot, expiresAt: Date.parse(r.activation_proof_expires_at) } : null);
        setTestResult(r.ok ? `${t('extint.test_ok')}${r.project_name ? ` · ${r.project_name}` : ''} · ${r.project_key}` : `${t('extint.test_failed')} · ${r.error ?? ''}`);
        setTestOpen(false);
      }} />
      <FormDialog open={deleteOpen} onClose={() => setDeleteOpen(false)} title={t('extint.delete_connection')} reasonRequired onSubmit={async (reason) => {
        await jiraDelete.mutateAsync({ reason });
        setEnabled(false);
        setConfig({});
        setSecret('');
        setClearSecret(false);
        setTestResult(null);
        setTestProof(null);
        toast(t('extint.deleted'));
        setDeleteOpen(false);
      }} />
      {save.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(save.error)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.save')} reasonRequired onSubmit={async (reason) => {
        await save.mutateAsync({ kind: item.kind, enabled, config, secret: secret || undefined, clear_secret: clearSecret || undefined, reason });
        toast(t('settings.audited'));
        setSecret('');
        setClearSecret(false);
        setReasonOpen(false);
      }} />
    </div>
  );
}


function JiraActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const links = useJiraLinks();
  const runs = useJiraSyncRuns();
  const saveLink = useSaveJiraLink();
  const push = usePushJiraLink();
  const syncNow = useJiraSyncNow();
  const importTemplate = useJiraImportTemplate();
  const importLinks = useImportJiraLinks();
  const [importFile, setImportFile] = useState<{ template: string; version: number; project_key: string; rows: unknown[] } | null>(null);
  const [importMode, setImportMode] = useState<'preview' | 'apply'>('preview');
  const [importOpen, setImportOpen] = useState(false);
  const [importResult, setImportResult] = useState<JiraImportResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [entity, setEntity] = useState('task');
  const [localId, setLocalId] = useState('');
  const [extId, setExtId] = useState('');
  const [extKey, setExtKey] = useState('');
  const [direction, setDirection] = useState('two_way');
  const [reasonOpen, setReasonOpen] = useState(false);
  const [pushId, setPushId] = useState<string | null>(null);
  const [syncOpen, setSyncOpen] = useState(false);
  if (!links.data || !runs.data) return <QueryFallback queries={[links, runs]} testid="jira-links-loading" />;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-jira">
      <h3 className="font-semibold">{t('extint.kind_jira')}</h3>
      <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setReasonOpen(true); }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.entity')}</span>
          <select className="input w-full" value={entity} onChange={(e) => setEntity(e.target.value)}>
            {ENTITY_TYPES.map((e) => <option key={e} value={e}>{t(`extint.ent_${e}`)}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.local_id')}</span>
          <input className="input w-full" value={localId} onChange={(e) => setLocalId(e.target.value)} required />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.external_id')}</span>
          <input className="input w-full" value={extId} onChange={(e) => setExtId(e.target.value)} required />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.external_key')}</span>
          <input className="input w-full" value={extKey} onChange={(e) => setExtKey(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.direction')}</span>
          <select className="input w-full" value={direction} onChange={(e) => setDirection(e.target.value)}>
            <option value="two_way">{t('extint.dir_two_way')}</option>
            <option value="inbound">{t('extint.dir_inbound')}</option>
            <option value="outbound">{t('extint.dir_outbound')}</option>
          </select>
        </label>
        <div className="flex items-end justify-end">
          <button className="btn btn-primary" type="submit" disabled={!localId || !extId || saveLink.isPending}>{t('extint.new_link')}</button>
        </div>
      </form>
      {saveLink.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(saveLink.error)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.new_link')} reasonRequired onSubmit={async (reason) => {
        await saveLink.mutateAsync({ entity_type: entity, local_id: localId, external_id: extId, external_key: extKey || undefined, direction, reason });
        toast(t('settings.audited'));
        setReasonOpen(false);
      }} />
      <h4 className="mt-4 font-semibold">{t('extint.links')}</h4>
      {links.data.items.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_links')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {links.data.items.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2 py-2 text-sm">
              <span><span className="font-medium">{l.external_key || l.external_id}</span><span className="text-mute"> · {l.entity_type} · {l.direction} · {l.status}</span></span>
              <button className="btn btn-secondary" disabled={push.isPending} onClick={() => setPushId(l.id)}>{t('extint.push')}</button>
            </li>
          ))}
        </ul>
      )}
      <FormDialog open={pushId !== null} onClose={() => setPushId(null)} title={t('extint.push')} reasonRequired onSubmit={async (reason) => {
        if (pushId) await push.mutateAsync({ id: pushId, reason });
        toast(t('settings.audited'));
        setPushId(null);
      }} />
      {push.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(push.error)}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button className="btn btn-secondary" onClick={() => setSyncOpen(true)} disabled={syncNow.isPending}>{t('extint.sync_now')}</button>
        <button className="btn btn-secondary" disabled={importTemplate.isPending} onClick={async () => {
          const tpl = await importTemplate.mutateAsync();
          const url = URL.createObjectURL(new Blob([JSON.stringify(tpl, null, 2)], { type: 'application/json' }));
          const a = document.createElement('a');
          a.href = url;
          a.download = 'jira-import-template.json';
          a.click();
          URL.revokeObjectURL(url);
        }}>{t('extint.import_template')}</button>
        <label className="btn btn-secondary">
          {t('extint.import_file')}
          <input type="file" accept="application/json,.json" className="hidden" onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            try {
              const parsed = JSON.parse(await file.text()) as { template?: unknown; version?: unknown; project_key?: unknown; rows?: unknown };
              if (typeof parsed.template !== 'string' || typeof parsed.version !== 'number' || typeof parsed.project_key !== 'string' || !Array.isArray(parsed.rows)) {
                setImportError(t('extint.import_bad_template'));
                return;
              }
              setImportError(null);
              setImportFile({ template: parsed.template, version: parsed.version, project_key: parsed.project_key, rows: parsed.rows });
              setImportMode('preview');
              setImportOpen(true);
            } catch {
              setImportError(t('extint.import_bad_template'));
            }
          }} />
        </label>
      </div>
      {importError && <p className="mt-2 text-sm text-danger" role="alert">{importError}</p>}
      {importLinks.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(importLinks.error)}</p>}
      {importResult && (
        <div className="mt-2 text-sm" role="status">
          <p>{importResult.project_key} · {importResult.mode} · {importResult.status}</p>
          <p>{t('extint.imported')}: {importResult.imported} · {t('ui.preview')}: {importResult.previewed} · {t('registers.duplicate')}: {importResult.duplicates} · {t('tmap.review_status_conflict')}: {importResult.conflicts} · {t('extint.rejected')}: {importResult.rejected}</p>
          {importResult.items.length > 0 && (<ul className="mt-1 list-disc ps-5">{importResult.items.map((x) => <li key={x.row}>{x.row}: {x.external_id} · {x.status}</li>)}</ul>)}
          {importResult.errors.length > 0 && (
            <ul className="mt-1 list-disc ps-5 text-danger">
              {importResult.errors.map((x) => <li key={x.row}>{x.row}: {x.error}</li>)}
            </ul>
          )}
        </div>
      )}
      {importFile && importResult?.mode === 'preview' && (
        <button className="btn btn-primary mt-2" onClick={() => { setImportMode('apply'); setImportOpen(true); }}>{t('extint.import_file')}</button>
      )}
      <FormDialog open={importOpen} onClose={() => setImportOpen(false)} title={importMode === 'preview' ? t('ui.preview') : t('extint.import_file')} reasonRequired onSubmit={async (reason) => {
        if (importFile) setImportResult(await importLinks.mutateAsync({ ...importFile, mode: importMode, reason }));
        toast(t('settings.audited'));
        setImportOpen(false);
      }} />
      {syncNow.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(syncNow.error)}</p>}
      <FormDialog open={syncOpen} onClose={() => setSyncOpen(false)} title={t('extint.sync_now')} reasonRequired onSubmit={async (reason) => {
        await syncNow.mutateAsync({ reason });
        toast(t('settings.audited'));
        setSyncOpen(false);
      }} />
      <h4 className="mt-4 font-semibold">{t('extint.sync_runs')}</h4>
      {runs.data.runs.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_runs')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {runs.data.runs.map((r) => (
            <li key={r.id} className="py-2 text-sm">
              <span className="font-medium">{r.trigger} · {r.direction}</span>
              <span className="text-mute"> · {r.status} · {fmtDateTime(r.started_at, ar)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TeamsActivity({ ar }: { ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const list = useTeamsMessages();
  const notify = useTeamsNotify();
  const [event, setEvent] = useState<string>('task_created');
  const [entity, setEntity] = useState<string>('task');
  const [localId, setLocalId] = useState('');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [reasonOpen, setReasonOpen] = useState(false);
  if (!list.data) return <QueryFallback queries={[list]} testid="teams-messages-loading" />;
  return (
    <div className="rounded border border-border p-3" data-testid="extint-activity-teams">
      <h3 className="font-semibold">{t('extint.kind_teams')}</h3>
      <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setReasonOpen(true); }}>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.event')}</span>
          <select className="input w-full" value={event} onChange={(e) => setEvent(e.target.value)}>
            {NOTIFY_EVENTS.map((e) => <option key={e} value={e}>{t(`extint.ev_${e}`)}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.entity')}</span>
          <select className="input w-full" value={entity} onChange={(e) => setEntity(e.target.value)}>
            {ENTITY_TYPES.map((e) => <option key={e} value={e}>{t(`extint.ent_${e}`)}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.local_id')}</span>
          <input className="input w-full" value={localId} onChange={(e) => setLocalId(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('extint.event_title')}</span>
          <input className="input w-full" value={title} onChange={(e) => setTitle(e.target.value)} required />
        </label>
        <label className="block text-sm sm:col-span-2">
          <span className="mb-1 block font-medium">{t('extint.message_format')}</span>
          <input className="input w-full" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <div className="sm:col-span-2 flex justify-end">
          <button className="btn btn-primary" type="submit" disabled={!title || notify.isPending}>{t('extint.send')}</button>
        </div>
      </form>
      {notify.isError && <p className="mt-2 text-sm text-danger" role="alert">{errText(notify.error, t)}</p>}
      <FormDialog open={reasonOpen} onClose={() => setReasonOpen(false)} title={t('extint.notify')} testid="extint-teams-notify" onSubmit={async (reason) => {
        await notify.mutateAsync({ event_type: event, entity_type: entity, local_id: localId || undefined, title, text: text || undefined, reason });
        toast(t('settings.audited'));
        setReasonOpen(false);
      }} />
      <h4 className="mt-4 font-semibold">{t('extint.messages')}</h4>
      {list.data.items.length === 0 ? (
        <p className="text-sm text-mute">{t('extint.empty_messages')}</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {list.data.items.map((m) => (
            <li key={m.id} className="py-2 text-sm">
              <span className="font-medium">{m.title}</span>
              <span className="text-mute"> · {m.direction} · {m.event_type} · {m.status} · {fmtDateTime(m.created_at, ar ? 'ar' : 'en')}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function KindActivity({ kind, ar }: { kind: string; ar: boolean }) {
  if (kind === 'teams') return <TeamsActivity ar={ar} />;
  if (kind === 'schedule') return <ScheduleActivity ar={ar} />;
  if (kind === 'jira') return <JiraActivity ar={ar} />;
  // __MORE_ACTIVITIES__
  return null;
}

/** External integrations (migrations 4296, 9619-9622, 9625): all kinds, off by default, admin-activated. */
export function ExternalIntegrations() {
  const { t, i18n } = useTranslation();
  const list = useExternalIntegrations();
  if (!list.data) return <QueryFallback queries={[list]} testid="extint-loading" />;
  const ar = i18n.language === 'ar';
  return (
    <section className="card space-y-5 p-4" data-testid="page-external-integrations">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><PlugZap size={16} aria-hidden />{t('extint.title')}</h2>
        <p className="text-sm text-mute">{t('extint.note')}</p>
      </div>
      {list.data.items.map((item) => <IntegrationCard key={item.kind} item={item} />)}
      {list.data.items.map((item) => <KindActivity key={`act-${item.kind}`} kind={item.kind} ar={ar} />)}
    </section>
  );
}
