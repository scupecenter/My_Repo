import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useIntegrationsGlobal, useSaveIntegrationsGlobal, type IntegrationsGlobal } from '@/api/integrations';
import { ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Integration > Global settings: the tab-level defaults of the Settings matrix (spec erp-linkage). Every value is a
 * stored setting - nothing hardcoded. One save of the whole document, with a reason and If-Match (admin_save_integrations_global).
 * A link overrides any of these per field.
 */
type F = { path: string; type: 'bool' | 'int' | 'enum' | 'str'; min?: number; max?: number; options?: string[] };
const FIELDS: F[] = [
  { path: 'skew_seconds', type: 'int', min: 30, max: 900 },
  { path: 'idempotency_window_hours', type: 'int', min: 1, max: 720 },
  { path: 'retry.max_attempts', type: 'int', min: 0, max: 20 },
  { path: 'retry.backoff', type: 'enum', options: ['fixed', 'exponential'] },
  { path: 'retry.base_seconds', type: 'int', min: 5, max: 3600 },
  { path: 'retry.jitter', type: 'bool' },
  { path: 'dlq_retention_days', type: 'int', min: 7, max: 730 },
  { path: 'mapping_max_entries', type: 'int', min: 1, max: 200 },
  { path: 'value_maps_max_entries', type: 'int', min: 1, max: 100000 },
  { path: 'journal_retention_days', type: 'int', min: 30, max: 1095 },
  { path: 'journal_page_size', type: 'int', min: 10, max: 500 },
  { path: 'conflicts_retention_days', type: 'int', min: 30, max: 1095 },
  { path: 'rollback_window_days', type: 'int', min: 1, max: 365 },
  { path: 'identities_max_per_link', type: 'int', min: 1, max: 50 },
  { path: 'identities_expiry_days', type: 'int', min: 1, max: 1095 },
  { path: 'identities_rate_per_min', type: 'int', min: 1, max: 600 },
  { path: 'keys_max_active', type: 'int', min: 1, max: 5 },
  { path: 'credential_expiry_days', type: 'int', min: 1, max: 180 },
  { path: 'health.dead_threshold', type: 'int', min: 0, max: 1000 },
  { path: 'health.failure_rate_pct', type: 'int', min: 1, max: 100 },
  { path: 'health.no_success_hours', type: 'int', min: 1, max: 720 },
  { path: 'correlation_header', type: 'str' },
  { path: 'outbox.enabled', type: 'bool' },
  { path: 'outbox.retention_days', type: 'int', min: 7, max: 365 },
  { path: 'subscription_api_enabled', type: 'bool' },
  { path: 'feed_page_cap', type: 'int', min: 100, max: 5000 },
  { path: 'currency_precision', type: 'int', min: 0, max: 6 },
];

const get = (o: Record<string, unknown>, path: string): unknown => path.split('.').reduce<unknown>((x, k) => (x as Record<string, unknown>)?.[k], o);
const setPath = (o: Record<string, unknown>, path: string, v: unknown) => {
  const ks = path.split('.');
  let cur = o;
  for (const k of ks.slice(0, -1)) cur = cur[k] as Record<string, unknown>;
  cur[ks[ks.length - 1]] = v;
};

export function IntegrationGlobalSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useIntegrationsGlobal();
  const save = useSaveIntegrationsGlobal();
  const [draft, setDraft] = useState<IntegrationsGlobal | null>(null);
  const [reason, setReason] = useState('');
  const cur = draft ?? q.data ?? null;

  if (q.isLoading) return <LoadingSkeleton />;
  if (q.isError || !cur) return <ErrorState onRetry={() => void q.refetch()} />;

  const dirty = JSON.stringify({ ...cur, version: 0 }) !== JSON.stringify({ ...q.data, version: 0 });
  const keyOf = (p: string) => p.replace(/\./g, '_');
  return (
    <section className="card space-y-3 p-4" data-testid="integration-global-settings">
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('integration.title')} onSave={async (why) => { await save.mutateAsync({ value: cur, reason: why }); setDraft(null); setReason(''); toast(t('integration.done')); return true; }} />
      <p className="text-sm text-mute">{t('integration.global_hint')}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {FIELDS.map((f) => {
          const v = get(cur as unknown as Record<string, unknown>, f.path);
          const setV = (nv: unknown) => { const d = structuredClone(cur) as unknown as Record<string, unknown>; setPath(d, f.path, nv); setDraft(d as unknown as IntegrationsGlobal); };
          return (
            <label key={f.path} className="flex items-center justify-between gap-2 text-sm" data-testid={`integration-global-${keyOf(f.path)}`}>
              <span>{t(`integration.g_${keyOf(f.path)}`)}</span>
              {f.type === 'bool' ? (
                <input type="checkbox" className="h-4 w-4" checked={!!v} onChange={(e) => setV(e.target.checked)} />
              ) : f.type === 'enum' ? (
                <select className="input w-40" value={String(v)} onChange={(e) => setV(e.target.value)}>
                  {(f.options ?? []).map((o) => <option key={o} value={o}>{t(`integration.opt_${o}`, o)}</option>)}
                </select>
              ) : (
                <input type="number" className="input w-28" value={Number(v)} min={f.min} max={f.max} onChange={(e) => setV(Number(e.target.value))} />
              )}
            </label>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <input className="input min-w-64 flex-1" data-testid="integration-global-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('integration.reason')} aria-label={t('integration.reason')} />
        <button type="button" className="btn btn-accent" data-testid="integration-global-save" disabled={!dirty || !reason.trim() || save.isPending}
          onClick={() => save.mutate({ value: cur, reason: reason.trim() }, { onSuccess: () => { setDraft(null); setReason(''); toast(t('integration.done')); }, onError: (e) => toast(e.message) })}>
          {t('common.save')}
        </button>
      </div>
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ value: cur, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
    </section>
  );
}
