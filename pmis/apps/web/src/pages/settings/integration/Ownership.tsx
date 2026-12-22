import { useState } from 'react';
import { Table } from '@/components/Table';
import { useTranslation } from 'react-i18next';
import { useOwnership, useSaveOwnership, type OwnershipRow } from '@/api/integrations';
import { EmptyState, ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Integration > Ownership (21): register > field, owner this system | ERP | shared. Default: this system owns all.
 * Enforced in the record editor, ingest and the outbound build; warn_on_edit flags a warning instead of a refuse.
 */
const OWNERS = ['this_system', 'erp', 'shared'] as const;

export function IntegrationOwnership() {
  const { t } = useTranslation();
  const toast = useToast();
  const [register, setRegister] = useState('');
  const q = useOwnership();
  const save = useSaveOwnership();
  const [draft, setDraft] = useState<OwnershipRow[] | null>(null);
  const [reason, setReason] = useState('');
  const cur = draft ?? q.data?.items ?? [];

  const registers = [...new Set((q.data?.items ?? []).map((r) => r.register_key))].sort();
  const rows = cur.filter((r) => !register || r.register_key === register);
  const base = new Map((q.data?.items ?? []).map((r) => [`${r.register_key}.${r.field}`, r]));
  const changes = cur.filter((r) => { const before = base.get(`${r.register_key}.${r.field}`); return before && (r.owner !== before.owner || r.warn_on_edit !== before.warn_on_edit); });

  return (
    <section className="space-y-3" data-testid="integration-ownership">
      <UnsavedGuard scope="settings" dirty={changes.length > 0 || !!reason.trim()} needsReason label={t('integration.title')} onSave={async (why) => {
        if (!q.data || !changes.length) return false;
        await save.mutateAsync({ rows: changes, reason: why }); setDraft(null); setReason(''); toast(t('integration.done')); return true;
      }} />
      <p className="text-sm text-mute">{t('integration.ownership_hint')}</p>
      <select className="input" data-testid="ownership-register" value={register} onChange={(e) => setRegister(e.target.value)} aria-label={t('integration.filter_register')}>
        <option value="">{t('integration.all_registers')}</option>
        {registers.map((r) => <option key={r} value={r}>{t(`register.${r}`, r)}</option>)}
      </select>
      {q.isLoading ? <LoadingSkeleton /> : q.isError ? <ErrorState onRetry={() => void q.refetch()} /> : !rows.length ? (
        <EmptyState title={t('integration.ownership_empty')} hint={t('integration.ownership_empty_body')} />
      ) : (
        <Table caption={t('integration.title')} className="table" data-testid="integration-ownership-table">
          <thead><tr><th>{t('integration.col_register')}</th><th>{t('integration.col_field')}</th><th>{t('integration.col_owner')}</th><th>{t('integration.col_warn')}</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const idx = cur.indexOf(r);
              return (
                <tr key={`${r.register_key}.${r.field}`} data-testid={`ownership-${r.register_key}-${r.field}`}>
                  <td>{t(`register.${r.register_key}`, r.register_key)}</td>
                  <td className="font-mono text-xs">{r.field}</td>
                  <td>
                    <select className="input" data-testid={`owner-${r.register_key}-${r.field}`} value={r.owner}
                      onChange={(e) => { const d = [...cur]; d[idx] = { ...r, owner: e.target.value as OwnershipRow['owner'] }; setDraft(d); }}>
                      {OWNERS.map((o) => <option key={o} value={o}>{t(`integration.owner_${o}`)}</option>)}
                    </select>
                  </td>
                  <td><input type="checkbox" className="h-4 w-4" data-testid={`warn-${r.register_key}-${r.field}`} checked={r.warn_on_edit}
                    onChange={(e) => { const d = [...cur]; d[idx] = { ...r, warn_on_edit: e.target.checked }; setDraft(d); }} /></td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <input className="input min-w-64 flex-1" data-testid="ownership-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('integration.reason')} aria-label={t('integration.reason')} />
        <button type="button" className="btn btn-accent" data-testid="ownership-save" disabled={!changes.length || reason.trim().length < 3 || save.isPending}
          onClick={() => q.data && save.mutate({ rows: changes, reason: reason.trim() }, { onSuccess: () => { setDraft(null); setReason(''); toast(t('integration.done')); }, onError: (e) => toast(e.message) })}>
          {t('common.save')}
        </button>
      </div>
    </section>
  );
}
