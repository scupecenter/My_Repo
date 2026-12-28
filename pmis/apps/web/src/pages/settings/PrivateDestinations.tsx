import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  usePrivateDestinations, useSavePrivateDestinations, useTestPrivateDestination,
  type PrivateDestinationRow,
} from '@/api/privateDestinations';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Security "Private destinations" (INT-04): admin rows opening
 * exactly one on-premise host/CIDR for named connector kinds through the
 * pinned transport. The mTLS key is typed once, sealed on save, never shown.
 * Test checks the row through the pinned transport before activation.
 */
export function PrivateDestinations() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePrivateDestinations();
  const save = useSavePrivateDestinations();
  const test = useTestPrivateDestination();
  const [draft, setDraft] = useState<PrivateDestinationRow[] | null>(null);
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<string | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="private-destinations-loading" />;
  const rows = draft ?? q.data.rows;
  const set = (i: number, patch: Partial<PrivateDestinationRow>) =>
    setDraft(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const runTest = (r: PrivateDestinationRow) => {
    const url = `https://${r.host.includes('/') ? '' : r.host}${r.port ? `:${r.port}` : ''}/`;
    if (!r.host || r.host.includes('/')) { setResult(t('privdest.test_host')); return; }
    test.mutate({ url, kind: r.kinds?.[0] ?? 'integration' }, {
      onSuccess: (x) => setResult(`${x.ok ? t('privdest.test_ok') : t('privdest.test_fail')}: ${x.detail}`),
      onError: () => setResult(t('privdest.test_fail')),
    });
  };
  return (
    <section className="card space-y-3 p-4" data-testid="page-private-destinations">
      {/* Decision 11: the draft (incl. a typed-once mTLS key) is asked about before leaving; Save asks for the reason */}
      <UnsavedGuard scope="settings" dirty={draft !== null || reason !== ''} needsReason label={t('privdest.title')}
        onSave={async (saveReason) => {
          try {
            await save.mutateAsync({ rows, reason: saveReason });
            toast(t('settings.audited')); setDraft(null); setReason('');
            return true;
          } catch { return false; }
        }} />
      <div>
        <h2 className="font-bold">{t('privdest.title')}</h2>
        <p className="text-sm text-mute">{t('privdest.note')}</p>
      </div>
      {rows.length === 0 && <p className="text-sm text-mute" data-testid="privdest-empty">{t('privdest.empty')}</p>}
      {rows.map((r, i) => (
        <div key={i} className="space-y-2 rounded border border-line p-3" data-testid={`privdest-row-${i}`}>
          <div className="grid gap-2 md:grid-cols-4">
            <label className="text-sm">{t('privdest.host')}
              <input className="input w-full" data-testid={`privdest-host-${i}`} value={r.host}
                onChange={(e) => set(i, { host: e.target.value })} placeholder="10.20.0.0/16" /></label>
            <label className="text-sm">{t('privdest.port')}
              <input className="input w-full" type="number" value={r.port ?? ''}
                onChange={(e) => set(i, { port: e.target.value ? Number(e.target.value) : undefined })} /></label>
            <label className="text-sm">{t('privdest.kinds')}
              <input className="input w-full" value={(r.kinds ?? []).join(',')}
                onChange={(e) => set(i, { kinds: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })}
                placeholder={q.data.kinds.join(',')} /></label>
            <label className="text-sm">{t('privdest.owner')}
              <input className="input w-full" value={r.owner ?? ''} onChange={(e) => set(i, { owner: e.target.value })} /></label>
            <label className="text-sm">{t('privdest.expires')}
              <input className="input w-full" type="date" value={(r.expires_at ?? '').slice(0, 10)}
                onChange={(e) => set(i, { expires_at: e.target.value || undefined })} /></label>
            <label className="text-sm">{t('privdest.ca')}
              <textarea className="input w-full" rows={2} value={r.ca_pem ?? ''}
                onChange={(e) => set(i, { ca_pem: e.target.value || undefined })} /></label>
            <label className="text-sm">{t('privdest.mtls_cert')}
              <textarea className="input w-full" rows={2} value={r.mtls_cert_pem ?? ''}
                onChange={(e) => set(i, { mtls_cert_pem: e.target.value || undefined })} /></label>
            <label className="text-sm">{t('privdest.mtls_key')}{r.has_mtls_key ? ` (${t('privdest.mtls_key_set')})` : ''}
              <textarea className="input w-full" rows={2} value={r.mtls_key ?? ''} autoComplete="off"
                onChange={(e) => set(i, { mtls_key: e.target.value || undefined })} /></label>
          </div>
          <div className="flex gap-2">
            <button className="btn" data-testid={`privdest-test-${i}`} disabled={test.isPending} onClick={() => runTest(r)}>
              {t('privdest.test')}</button>
            <button className="btn" data-testid={`privdest-remove-${i}`}
              onClick={() => setDraft(rows.filter((_, j) => j !== i))}>{t('privdest.remove')}</button>
          </div>
        </div>
      ))}
      {result && <p className="text-sm" data-testid="privdest-result">{result}</p>}
      <div className="flex flex-wrap items-end gap-2">
        <button className="btn" data-testid="privdest-add"
          onClick={() => setDraft([...rows, { host: '', kinds: [] }])}>{t('privdest.add')}</button>
        <label className="text-sm">{t('privdest.reason')}
          <input className="input" data-testid="privdest-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <button className="btn btn-accent" data-testid="privdest-save" disabled={save.isPending || reason.trim().length < 3}
          onClick={() => save.mutate({ rows, reason }, {
            onSuccess: () => { toast(t('settings.audited')); setDraft(null); setReason(''); },
          })}>{t('common.save')}</button>
      </div>
    </section>
  );
}
