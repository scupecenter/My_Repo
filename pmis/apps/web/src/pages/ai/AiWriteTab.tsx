import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAiWriteDecide, useAiWritePropose, useAiWriteRequests, useAiWriteState, WRITE_SCOPES, type AiWriteScope } from '@/api/ai';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { Select } from '@/components/ui/Select';

const IDS = ['register_key', 'record_id', 'task_id', 'slot_id'] as const;

/**
 * AI write tab (migration 2020). The model only proposes: it turns the instruction into one request of a closed kind. The
 * screen shows what would change before anything runs; the person who asked approves or rejects; an approved proposal runs
 * through the existing screens' own checks as that person. Nothing changes permissions, roles, settings, security or locks.
 */
export function AiWriteTab() {
  const { t } = useTranslation();
  const state = useAiWriteState(), list = useAiWriteRequests();
  const pendingList = useAiWriteRequests(true);
  const propose = useAiWritePropose(), approve = useAiWriteDecide('approve'), reject = useAiWriteDecide('reject'), second = useAiWriteDecide('second');
  const [scope, setScope] = useState<AiWriteScope>('comments');
  const [instruction, setInstruction] = useState('');
  const [target, setTarget] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const usable = WRITE_SCOPES.filter((s) => state.data?.scopes[s]);
  if (!state.data) return <QueryFallback queries={[state]} />;
  if (!state.data.can_write) return <p className="card p-3 text-sm" data-testid="aiw-off">{t('aiwrite.off')}</p>;
  const clean = Object.fromEntries(IDS.map((k) => [k, (target[k] ?? '').trim()]).filter(([, v]) => v));
  const submit = () => propose.mutate({ scope, client_id: crypto.randomUUID(), instruction: instruction.trim(), target: clean }, { onSuccess: () => setInstruction('') });
  return (
    <div className="space-y-3" data-testid="aiw">
      <p className="text-sm text-mute">{t('aiwrite.note')}</p>
      <div className="card space-y-2 p-3">
        <Select className="input" data-testid="aiw-scope" value={scope} onChange={(e) => setScope(e.target.value as AiWriteScope)}>
          {usable.map((s) => <option key={s} value={s}>{t(`aiwrite.scope_${s}`)}</option>)}
        </Select>
        {IDS.map((k) => <input key={k} className="input w-full" dir="ltr" data-testid={`aiw-${k}`} placeholder={t(`aiwrite.t_${k}`)} aria-label={t(`aiwrite.t_${k}`)} value={target[k] ?? ''} onChange={(e) => setTarget({ ...target, [k]: e.target.value })} />)}
        <textarea className="input w-full" rows={3} maxLength={4000} data-testid="aiw-instruction" placeholder={t('aiwrite.instruction')} aria-label={t('aiwrite.instruction')} value={instruction} onChange={(e) => setInstruction(e.target.value)} />
        <button type="button" className="btn btn-primary" data-testid="aiw-propose" disabled={propose.isPending || instruction.trim().length < 3 || !usable.includes(scope)} onClick={submit}>{t('aiwrite.propose')}</button>
        {propose.isError && <p className="text-sm text-danger" role="alert" data-testid="aiw-error">{errText(propose.error, t)}</p>}
      </div>
      <input className="input w-full" data-testid="aiw-reason" placeholder={t('aiwrite.reason')} aria-label={t('aiwrite.reason')} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} />
      <ul className="space-y-2" data-testid="aiw-list">
        {(list.data?.items ?? []).map((r) => (
          <li key={r.id} className="card space-y-1 p-3" data-testid={`aiw-row-${r.id}`}>
            <p className="font-medium">{t(`aiwrite.scope_${r.scope}`)} · <span data-testid={`aiw-status-${r.id}`}>{t(`aiwrite.status_${r.status}`)}</span></p>
            {r.dry_run && <pre className="whitespace-pre-wrap text-sm" dir="ltr" data-testid={`aiw-dry-${r.id}`}>{JSON.stringify(r.dry_run, null, 2)}</pre>}
            {r.status === 'failed' && <p className="text-sm text-danger">{r.error_code}</p>}
            {r.status === 'proposed' && (state.data.second_approver === true || (state.data.maker_checker_scopes ?? []).includes(r.scope)) && !r.second_approved && <p className="text-sm" data-testid={`aiw-needs-second-${r.id}`}>{t('aiwrite.needs_second')}</p>}
            {r.status === 'proposed' && (
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-primary" data-testid={`aiw-approve-${r.id}`} disabled={approve.isPending || ((state.data.second_approver === true || (state.data.maker_checker_scopes ?? []).includes(r.scope)) && !r.second_approved) || (state.data.require_reason === true && reason.trim().length < 3)} onClick={() => approve.mutate({ id: r.id, reason: reason.trim() || undefined })}>{t('aiwrite.approve')}</button>
                <button type="button" className="btn" data-testid={`aiw-reject-${r.id}`} disabled={reject.isPending || (state.data.require_reason === true && reason.trim().length < 3)} onClick={() => reject.mutate({ id: r.id, reason: reason.trim() || undefined })}>{t('aiwrite.reject')}</button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {(state.data.second_approver === true || (state.data.maker_checker_scopes ?? []).length > 0) && (pendingList.data?.items.length ?? 0) > 0 && (
        <div className="space-y-2" data-testid="aiw-pending">
          <h3 className="font-medium">{t('aiwrite.pending_title')}</h3>
          <ul className="space-y-2">
            {(pendingList.data?.items ?? []).map((r) => (
              <li key={r.id} className="card space-y-1 p-3" data-testid={`aiw-pend-${r.id}`}>
                <p className="font-medium">{t(`aiwrite.scope_${r.scope}`)}</p>
                {r.dry_run && <pre className="whitespace-pre-wrap text-sm" dir="ltr">{JSON.stringify(r.dry_run, null, 2)}</pre>}
                <button type="button" className="btn btn-primary" data-testid={`aiw-second-${r.id}`} disabled={second.isPending} onClick={() => second.mutate({ id: r.id }, { onSuccess: () => void pendingList.refetch() })}>{t('aiwrite.second')}</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
