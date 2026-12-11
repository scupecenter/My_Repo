import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { api, type ApiError } from '@/api/client';
import { LOCK_KINDS, RECORD_LOCK_KINDS, useAllEntityLocks, useDecideUnlock, useUnlockRequests, type OpenLock, type UnlockRequest } from '@/api/entityLocks';
import { useMe } from '@/api/hooks';
import { FormDialog, errText } from '@/components/FormDialog';
import { hasGrant, isAdmin } from '@/lib/perm';

/**
 * Migration 10200 (م-5): the central open-locks list — Settings > Registers > Locks. One list over the one lock store: every open record
 * lock and every open Warehouse/Daily Plan lock, filterable by kind, with the reason, who locked it and when. A row links to its record
 * where the list knows the parent (site, company); a task, a snag or a document carries no parent id in the list output, so those rows
 * have no link yet. Unlock requests wait below for a System Admin to decide.
 */
const KINDS = [...RECORD_LOCK_KINDS, ...LOCK_KINDS];
const linkFor = (l: OpenLock) => (l.kind === 'site' ? `/sites/${l.target_id}` : l.kind === 'company' ? `/companies/${l.target_id}` : null);

export function RecordLocks() {
  const { t } = useTranslation();
  const me = useMe(true).data;
  const qc = useQueryClient();
  const locks = useAllEntityLocks();
  const requests = useUnlockRequests('pending');
  const decide = useDecideUnlock();
  const [kind, setKind] = useState('');
  const [unlocking, setUnlocking] = useState<OpenLock | null>(null);
  const [deciding, setDeciding] = useState<{ req: UnlockRequest; approve: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const mayManage = isAdmin(me) || hasGrant(me, 'administer');
  const unlock = useMutation<unknown, ApiError, { kind: string; id: string; reason: string }>({
    mutationFn: ({ kind: k, id, reason }) => api.del(`/entity-locks/${k}/${id}`, { body: { reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['entity-locks'] }); },
  });
  const rows = (locks.data?.records ?? []).filter((l) => !kind || l.kind === kind);
  return (
    <section className="space-y-4" data-testid="record-locks" aria-label={t('record_locks.title')}>
      <h2 className="text-lg font-semibold">{t('record_locks.title')}</h2>
      <p className="text-sm text-mute">{t('record_locks.note')}</p>
      <label className="flex items-center gap-2 text-sm">
        {t('record_locks.filter_kind')}
        <select className="input max-w-64" data-testid="record-locks-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">{t('record_locks.all_kinds')}</option>
          {KINDS.map((k) => <option key={k} value={k}>{t(`record_locks.kind_${k}`, { defaultValue: k })}</option>)}
        </select>
      </label>
      {locks.isPending && <p className="text-sm text-mute">{t('common.loading')}</p>}
      <table className="w-full text-sm">
        <thead><tr><th className="text-start">{t('record_locks.col_kind')}</th><th className="text-start">{t('record_locks.col_target')}</th><th className="text-start">{t('record_locks.col_reason')}</th><th className="text-start">{t('record_locks.col_by')}</th><th className="text-start">{t('record_locks.col_at')}</th><th /></tr></thead>
        <tbody>
          {rows.map((l) => {
            const link = linkFor(l);
            return (
              <tr key={l.id} data-testid={`record-lock-${l.id}`}>
                <td>{t(`record_locks.kind_${l.kind}`, { defaultValue: l.kind })}</td>
                <td>{link ? <Link className="text-link hover:underline" to={link}>{l.label ?? l.target_id}</Link> : (l.label ?? l.target_id)}</td>
                <td>{l.reason}</td>
                <td>{l.locked_by ?? ''}</td>
                <td>{l.locked_at.slice(0, 10)}</td>
                <td>{mayManage && <button className="btn px-2 py-0.5 text-xs" data-testid={`record-lock-unlock-${l.id}`} onClick={() => { setErr(null); setUnlocking(l); }}>{t('entity_locks.unlock')}</button>}</td>
              </tr>
            );
          })}
          {!rows.length && !locks.isPending && <tr><td colSpan={6} className="text-mute">{t('record_locks.none')}</td></tr>}
        </tbody>
      </table>
      {isAdmin(me) && (
        <section className="space-y-2" data-testid="record-locks-requests" aria-label={t('record_locks.requests_title')}>
          <h3 className="text-sm font-semibold">{t('record_locks.requests_title')}</h3>
          <ul className="space-y-1 text-sm">
            {(requests.data ?? []).map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2" data-testid={`record-lock-request-${r.id}`}>
                <span>{t(`record_locks.kind_${r.kind}`, { defaultValue: r.kind })}</span>
                <span>{r.label ?? r.target_id}</span>
                <span className="text-mute">{r.reason}</span>
                <span className="text-mute">{r.requested_by ?? ''} · {r.requested_at.slice(0, 10)}</span>
                <button className="btn ms-auto px-2 py-0.5 text-xs" data-testid={`record-lock-request-approve-${r.id}`} onClick={() => { setErr(null); setDeciding({ req: r, approve: true }); }}>{t('record_locks.approve')}</button>
                <button className="btn px-2 py-0.5 text-xs" data-testid={`record-lock-request-deny-${r.id}`} onClick={() => { setErr(null); setDeciding({ req: r, approve: false }); }}>{t('record_locks.deny')}</button>
              </li>
            ))}
            {!(requests.data ?? []).length && !requests.isPending && <li className="text-mute">{t('record_locks.no_requests')}</li>}
          </ul>
        </section>
      )}
      {unlocking && (
        <FormDialog open onClose={() => setUnlocking(null)} testid="record-lock-unlock-dialog" busy={unlock.isPending} error={err} title={t('entity_locks.unlock_title')}
          onSubmit={(reason) => unlock.mutate({ kind: unlocking.kind, id: unlocking.target_id, reason }, { onSuccess: () => setUnlocking(null), onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm text-mute">{unlocking.label ?? unlocking.target_id}</p>
        </FormDialog>
      )}
      {deciding && (
        <FormDialog open onClose={() => setDeciding(null)} testid="record-lock-decide-dialog" busy={decide.isPending} error={err} title={t(deciding.approve ? 'record_locks.approve_title' : 'record_locks.deny_title')}
          onSubmit={(reason) => decide.mutate({ id: deciding.req.id, approve: deciding.approve, reason }, { onSuccess: () => setDeciding(null), onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm text-mute">{deciding.req.label ?? deciding.req.target_id} — {deciding.req.reason}</p>
        </FormDialog>
      )}
    </section>
  );
}
