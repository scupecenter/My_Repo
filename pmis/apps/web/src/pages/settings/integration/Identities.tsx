import { useState } from 'react';
import { Table } from '@/components/Table';
import { useTranslation } from 'react-i18next';
import { useCreateIdentity, useIntegrationIdentities, useIntegrationLinks, useRevokeIdentity, type IdentityCreated } from '@/api/integrations';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { ReasonDialog } from '@/pages/integration/shared';
import { fmtTs } from '@/pages/integration/shared';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const DAY_MS = 86_400_000;

function IdentityExpiry({ at, revoked, now }: { at: string; revoked: boolean; now: number }) {
  const { t } = useTranslation();
  const expires = Date.parse(at);
  if (!Number.isFinite(expires)) return <span className="text-mute">{t('integration.identity_expiry_unknown')}</span>;
  const remaining = expires - now;
  return <div className="space-y-1">
    <time dateTime={at} title={at}>{fmtTs(at)}</time>
    {!revoked && <span className={`block w-fit rounded px-1.5 ${remaining <= 0 ? 'bg-badBg text-badInk' : remaining < DAY_MS ? 'bg-waitBg text-waitInk' : 'bg-surface text-mute'}`}>
      {remaining <= 0 ? t('integration.identity_expired') : remaining < DAY_MS ? t('integration.identity_expiry_under_day') : t('integration.identity_expiry_days', { count: Math.floor(remaining / DAY_MS) })}
    </span>}
  </div>;
}

/**
 * Settings > Integration > Identities (28-30): scoped, expiring, IP-restricted machine identities. The secret shows exactly
 * once on create; rotation is a new identity plus revoke of the old. An identity never widens the permission catalogue.
 */
export function IntegrationIdentities() {
  const { t } = useTranslation();
  const toast = useToast();
  const links = useIntegrationLinks();
  const [link, setLink] = useState('');
  const q = useIntegrationIdentities(link);
  const create = useCreateIdentity();
  const revoke = useRevokeIdentity();
  const [form, setForm] = useState({ label: '', prefixes: '', expires_at: '', ip: '' });
  const [reason, setReason] = useState('');
  const [secret, setSecret] = useState<IdentityCreated | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  return (
    <section className="space-y-3" data-testid="integration-identities">
      <UnsavedGuard scope="settings" dirty={!!secret || !!reason.trim() || Object.values(form).some((v) => v.trim())} needsReason label={t('integration.title')} onSave={async (why) => {
        if (!link || !form.label.trim() || !form.expires_at) return secret ? 'stay' : false;
        const r = await create.mutateAsync({ link_id: link, label: form.label.trim(), prefixes: form.prefixes.split(',').map((s) => s.trim()).filter(Boolean), expires_at: new Date(`${form.expires_at}T00:00:00Z`).toISOString(), ip_allowlist: form.ip.split(',').map((s) => s.trim()).filter(Boolean), reason: why });
        setSecret(r); setForm({ label: '', prefixes: '', expires_at: '', ip: '' }); setReason(''); return 'stay';
      }} />
      <div className="flex flex-wrap gap-2">
        <select className="input" data-testid="identities-link" value={link} onChange={(e) => setLink(e.target.value)} aria-label={t('integration.filter_link')}>
          <option value="">{t('integration.all_links')}</option>
          {(links.data?.items ?? []).map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        </select>
      </div>
      {secret && (
        <div className="card space-y-2 border-2 border-waitInk p-4" data-testid="identity-secret">
          <h2 className="font-bold">{t('integration.secret_once_title')}</h2>
          <p className="text-sm text-mute">{t('integration.secret_once_body')}</p>
          <code className="block select-all rounded bg-waitBg p-2 font-mono text-sm" data-testid="identity-secret-value">{secret.secret}</code>
          <button type="button" className="btn" data-testid="identity-secret-done" onClick={() => setSecret(null)}>{t('integration.secret_once_done')}</button>
        </div>
      )}
      <div className="card space-y-2 p-4" data-testid="identity-create">
        <h2 className="font-bold">{t('integration.identity_new')}</h2>
        <label className="block text-sm"><span className="text-mute">{t('integration.col_label')}</span>
          <input className="input mt-1 w-full" data-testid="identity-label" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} /></label>
        <label className="block text-sm"><span className="text-mute">{t('integration.identity_prefixes')}</span>
          <input className="input mt-1 w-full" data-testid="identity-prefixes" value={form.prefixes} onChange={(e) => setForm({ ...form, prefixes: e.target.value })} placeholder="procurement/*, sites/*" /></label>
        <label className="block text-sm"><span className="text-mute">{t('integration.identity_expiry')}</span>
          <input type="date" className="input mt-1" data-testid="identity-expiry" value={form.expires_at} onChange={(e) => setForm({ ...form, expires_at: e.target.value })} /></label>
        <label className="block text-sm"><span className="text-mute">{t('integration.identity_ips')}</span>
          <input className="input mt-1 w-full" data-testid="identity-ips" value={form.ip} onChange={(e) => setForm({ ...form, ip: e.target.value })} placeholder="203.0.113.0/24" /></label>
        <input className="input w-full" data-testid="identity-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('integration.reason')} aria-label={t('integration.reason')} />
        <button type="button" className="btn btn-accent" data-testid="identity-save"
          disabled={!link || !form.label.trim() || !form.expires_at || !reason.trim() || create.isPending}
          onClick={() => create.mutate({ link_id: link, label: form.label.trim(), prefixes: form.prefixes.split(',').map((s) => s.trim()).filter(Boolean), expires_at: new Date(`${form.expires_at}T00:00:00Z`).toISOString(), ip_allowlist: form.ip.split(',').map((s) => s.trim()).filter(Boolean), reason: reason.trim() },
            { onSuccess: (r) => { setSecret(r); setForm({ label: '', prefixes: '', expires_at: '', ip: '' }); setReason(''); }, onError: (e) => toast(e.message) })}>
          {t('integration.identity_create')}
        </button>
        {!link && <p className="text-xs text-mute" data-testid="identity-pick-link">{t('integration.identity_pick_link')}</p>}
      </div>
      {q.isLoading ? <LoadingSkeleton /> : q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : !q.data?.items.length ? (
        <EmptyState title={t('integration.identities_empty')} hint={t('integration.identities_empty_body')} />
      ) : (
        <div className="overflow-x-auto" data-testid="integration-identities-scroll"><Table caption={t('integration.title')} className="table" data-testid="integration-identities-table">
          <thead><tr><th>{t('integration.col_label')}</th><th>{t('integration.identity_prefixes')}</th><th>{t('integration.identity_expiry')}</th><th>{t('integration.identity_ips')}</th><th>{t('integration.col_last_used')}</th><th></th></tr></thead>
          <tbody>
            {q.data.items.map((i) => (
              <tr key={i.id} data-testid={`identity-${i.id}`}>
                <td>{i.label}{i.revoked_at && <span className="ms-1 rounded bg-badBg px-1.5 text-xs text-badInk">{t('integration.identity_revoked')}</span>}</td>
                <td className="font-mono text-xs">{i.prefixes.join(', ') || '-'}</td>
                <td className="text-xs" data-testid={`identity-expiry-${i.id}`}><IdentityExpiry at={i.expires_at} revoked={!!i.revoked_at} now={now} /></td>
                <td className="font-mono text-xs">{i.ip_allowlist.join(', ') || t('integration.identity_any_ip')}</td>
                <td className="text-xs">{fmtTs(i.last_used_at)}</td>
                <td>{!i.revoked_at && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`identity-revoke-${i.id}`} onClick={() => setRevoking(i.id)}>{t('integration.identity_revoke')}</button>}</td>
              </tr>
            ))}
          </tbody>
        </Table></div>
      )}
      <ReasonDialog open={!!revoking} title={t('integration.identity_revoke')} busy={revoke.isPending}
        onConfirm={(r) => { if (!revoking) return; revoke.mutate({ id: revoking, reason: r }, { onSuccess: () => toast(t('integration.done')), onError: (e) => toast(e.message) }); setRevoking(null); }}
        onClose={() => setRevoking(null)} />
    </section>
  );
}

