import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';
import { SelfHealingPanel } from '@/components/SelfHealingPanel';

/**
 * Generic Connect framework settings (migration 9991): admin data entry +
 * activation only. One card for every external program: secret vault with
 * rotation, OAuth 2.0 + PKCE connect, and a connection test. Secrets are
 * write-only here; the API never returns them.
 */
interface Connection {
  key: string; provider: string; display_name: string; enabled: boolean; auth_type: string;
  config: Record<string, unknown>; has_secret: boolean; secret_key_id: string | null;
  oauth_connected: boolean; oauth_expires_at: string | null;
  oauth_refresh_status?: string | null; oauth_refresh_expires_at?: string | null;
  oauth_refresh_failed_at?: string | null; oauth_refresh_error?: string | null;
  circuit?: { state: string; consecutive_failures: number; last_error: string | null } | null;
  last_test_status: string | null; last_test_at: string | null; last_test_detail: string | null;
  activation?: {
    template: string | null; hosting_mode: string; smoke_gate: string;
    smoke: { passed: boolean; checks: { id: string; status: string; detail: string }[] };
    scopes: { required: string[]; granted: string[]; missing: string[] };
    expiry_alerts: { field: string; expires_at: string; days_left: number; level: string }[];
    webhook: { configured: boolean; subscription_id: string | null; expires_at: string | null; renewal_due: boolean };
    health: { status: string; last_error: string | null };
  };
  deployment_mode?: string; template_key?: string | null; secret_expires_at?: string | null;
  smoke_status?: string; smoke_at?: string | null; health_status?: string;
  last_success_at?: string | null; last_error?: string | null; last_error_at?: string | null;
}

interface ActivationTemplate {
  id: string; provider: string; displayName: string; authType: string;
  hostingModes: string[]; defaultHostingMode: string;
  baseUrl: string | null; testPath: string; requiredScopes: string[];
  requiredFields: string[]; secretFields: string[];
}
interface ConnectorTemplate {
  key: string; provider: string; display_name: string; auth_type: string;
  tab?: number; label_ar?: string; label_en?: string; default_enabled?: false;
  deployment_modes: string[]; required_config: string[]; secret_fields: string[];
  scopes: { name: string; purpose: string }[]; webhook_events: string[]; smoke_checks: string[];
}
interface WebhookSubscription {
  id: string; connection_key: string; provider: string; resource: string;
  status: string; expires_at: string | null; last_renewed_at: string | null; last_error: string | null;
}

interface FieldMapEntry { source: string; target: string; required?: boolean }

/** Storage drivers (packages 27/50/59): template, provider and the sealed-secret shape. */
const STORAGE_DRIVERS: Record<string, { templateKey: string; template: string;
  provider: string; displayName: string; secretHint: string }> = {
  s3: { templateKey: 's3_storage', template: 's3-storage', provider: 's3-minio',
    displayName: 'S3 / MinIO storage',
    secretHint: '{"access_key_id":"...","secret_access_key":"..."}' },
  azure: { templateKey: 'azure_blob_storage', template: 'azure-blob-storage',
    provider: 'azure-blob', displayName: 'Azure Blob Storage',
    secretHint: '{"account_key":"..."} or {"sas_token":"sv=...&sig=..."}' },
  gcs: { templateKey: 'gcs_storage', template: 'gcs-storage',
    provider: 'google-cloud-storage', displayName: 'Google Cloud Storage',
    secretHint: '{"client_email":"...","private_key":"<service-account PEM private key>"}' },
  webdav: { templateKey: 'webdav_storage', template: 'webdav-storage',
    provider: 'webdav', displayName: 'WebDAV storage',
    secretHint: '{"username":"...","password":"..."} or {"bearer_token":"..."}' },
  ftp: { templateKey: 'ftp_storage', template: 'ftp-storage', provider: 'ftp',
    displayName: 'FTP / FTPS storage', secretHint: '{"password":"..."}' },
  sftp: { templateKey: 'sftp_storage', template: 'sftp-storage', provider: 'sftp',
    displayName: 'SFTP storage',
    secretHint: '{"password":"..."} or {"private_key":"<PEM or OpenSSH private key>"}' },
};
const STORAGE_PROVIDERS = new Set(Object.values(STORAGE_DRIVERS).map((d) => d.provider));
interface PreviewResult {
  source: string; mode: string; writes: number; previewed: number; rejected: number;
  items: { row: number; status: string; values?: Record<string, unknown>; error?: string }[];
}
/** One mapping per line: `SourceField -> target_field`, a trailing `*` marks it required. */
function parseFieldMap(text: string): FieldMapEntry[] {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const required = line.endsWith('*');
    const [source, target] = (required ? line.slice(0, -1) : line).split('->').map((x) => x.trim());
    if (!source || !target) throw new Error(`field_map: ${line}`);
    return { source, target, required };
  });
}
const fieldMapText = (c: Connection): string =>
  (Array.isArray(c.config?.field_map) ? (c.config.field_map as FieldMapEntry[]) : [])
    .map((e) => `${e.source} -> ${e.target}${e.required ? ' *' : ''}`).join('\n');

interface InboundSource {
  id: string; code: string; label: string; enabled: boolean;
  connection_key: string | null; allowed_events: string[];
  max_body_bytes: number; replay_window_seconds: number;
  keys: { key_id: string; status: string; scopes?: string[]; expires_at: string | null; last_used_at: string | null }[];
}
function InboundPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Record<string, { conn: string; events: string; maxBody: string; replay: string; reason: string }>>({});
  const q = useQuery({ queryKey: ['inbound-overview'], retry: false,
    queryFn: () => api.get<{ sources: InboundSource[] }>('/settings/integrations/inbound') });
  const invalidate = () => qc.invalidateQueries({ queryKey: ['inbound-overview'] });
  const save = useMutation({ mutationFn: (s: InboundSource) => {
    const d = draft[s.id] ?? { conn: s.connection_key ?? '', events: (s.allowed_events ?? []).join(','), maxBody: String(s.max_body_bytes ?? 262144), replay: String(s.replay_window_seconds ?? 300), reason: '' };
    return api.put(`/settings/integrations/inbound/sources/${s.id}/framework`, { body: {
      connection_key: d.conn || null,
      allowed_events: d.events.split(',').map((x) => x.trim()).filter(Boolean),
      max_body_bytes: Number(d.maxBody), replay_window_seconds: Number(d.replay), reason: d.reason } });
  }, onSuccess: invalidate });
  const test = useMutation({ mutationFn: (s: InboundSource) =>
    api.post(`/settings/integrations/inbound/sources/${s.id}/test-send`, { body: { reason: draft[s.id]?.reason || 'signed test send' } }),
    onSuccess: invalidate });
  const keyAct = useMutation({ mutationFn: async ({ keyId, scopes, reason }: { keyId: string; scopes?: string[]; reason: string }) => {
    if (scopes) return api.put(`/settings/integrations/inbound/keys/${keyId}`, { body: { scopes, expires_at: null, reason } });
    return api.del(`/settings/integrations/inbound/keys/${keyId}`, { body: { reason } });
  }, onSuccess: invalidate });
  if (!q.data) return null;
  const setD = (s: InboundSource, k: string, v: string) => setDraft((prev) => {
    const cur = prev[s.id] ?? { conn: s.connection_key ?? '', events: (s.allowed_events ?? []).join(','),
      maxBody: String(s.max_body_bytes ?? 262144), replay: String(s.replay_window_seconds ?? 300), reason: '' };
    return { ...prev, [s.id]: { ...cur, [k]: v } };
  });
  return (
    <div className="mt-4 rounded border border-border p-3" data-testid="inbound-framework-panel">
      <h4 className="font-semibold">{t('intfw.inbound_title')}</h4>
      <p className="text-sm text-mute">{t('intfw.inbound_note')}</p>
      {q.data.sources.map((s) => {
        const d = draft[s.id] ?? { conn: s.connection_key ?? '', events: (s.allowed_events ?? []).join(','), maxBody: String(s.max_body_bytes ?? 262144), replay: String(s.replay_window_seconds ?? 300), reason: '' };
        return (
          <div key={s.id} className="mt-3 rounded border border-border p-2 text-sm" data-testid={`inbound-src-${s.code}`}>
            <strong>{s.label}</strong> <span className="text-mute">{s.code} · {s.enabled ? 'on' : 'off'}</span>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <label className="block"><span className="mb-1 block font-medium">{t('intfw.inbound_conn')}</span>
                <input className="input w-full" value={d.conn} onChange={(e) => setD(s, 'conn', e.target.value)} /></label>
              <label className="block"><span className="mb-1 block font-medium">{t('intfw.inbound_events')}</span>
                <input className="input w-full" value={d.events} onChange={(e) => setD(s, 'events', e.target.value)} /></label>
              <label className="block"><span className="mb-1 block font-medium">{t('intfw.inbound_max_body')}</span>
                <input className="input w-full" type="number" value={d.maxBody} onChange={(e) => setD(s, 'maxBody', e.target.value)} /></label>
              <label className="block"><span className="mb-1 block font-medium">{t('intfw.inbound_replay')}</span>
                <input className="input w-full" type="number" value={d.replay} onChange={(e) => setD(s, 'replay', e.target.value)} /></label>
              <label className="block"><span className="mb-1 block font-medium">{t('intfw.inbound_reason')}</span>
                <input className="input w-full" value={d.reason} onChange={(e) => setD(s, 'reason', e.target.value)} /></label>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button className="btn" disabled={save.isPending || d.reason.trim().length < 3} onClick={() => save.mutate(s)}>{t('intfw.inbound_save')}</button>
              <button className="btn" disabled={test.isPending} onClick={() => test.mutate(s)}>{t('intfw.inbound_test')}</button>
            </div>
            {s.keys.map((k) => (
              <div key={k.key_id} className="mt-2 flex flex-wrap items-center gap-2">
                <span>{k.key_id} · {k.status} · {t('intfw.inbound_scopes')}: {(k.scopes ?? ['inbound:push']).join(', ')}</span>
                {(['inbound:push', 'inbound:files', 'inbound:test'] as const).map((sc) => (
                  <button key={sc} className="btn" disabled={keyAct.isPending || d.reason.trim().length < 3}
                    onClick={() => keyAct.mutate({ keyId: k.key_id, reason: d.reason,
                      scopes: (k.scopes ?? ['inbound:push']).includes(sc)
                        ? (k.scopes ?? ['inbound:push']).filter((x) => x !== sc)
                        : [...(k.scopes ?? ['inbound:push']), sc] })}>{sc}</button>
                ))}
                <button className="btn" disabled={keyAct.isPending || k.status === 'active' || d.reason.trim().length < 3}
                  onClick={() => keyAct.mutate({ keyId: k.key_id, reason: d.reason })}>{t('intfw.inbound_delete')}</button>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

export function IntegrationFramework() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['integration-connections'], retry: false,
    queryFn: () => api.get<{ items: Connection[]; templates?: ActivationTemplate[] }>('/settings/integrations/connections'),
  });
  const [form, setForm] = useState({
    key: '', provider: '', display_name: '', auth_type: 'api_key', base_url: '', test_path: '/', auth_header: '',
    template: '', hosting_mode: '', tenant_id: '', account_id: '', cloud_type: '', model: '', from_address: '',
    webhook_callback_url: '', secret_expires_at: '', bucket: '', region: '', variant: '', prefix: '', conflict_policy: '',
    storage_driver: '', account_name: '', container: '', project_id: '', host: '', port: '',
    username: '', base_path: '', host_key_fingerprint: '', ftp_tls: 'explicit',
    inbound_enabled: false, document_store: true, path_style: true,
    client_id: '', authorize_url: '', token_url: '', redirect_uri: '', scopes: '', secret: '', enabled: false, reason: '', field_map: '', preview_rows: '',
    circuit_threshold: '5', circuit_open_seconds: '60', circuit_half_open_probes: '1', circuit_success_threshold: '1',
  });
  const set = (k: string, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));
  const invalidate = () => qc.invalidateQueries({ queryKey: ['integration-connections'] });
  const save = useMutation({
    mutationFn: () => api.put('/settings/integrations/connections', { body: {
      key: form.key, provider: form.provider, display_name: form.display_name, enabled: form.enabled,
      auth_type: form.auth_type,
      config: {
        ...(form.template ? { template: form.template } : {}),
        ...(form.hosting_mode ? { hosting_mode: form.hosting_mode } : {}),
        ...(form.tenant_id ? { tenant_id: form.tenant_id } : {}),
        ...(form.account_id ? { account_id: form.account_id } : {}),
        ...(form.cloud_type ? { cloud_type: form.cloud_type } : {}),
        ...(form.model ? { model: form.model } : {}),
        ...(form.from_address ? { from_address: form.from_address } : {}),
        ...(form.bucket ? { bucket: form.bucket } : {}),
        ...(form.storage_driver && STORAGE_DRIVERS[form.storage_driver]
          ? { template_key: STORAGE_DRIVERS[form.storage_driver]!.templateKey,
              template: STORAGE_DRIVERS[form.storage_driver]!.template,
              smoke_gate: 'enforce' }
          : form.bucket ? { template_key: 's3_storage' } : {}),
        ...(form.account_name ? { account_name: form.account_name } : {}),
        ...(form.container ? { container: form.container } : {}),
        ...(form.project_id ? { project_id: form.project_id } : {}),
        ...(form.host ? { host: form.host } : {}),
        ...(form.port ? { port: Number(form.port) } : {}),
        ...(form.username ? { username: form.username } : {}),
        ...(form.base_path ? { base_path: form.base_path } : {}),
        ...(form.host_key_fingerprint ? { host_key_fingerprint: form.host_key_fingerprint } : {}),
        ...(form.storage_driver === 'ftp' ? { ftp_tls: form.ftp_tls } : {}),
        ...(form.storage_driver ? { inbound_enabled: form.inbound_enabled,
          document_store: form.document_store } : {}),
        ...(form.storage_driver === 's3' ? { path_style: form.path_style } : {}),
        ...(form.region ? { region: form.region } : {}),
        ...(form.variant ? { variant: form.variant } : {}),
        ...(form.prefix ? { prefix: form.prefix } : {}),
        ...(form.conflict_policy ? { conflict_policy: form.conflict_policy } : {}),
        ...(form.secret_expires_at ? { secret_expires_at: form.secret_expires_at } : {}),
        ...(form.webhook_callback_url ? { webhook: { callback_url: form.webhook_callback_url, auto_renew: true } } : {}),
        ...(form.base_url ? { base_url: form.base_url } : {}),
        ...(form.test_path ? { test_path: form.test_path } : {}),
        ...(form.field_map.trim() ? { field_map: parseFieldMap(form.field_map) } : {}),
        ...(form.auth_header.trim() ? { auth_header: form.auth_header.trim() } : {}),
        ...(form.client_id ? { client_id: form.client_id } : {}),
        ...(form.authorize_url ? { authorize_url: form.authorize_url } : {}),
        ...(form.token_url ? { token_url: form.token_url } : {}),
        ...(form.redirect_uri ? { redirect_uri: form.redirect_uri } : {}),
        ...(form.scopes.trim() ? { scopes: form.scopes.trim().split(/\s+/) } : {}),
        circuit_breaker: {
          enabled: true,
          failure_threshold: Number(form.circuit_threshold) || 5,
          open_seconds: Number(form.circuit_open_seconds) || 60,
          half_open_probes: Number(form.circuit_half_open_probes) || 1,
          success_threshold: Number(form.circuit_success_threshold) || 1,
          alert: true,
        },
      },
      ...(form.secret ? { secret: form.secret } : {}),
      reason: form.reason,
    } }),
    onSuccess: async () => { toast(t('settings.audited')); set('secret', ''); await invalidate(); },
  });
  const templates = useQuery({
    queryKey: ['connector-templates'], retry: false,
    queryFn: () => api.get<{ items: ConnectorTemplate[] }>('/settings/integrations/connections/templates'),
  });
  const subscriptions = useQuery({
    queryKey: ['connector-subscriptions'], retry: false,
    queryFn: () => api.get<{ items: WebhookSubscription[] }>('/settings/integrations/connections/subscriptions'),
  });
  const applyTemplate = useMutation({
    mutationFn: (tpl: ConnectorTemplate) => api.post(`/settings/integrations/connections/${tpl.key}/apply-template`, {
      body: { template_key: tpl.key, deployment_mode: tpl.deployment_modes[0], config: {}, reason: form.reason || 'apply connector template' },
    }),
    onSuccess: async () => { toast(t('settings.audited')); await invalidate(); },
  });
  const expiryCheck = useMutation({
    mutationFn: () => api.post<{ expiring: number }>('/settings/integrations/connections/expiry-check',
      { body: { reason: form.reason || 'connector expiry check' } }),
    onSuccess: (r) => toast(`${t('intfw.expiring')}: ${r.expiring}`),
  });
  const act = useMutation({
    mutationFn: async ({ key, action }: { key: string; action: 'test' | 'smoke' | 'smoke-test' | 'activation' | 'webhook/renew' | 'rotate-secret' | 'clear-secret' | 'disable' | 'delete' | 'oauth/start' | 'oauth/refresh' }) => {
      const r = await api.post<Record<string, unknown>>(`/settings/integrations/connections/${key}/${action}`, { body: { reason: form.reason || 'settings action' } });
      if (action === 'oauth/start' && typeof r.authorize_url === 'string') window.location.assign(r.authorize_url);
      return r;
    },
    onSuccess: async () => { toast(t('settings.audited')); await invalidate(); },
  });
  const [previewResult, setPreviewResult] = useState<PreviewResult | null>(null);
  const preview = useMutation({
    mutationFn: (key: string) => {
      const rows = JSON.parse(form.preview_rows) as unknown;
      if (!Array.isArray(rows) || rows.length === 0) throw new Error('preview_rows');
      return api.post<PreviewResult>(`/settings/integrations/connections/${key}/preview`,
        { body: { rows, reason: form.reason || 'field map preview' } });
    },
    onSuccess: (r) => setPreviewResult(r),
  });
  const dirty = form.key !== '' || form.field_map !== '' || form.preview_rows !== '' || form.provider !== '' || form.display_name !== '' || form.base_url !== '' || form.secret !== '' || form.reason !== '';
  if (!list.data) return <QueryFallback queries={[list]} testid="intfw-loading" />;
  const field = (label: string, k: keyof typeof form, type = 'text') => (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">{label}</span>
      <input className="input w-full" type={type} autoComplete={type === 'password' ? 'new-password' : undefined}
        value={String(form[k])} onChange={(e) => set(k, e.target.value)} />
    </label>
  );
  return (
    <div className="rounded border border-border p-3" data-testid="intfw-card">
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('intfw.title')} onSave={(reason) => new Promise<boolean>((res) => { set('reason', reason); save.mutate(undefined, { onSuccess: () => res(true), onError: () => res(false) }); })} />
      <h3 className="font-semibold">{t('intfw.title')}</h3>
      <p className="text-sm text-mute">{t('intfw.note')}</p>
      <div className="mt-3 space-y-2">
        {list.data.items.map((c) => (
          <div key={c.key} className="flex flex-wrap items-center gap-2 rounded border border-border p-2 text-sm" data-testid={`intfw-${c.key}`}>
            <strong>{c.display_name}</strong>
            <span className="text-mute">{c.provider} · {c.auth_type} · {c.enabled ? t('intfw.on') : t('intfw.off')}</span>
            {c.has_secret && <span className="text-mute">{t('intfw.has_secret')}{c.secret_key_id ? ` (${c.secret_key_id})` : ''}</span>}
            {c.oauth_connected && <span className="text-mute">{t('intfw.oauth')}</span>}
            {c.oauth_refresh_status && c.oauth_refresh_status !== 'unknown' && (
              <span className={c.oauth_refresh_status === 'ok' ? 'text-mute' : 'text-danger'} data-testid={`intfw-refresh-${c.key}`}>
                {t('intfw.refresh_status')}: {c.oauth_refresh_status}
                {c.oauth_refresh_expires_at ? ` · ${c.oauth_refresh_expires_at}` : ''}
                {c.oauth_refresh_error ? ` · ${c.oauth_refresh_error}` : ''}
              </span>
            )}
            {c.circuit && (
              <span className={c.circuit.state === 'open' ? 'text-danger' : 'text-mute'} data-testid={`intfw-circuit-${c.key}`}>
                {t('intfw.circuit_state')}: {c.circuit.state} ({c.circuit.consecutive_failures})
              </span>
            )}
            {c.last_test_status && <span className="text-mute">{t('intfw.last_test')}: {c.last_test_status}{c.last_test_at ? ` · ${c.last_test_at}` : ''}</span>}
            {c.activation && (
              <span className={c.activation.health.status === 'healthy' ? 'text-mute' : 'text-danger'}
                data-testid={`intfw-activation-${c.key}`}>
                {t('intfw.health')}: {c.activation.health.status}
                {c.activation.template ? ` · ${c.activation.template}` : ''} · {c.activation.hosting_mode}
                {c.activation.smoke.passed ? '' : ` · ${t('intfw.smoke_failed')}`}
                {c.activation.scopes.missing.length > 0 ? ` · ${t('intfw.missing_scopes')}: ${c.activation.scopes.missing.join(', ')}` : ''}
                {c.activation.webhook.renewal_due ? ` · ${t('intfw.webhook_due')}` : ''}
              </span>
            )}
            {c.activation?.expiry_alerts.map((a) => (
              <span key={a.field} className="text-danger" data-testid={`intfw-expiry-${c.key}-${a.field}`}>
                {t('intfw.expiry_alert', { field: a.field, days: a.days_left })}
              </span>
            ))}
            {c.health_status && <span className={c.health_status === 'healthy' ? 'text-mute' : 'text-danger'} data-testid={`intfw-health-${c.key}`}>{t('intfw.health')}: {c.health_status}</span>}
            {c.smoke_status && <span className={c.smoke_status === 'passed' ? 'text-mute' : 'text-danger'} data-testid={`intfw-smoke-${c.key}`}>{c.smoke_status === 'passed' ? t('intfw.smoke_passed') : c.smoke_status === 'failed' ? t('intfw.smoke_failed') : t('intfw.smoke')}</span>}
            {c.deployment_mode && <span className="text-mute">{t('intfw.deployment')}: {c.deployment_mode}</span>}
            {c.secret_expires_at && <span className="text-mute">{t('intfw.secret_expires')}: {c.secret_expires_at}</span>}
            {c.last_success_at && <span className="text-mute">{t('intfw.last_success')}: {c.last_success_at}</span>}
            {c.last_error && <span className="text-danger">{t('intfw.last_error')}: {c.last_error}</span>}
            {fieldMapText(c) && <span className="text-mute" data-testid={`intfw-field-map-${c.key}`}>{t('intfw.field_map')}: {fieldMapText(c).split('\n').join(' · ')}</span>}
            <span className="ms-auto flex gap-2">
              <button className="btn" disabled={act.isPending} onClick={() => act.mutate({ key: c.key, action: 'test' })}>{t('intfw.test')}</button>
              <button className="btn" data-testid={`intfw-smoke-btn-${c.key}`} disabled={act.isPending} onClick={() => act.mutate({ key: c.key, action: 'smoke' })}>{t('intfw.smoke')}</button>
              <button className="btn" data-testid={`intfw-smoke-test-${c.key}`} disabled={act.isPending} onClick={() => act.mutate({ key: c.key, action: 'smoke-test' })}>{t('intfw.smoke')}</button>
              <button className="btn" data-testid={`intfw-enable-${c.key}`} disabled={act.isPending || c.enabled} onClick={() => act.mutate({ key: c.key, action: 'activation' })}>{t('intfw.enable')}</button>
              {c.activation?.webhook.configured && (
                <button className="btn" data-testid={`intfw-webhook-renew-${c.key}`} disabled={act.isPending} onClick={() => act.mutate({ key: c.key, action: 'webhook/renew' })}>{t('intfw.webhook_renew')}</button>
              )}
              <button className="btn" data-testid={`intfw-preview-${c.key}`} disabled={preview.isPending || !fieldMapText(c) || !form.preview_rows.trim()} onClick={() => preview.mutate(c.key)}>{t('intfw.preview')}</button>
              <button className="btn" disabled={act.isPending} onClick={() => act.mutate({ key: c.key, action: 'rotate-secret' })}>{t('intfw.rotate')}</button>
              <button className="btn" data-testid={`intfw-clear-secret-${c.key}`} disabled={act.isPending || (!c.has_secret && !c.oauth_connected)} onClick={() => act.mutate({ key: c.key, action: 'clear-secret' })}>{t('intfw.clear_secret')}</button>
              <button className="btn" data-testid={`intfw-stop-${c.key}`} disabled={act.isPending || !c.enabled} onClick={() => act.mutate({ key: c.key, action: 'disable' })}>{t('intfw.stop')}</button>
              <button className="btn" data-testid={`intfw-delete-${c.key}`} disabled={act.isPending} onClick={() => { if (window.confirm(t('intfw.delete_confirm', { name: c.display_name }))) act.mutate({ key: c.key, action: 'delete' }); }}>{t('intfw.delete')}</button>
              {STORAGE_PROVIDERS.has(c.provider) && (
                <>
                  <button className="btn" data-testid={`intfw-storage-list-${c.key}`} disabled={act.isPending}
                    onClick={() => void api.post(`/settings/integrations/connections/${c.key}/storage/list`, { body: { prefix: '', reason: form.reason || 'storage list' } }).then(() => toast(t('settings.audited'))).catch((e: unknown) => toast(e instanceof Error ? e.message : String(e)))}>{t('intfw.storage_list')}</button>
                  <button className="btn" data-testid={`intfw-storage-sync-${c.key}`} disabled={act.isPending}
                    onClick={() => void api.post(`/settings/integrations/connections/${c.key}/storage/inbound-sync`, { body: { reason: form.reason || 'storage inbound sync' } }).then(() => toast(t('settings.audited'))).catch((e: unknown) => toast(e instanceof Error ? e.message : String(e)))}>{t('intfw.storage_sync')}</button>
                </>
              )}
              {c.auth_type === 'oauth2' && (
                <>
                  <button className="btn" disabled={act.isPending} onClick={() => act.mutate({ key: c.key, action: 'oauth/start' })}>{t('intfw.connect')}</button>
                  <button className="btn" disabled={act.isPending} onClick={() => act.mutate({ key: c.key, action: 'oauth/refresh' })}>{t('intfw.refresh')}</button>
                </>
              )}
            </span>
          </div>
        ))}
      </div>
      {(templates.data?.items.length ?? 0) > 0 && (
        <div className="mt-3 rounded border border-border p-2 text-sm" data-testid="intfw-templates">
          <h4 className="font-semibold">{t('intfw.templates')}</h4>
          <div className="mt-2 flex flex-wrap gap-2">
            {templates.data!.items.map((tpl) => (
              <button key={tpl.key} type="button" className="btn text-sm" data-testid={`intfw-template-${tpl.key}`}
                disabled={applyTemplate.isPending}
                title={`${tpl.deployment_modes.join('/')} · ${tpl.scopes.map((x) => x.name).join(', ')}${tpl.tab ? ` · tab ${tpl.tab}` : ''}${tpl.default_enabled === false ? ' · off by default' : ''}`}
                onClick={() => applyTemplate.mutate(tpl)}>
                {t('intfw.apply_template')}: {i18n.language === 'ar' ? (tpl.label_ar ?? tpl.display_name) : (tpl.label_en ?? tpl.display_name)}
              </button>
            ))}
            <button type="button" className="btn text-sm" data-testid="intfw-expiry-check"
              disabled={expiryCheck.isPending} onClick={() => expiryCheck.mutate()}>{t('intfw.expiry_check')}</button>
          </div>
        </div>
      )}
      <div className="mt-3 rounded border border-border p-2 text-sm" data-testid="intfw-subscriptions">
        <h4 className="font-semibold">{t('intfw.subscriptions')}</h4>
        {(subscriptions.data?.items.length ?? 0) === 0
          ? <p className="text-mute">{t('intfw.no_subscriptions')}</p>
          : <ul className="mt-1 space-y-1">{subscriptions.data!.items.map((sub) => (
              <li key={sub.id}>{sub.connection_key} · {sub.resource} · {sub.status}
                {sub.expires_at ? ` · ${sub.expires_at}` : ''}
                {sub.last_error ? <span className="text-danger"> · {sub.last_error}</span> : null}</li>
            ))}</ul>}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('intfw.template')}</span>
          <select className="input w-full" data-testid="intfw-template" value={form.template}
            onChange={(e) => {
              const tpl = (list.data.templates ?? []).find((x) => x.id === e.target.value);
              set('template', e.target.value);
              if (tpl) {
                set('provider', tpl.provider); set('display_name', tpl.displayName);
                set('auth_type', tpl.authType); set('hosting_mode', tpl.defaultHostingMode);
                if (tpl.baseUrl) set('base_url', tpl.baseUrl);
                set('test_path', tpl.testPath);
                if (tpl.requiredScopes.length > 0) set('scopes', tpl.requiredScopes.join(' '));
                if (!form.key) set('key', tpl.id);
              }
            }}>
            <option value="">{t('intfw.template_none')}</option>
            {(list.data.templates ?? []).map((tpl) => (
              <option key={tpl.id} value={tpl.id}>{tpl.displayName}</option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('intfw.hosting_mode')}</span>
          <select className="input w-full" value={form.hosting_mode} onChange={(e) => set('hosting_mode', e.target.value)}>
            <option value="">{t('intfw.template_none')}</option>
            <option value="embedded">embedded</option>
            <option value="self_hosted">self_hosted</option>
            <option value="cloud">cloud</option>
          </select>
        </label>
        {field(t('intfw.key'), 'key')}{field(t('intfw.provider'), 'provider')}{field(t('intfw.name'), 'display_name')}
        {field(t('intfw.tenant_id'), 'tenant_id')}{field(t('intfw.account_id'), 'account_id')}
        {field(t('intfw.model'), 'model')}{field(t('intfw.from_address'), 'from_address')}
        {field(t('intfw.bucket'), 'bucket')}{field(t('intfw.region'), 'region')}
        {field(t('intfw.variant'), 'variant')}{field(t('intfw.prefix'), 'prefix')}
        {field(t('intfw.conflict_policy'), 'conflict_policy')}
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('intfw.storage_driver')}</span>
          <Select className="input w-full" data-testid="intfw-storage-driver" value={form.storage_driver}
            onChange={(e) => {
              const driver = STORAGE_DRIVERS[e.target.value];
              set('storage_driver', e.target.value);
              if (driver) {
                set('provider', driver.provider);
                set('display_name', driver.displayName);
                set('auth_type', 'api_key');
                set('hosting_mode', e.target.value === 'azure' || e.target.value === 'gcs' ? 'cloud' : 'self_hosted');
                if (!form.key) set('key', driver.template);
                if (e.target.value === 'sftp' && !form.port) set('port', '22');
                if (e.target.value === 'ftp' && !form.port) set('port', '21');
              }
            }}>
            <option value="">{t('intfw.template_none')}</option>
            <option value="s3">S3 / MinIO</option>
            <option value="azure">Azure Blob</option>
            <option value="gcs">Google Cloud Storage</option>
            <option value="webdav">WebDAV</option>
            <option value="ftp">FTP / FTPS</option>
            <option value="sftp">SFTP</option>
          </Select>
        </label>
        {form.storage_driver === 'azure' && <>{field(t('intfw.account_name'), 'account_name')}{field(t('intfw.container'), 'container')}</>}
        {form.storage_driver === 'gcs' && field(t('intfw.project_id'), 'project_id')}
        {(form.storage_driver === 'ftp' || form.storage_driver === 'sftp') && <>
          {field(t('intfw.host'), 'host')}{field(t('intfw.port'), 'port', 'number')}
          {field(t('intfw.username'), 'username')}{field(t('intfw.base_path'), 'base_path')}
        </>}
        {form.storage_driver === 'sftp' && field(t('intfw.host_key_fingerprint'), 'host_key_fingerprint')}
        {form.storage_driver === 'ftp' && (
          <label className="block text-sm">
            <span className="mb-1 block font-medium">{t('intfw.ftp_tls')}</span>
            <Select className="input w-full" value={form.ftp_tls} onChange={(e) => set('ftp_tls', e.target.value)}>
              <option value="explicit">explicit FTPS (AUTH TLS)</option>
              <option value="implicit">implicit FTPS</option>
            </Select>
          </label>
        )}
        {form.storage_driver && STORAGE_DRIVERS[form.storage_driver] && (<>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid="intfw-storage-inbound"
              checked={form.inbound_enabled}
              onChange={(e) => set('inbound_enabled', e.target.checked)} />
            {t('intfw.inbound_enabled')}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid="intfw-storage-document-store"
              checked={form.document_store}
              onChange={(e) => set('document_store', e.target.checked)} />
            {t('intfw.document_store')}
          </label>
          {form.storage_driver === 's3' && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="intfw-storage-path-style"
                checked={form.path_style}
                onChange={(e) => set('path_style', e.target.checked)} />
              {t('intfw.path_style')}
            </label>
          )}
          <p className="text-sm text-mute" data-testid="intfw-storage-secret-hint">
            {t('intfw.storage_secret_hint')}: <code>{STORAGE_DRIVERS[form.storage_driver]!.secretHint}</code>
          </p>
        </>)}
        {field(t('intfw.webhook_callback'), 'webhook_callback_url')}
        {field(t('intfw.secret_expires'), 'secret_expires_at')}
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('intfw.auth')}</span>
          <Select className="input w-full" value={form.auth_type} onChange={(e) => set('auth_type', e.target.value)}>
            <option value="api_key">api_key</option><option value="oauth2">oauth2</option>
            <option value="webhook">webhook</option><option value="none">none</option>
          </Select>
        </label>
        {field(t('intfw.base'), 'base_url')}{field(t('intfw.test_path'), 'test_path')}
        {form.auth_type === 'api_key' && field(t('intfw.auth_header'), 'auth_header')}
        {form.auth_type === 'oauth2' && <>{field(t('intfw.client_id'), 'client_id')}{field(t('intfw.authorize'), 'authorize_url')}{field(t('intfw.token'), 'token_url')}{field(t('intfw.redirect'), 'redirect_uri')}{field(t('intfw.scopes'), 'scopes')}</>}
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('intfw.field_map')}</span>
          <textarea className="input w-full" rows={3} data-testid="intfw-field-map" placeholder={t('intfw.field_map_hint')}
            value={form.field_map} onChange={(e) => set('field_map', e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{t('intfw.preview_rows')}</span>
          <textarea className="input w-full" rows={3} data-testid="intfw-preview-rows" placeholder={t('intfw.preview_rows_hint')}
            value={form.preview_rows} onChange={(e) => set('preview_rows', e.target.value)} />
        </label>
        {field(t('intfw.circuit_threshold'), 'circuit_threshold', 'number')}
        {field(t('intfw.circuit_open_seconds'), 'circuit_open_seconds', 'number')}
        {field(t('intfw.circuit_half_open_probes'), 'circuit_half_open_probes', 'number')}
        {field(t('intfw.circuit_success_threshold'), 'circuit_success_threshold', 'number')}
        {field(t('intfw.secret'), 'secret', 'password')}{field(t('intfw.reason'), 'reason')}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} />
          <span>{t('intfw.enabled')}</span>
        </label>
      </div>
      <div className="mt-3 flex justify-end">
        <button className="btn btn-primary" disabled={save.isPending || !form.key || form.reason.trim().length < 3}
          onClick={() => save.mutate()}>{t('intfw.save')}</button>
      </div>
      <InboundPanel />
      <SelfHealingPanel />
      {previewResult && (
        <div className="mt-3 rounded border border-border p-2 text-sm" data-testid="intfw-preview-result">
          <strong>{t('intfw.preview_result', { source: previewResult.source, previewed: previewResult.previewed, rejected: previewResult.rejected })}</strong>
          <ul className="mt-1 space-y-1">
            {previewResult.items.map((i) => (
              <li key={i.row}>{i.row}: {i.status}{i.values ? ` ${JSON.stringify(i.values)}` : ''}{i.error ? ` — ${i.error}` : ''}</li>
            ))}
          </ul>
        </div>
      )}
      {(save.isError || act.isError || preview.isError) && (
        <p className="mt-2 text-sm text-danger" role="alert">{errText(save.error ?? act.error ?? preview.error, t)}</p>
      )}
    </div>
  );
}
