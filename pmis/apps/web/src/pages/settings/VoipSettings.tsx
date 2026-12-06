import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useCdrSettings, useRegenCdrToken, useSetCdr, useSetVoipModule, useVoipModule } from '@/api/voip';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/** M6 (migration 2210): Settings → Calls. The module switch (System Admin, reason + If-Match) and the CDR webhook
 * (System Admin; off by default; the token is regenerated and shown once). */

export function VoipModuleSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useVoipModule();
  const set = useSetVoipModule();
  const [reason, setReason] = useState('');
  if (q.isError && q.error instanceof ApiError && q.error.status === 403) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="voip-module-loading" />;
  const cur = q.data;
  return (
    <section className="card space-y-3 p-4" data-testid="page-voip-module">
      <h2 className="font-bold">{t('voip.moduleTitle')}</h2>
      <p className="text-sm text-mute">{t('voip.moduleNote')}</p>
      <p className="text-sm" data-testid="voip-module-state">{t(cur.enabled ? 'voip.moduleOn' : 'voip.moduleOff')}</p>
      <label className="block text-sm">{t('voip.reason')}
        <input className="input mt-1 w-full" data-testid="voip-module-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <button className="btn btn-accent" data-testid="voip-module-toggle" disabled={set.isPending || reason.trim().length < 3}
        onClick={() => set.mutate({ enabled: !cur.enabled, reason, version: cur.version }, { onError: (e) => toast(e.problem.detail ?? e.problem.code), onSuccess: () => setReason('') })}>
        {t(cur.enabled ? 'voip.moduleTurnOff' : 'voip.moduleTurnOn')}
      </button>
    </section>
  );
}

export function VoipCdrSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useCdrSettings();
  const set = useSetCdr();
  const regen = useRegenCdrToken();
  const [reason, setReason] = useState('');
  const [token, setToken] = useState<string | null>(null);
  if (q.isError && q.error instanceof ApiError && q.error.status === 403) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="voip-cdr-loading" />;
  const cur = q.data;
  return (
    <section className="card space-y-3 p-4" data-testid="page-voip-cdr">
      <h2 className="font-bold">{t('voip.cdrTitle')}</h2>
      <p className="text-sm text-mute">{t('voip.cdrNote')}</p>
      <p className="text-sm" data-testid="voip-cdr-state">
        {t(cur.enabled ? 'voip.cdrOn' : 'voip.cdrOff')} · {t(cur.token_set ? 'voip.tokenSet' : 'voip.tokenUnset')}
      </p>
      {token !== null && (
        <p className="rounded border border-amber-500 p-2 font-mono text-sm" data-testid="voip-cdr-token">
          {t('voip.tokenOnce')}: {token}
        </p>
      )}
      <label className="block text-sm">{t('voip.reason')}
        <input className="input mt-1 w-full" data-testid="voip-cdr-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="btn" data-testid="voip-cdr-regen" disabled={regen.isPending || reason.trim().length < 3}
          onClick={() => regen.mutate({ reason }, {
            onSuccess: (r) => { setToken(r.token); setReason(''); },
            onError: (e) => toast(e.problem.detail ?? e.problem.code),
          })}>
          {t('voip.tokenRegen')}
        </button>
        <button className="btn btn-accent" data-testid="voip-cdr-toggle" disabled={set.isPending || reason.trim().length < 3 || (!cur.enabled && !cur.token_set)}
          onClick={() => set.mutate({ enabled: !cur.enabled, reason, version: cur.version }, { onError: (e) => toast(e.problem.detail ?? e.problem.code), onSuccess: () => { setReason(''); setToken(null); } })}>
          {t(cur.enabled ? 'voip.cdrTurnOff' : 'voip.cdrTurnOn')}
        </button>
      </div>
    </section>
  );
}
