import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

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
  last_test_status: string | null; last_test_at: string | null; last_test_detail: string | null;
}

const TEXT = {
  en: {
    title: 'Connections (generic framework)', note: 'Enter the provider data and enable. Secrets are stored encrypted, can be rotated, and are never shown again.',
    key: 'Key', provider: 'Provider', name: 'Display name', auth: 'Auth type', base: 'Base URL (https)', testPath: 'Test path',
    clientId: 'OAuth client ID', authorize: 'Authorize URL', token: 'Token URL', redirect: 'Redirect URI', scopes: 'Scopes (space separated)',
    secret: 'Secret / client secret', secretKept: 'Stored — leave empty to keep', enabled: 'Enabled', reason: 'Reason (audited)',
    save: 'Save', test: 'Test connection', rotate: 'Rotate secret', clearSecret: 'Clear secret', stop: 'Stop', connect: 'Connect OAuth', refresh: 'Refresh token',
    on: 'On', off: 'Off', hasSecret: 'Secret stored', oauth: 'OAuth connected', lastTest: 'Last test',
  },
  ar: {
    title: 'الاتصالات (الإطار العام)', note: 'أدخل بيانات المزوّد وفعّل. الأسرار تُحفظ مشفرة ويمكن تدويرها ولا تُعرض أبدًا.',
    key: 'المفتاح', provider: 'المزوّد', name: 'الاسم المعروض', auth: 'نوع المصادقة', base: 'الرابط الأساسي (https)', testPath: 'مسار الاختبار',
    clientId: 'معرّف عميل OAuth', authorize: 'رابط التفويض', token: 'رابط الرمز', redirect: 'رابط الإرجاع', scopes: 'النطاقات (مفصولة بمسافة)',
    secret: 'السر / سر العميل', secretKept: 'محفوظ — اتركه فارغًا للإبقاء', enabled: 'مفعّل', reason: 'السبب (مدقق)',
    save: 'حفظ', test: 'اختبار الاتصال', rotate: 'تدوير السر', clearSecret: 'مسح السر', stop: 'إيقاف', connect: 'ربط OAuth', refresh: 'تجديد الرمز',
    on: 'مفعّل', off: 'مطفأ', hasSecret: 'السر محفوظ', oauth: 'OAuth مرتبط', lastTest: 'آخر اختبار',
  },
} as const;

export function IntegrationFramework() {
  const { t, i18n } = useTranslation();
  const L = i18n.language === 'ar' ? TEXT.ar : TEXT.en;
  const toast = useToast();
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ['integration-connections'], retry: false,
    queryFn: () => api.get<{ items: Connection[] }>('/settings/integrations/connections'),
  });
  const [form, setForm] = useState({
    key: '', provider: '', display_name: '', auth_type: 'api_key', base_url: '', test_path: '/',
    client_id: '', authorize_url: '', token_url: '', redirect_uri: '', scopes: '', secret: '', enabled: false, reason: '',
  });
  const set = (k: string, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));
  const invalidate = () => qc.invalidateQueries({ queryKey: ['integration-connections'] });
  const save = useMutation({
    mutationFn: () => api.put('/settings/integrations/connections', { body: {
      key: form.key, provider: form.provider, display_name: form.display_name, enabled: form.enabled,
      auth_type: form.auth_type,
      config: {
        ...(form.base_url ? { base_url: form.base_url } : {}),
        ...(form.test_path ? { test_path: form.test_path } : {}),
        ...(form.client_id ? { client_id: form.client_id } : {}),
        ...(form.authorize_url ? { authorize_url: form.authorize_url } : {}),
        ...(form.token_url ? { token_url: form.token_url } : {}),
        ...(form.redirect_uri ? { redirect_uri: form.redirect_uri } : {}),
        ...(form.scopes.trim() ? { scopes: form.scopes.trim().split(/\s+/) } : {}),
      },
      ...(form.secret ? { secret: form.secret } : {}),
      reason: form.reason,
    } }),
    onSuccess: async () => { toast(t('settings.audited')); set('secret', ''); await invalidate(); },
  });
  const act = useMutation({
    mutationFn: async ({ key, action }: { key: string; action: 'test' | 'rotate-secret' | 'clear-secret' | 'disable' | 'oauth/start' | 'oauth/refresh' }) => {
      const r = await api.post<Record<string, unknown>>(`/settings/integrations/connections/${key}/${action}`, { body: { reason: form.reason || 'settings action' } });
      if (action === 'oauth/start' && typeof r.authorize_url === 'string') window.location.assign(r.authorize_url);
      return r;
    },
    onSuccess: async () => { toast(t('settings.audited')); await invalidate(); },
  });
  const dirty = form.key !== '' || form.provider !== '' || form.display_name !== '' || form.base_url !== '' || form.secret !== '' || form.reason !== '';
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
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={L.title} onSave={(reason) => new Promise<boolean>((res) => { set('reason', reason); save.mutate(undefined, { onSuccess: () => res(true), onError: () => res(false) }); })} />
      <h3 className="font-semibold">{L.title}</h3>
      <p className="text-sm text-mute">{L.note}</p>
      <div className="mt-3 space-y-2">
        {list.data.items.map((c) => (
          <div key={c.key} className="flex flex-wrap items-center gap-2 rounded border border-border p-2 text-sm" data-testid={`intfw-${c.key}`}>
            <strong>{c.display_name}</strong>
            <span className="text-mute">{c.provider} · {c.auth_type} · {c.enabled ? L.on : L.off}</span>
            {c.has_secret && <span className="text-mute">{L.hasSecret}{c.secret_key_id ? ` (${c.secret_key_id})` : ''}</span>}
            {c.oauth_connected && <span className="text-mute">{L.oauth}</span>}
            {c.last_test_status && <span className="text-mute">{L.lastTest}: {c.last_test_status}</span>}
            <span className="ms-auto flex gap-2">
              <button className="btn" disabled={act.isPending} onClick={() => act.mutate({ key: c.key, action: 'test' })}>{L.test}</button>
              <button className="btn" disabled={act.isPending} onClick={() => act.mutate({ key: c.key, action: 'rotate-secret' })}>{L.rotate}</button>
              <button className="btn" data-testid={`intfw-clear-secret-${c.key}`} disabled={act.isPending || (!c.has_secret && !c.oauth_connected)} onClick={() => act.mutate({ key: c.key, action: 'clear-secret' })}>{L.clearSecret}</button>
              <button className="btn" data-testid={`intfw-stop-${c.key}`} disabled={act.isPending || !c.enabled} onClick={() => act.mutate({ key: c.key, action: 'disable' })}>{L.stop}</button>
              {c.auth_type === 'oauth2' && (
                <>
                  <button className="btn" disabled={act.isPending} onClick={() => act.mutate({ key: c.key, action: 'oauth/start' })}>{L.connect}</button>
                  <button className="btn" disabled={act.isPending} onClick={() => act.mutate({ key: c.key, action: 'oauth/refresh' })}>{L.refresh}</button>
                </>
              )}
            </span>
          </div>
        ))}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {field(L.key, 'key')}{field(L.provider, 'provider')}{field(L.name, 'display_name')}
        <label className="block text-sm">
          <span className="mb-1 block font-medium">{L.auth}</span>
          <select className="input w-full" value={form.auth_type} onChange={(e) => set('auth_type', e.target.value)}>
            <option value="api_key">api_key</option><option value="oauth2">oauth2</option>
            <option value="webhook">webhook</option><option value="none">none</option>
          </select>
        </label>
        {field(L.base, 'base_url')}{field(L.testPath, 'test_path')}
        {form.auth_type === 'oauth2' && <>{field(L.clientId, 'client_id')}{field(L.authorize, 'authorize_url')}{field(L.token, 'token_url')}{field(L.redirect, 'redirect_uri')}{field(L.scopes, 'scopes')}</>}
        {field(L.secret, 'secret', 'password')}{field(L.reason, 'reason')}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} />
          <span>{L.enabled}</span>
        </label>
      </div>
      <div className="mt-3 flex justify-end">
        <button className="btn btn-primary" disabled={save.isPending || !form.key || form.reason.trim().length < 3}
          onClick={() => save.mutate()}>{L.save}</button>
      </div>
      {(save.isError || act.isError) && (
        <p className="mt-2 text-sm text-danger" role="alert">{errText(save.error ?? act.error, t)}</p>
      )}
    </div>
  );
}
