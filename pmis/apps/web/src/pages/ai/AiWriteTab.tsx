import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAiWriteDecide, useAiWritePropose, useAiWriteRequests, useAiWriteState, WRITE_SCOPES, type AiWriteScope } from '@/api/ai';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';

const IDS = ['register_key', 'record_id', 'task_id', 'slot_id'] as const;

/**
 * AI write tab (migration 1663). The model only proposes: it turns the instruction into one request of a closed kind. The
 * screen shows what would change before anything runs; the person who asked approves or rejects; an approved proposal runs
 * through the existing screens' own checks as that person. Nothing changes permissions, roles, settings, security or locks.
 */
export function AiWriteTab() {
  const { t } = useTranslation();
  const state = useAiWriteState(), list = useAiWriteRequests();
  const propose = useAiWritePropose(), approve = useAiWriteDecide('approve'), reject = useAiWriteDecide('reject');
  const [scope, setScope] = useState<AiWriteScope>('comments');
  const [instruction, setInstruction] = useState('');
  const [target, setTarget] = useState<Record<string, string>>({});
  const usable = WRITE_SCOPES.filter((s) => state.data?.scopes[s]);
  if (!state.data) return <QueryFallback queries={[state]} />;
  if (!state.data.can_write) return <p className="card p-3 text-sm" data-testid="aiw-off">{t('aiwrite.off')}</p>;
  const clean = Object.fromEntries(IDS.map((k) => [k, (target[k] ?? '').trim()]).filter(([, v]) => v));
  const submit = () => propose.mutate({ scope, client_id: crypto.randomUUID(), instruction: instruction.trim(), target: clean }, { onSuccess: () => setInstruction('') });
  return (
    <div className="space-y-3" data-testid="aiw">
      <p className="text-sm text-mute">{t('aiwrite.note')}</p>
      <div className="card space-y-2 p-3">
        <select className="input" data-testid="aiw-scope" value={scope} onChange={(e) => setScope(e.target.value as AiWriteScope)}>
          {usable.map((s) => <option key={s} value={s}>{t(`aiwrite.scope_${s}`)}</option>)}
        </select>
        {IDS.map((k) => <input key={k} className="input w-full" dir="ltr" data-testid={`aiw-${k}`} placeholder={t(`aiwrite.t_${k}`)} aria-label={t(`aiwrite.t_${k}`)} value={target[k] ?? ''} onChange={(e) => setTarget({ ...target, [k]: e.target.value })} />)}
        <textarea className="input w-full" rows={3} maxLength={4000} data-testid="aiw-instruction" placeholder={t('aiwrite.instruction')} aria-label={t('aiwrite.instruction')} value={instruction} onChange={(e) => setInstruction(e.target.value)} />
        <button className="btn btn-primary" data-testid="aiw-propose" disabled={propose.isPending || instruction.trim().length < 3 || !usable.includes(scope)} onClick={submit}>{t('aiwrite.propose')}</button>
        {propose.isError && <p className="text-sm text-danger" role="alert" data-testid="aiw-error">{errText(propose.error, t)}</p>}
      </div>
      <ul className="space-y-2" data-testid="aiw-list">
        {(list.data?.items ?? []).map((r) => (
          <li key={r.id} className="card space-y-1 p-3" data-testid={`aiw-row-${r.id}`}>
            <p className="font-medium">{t(`aiwrite.scope_${r.scope}`)} · <span data-testid={`aiw-status-${r.id}`}>{t(`aiwrite.status_${r.status}`)}</span></p>
            {r.dry_run && <pre className="whitespace-pre-wrap text-sm" dir="ltr" data-testid={`aiw-dry-${r.id}`}>{JSON.stringify(r.dry_run, null, 2)}</pre>}
            {r.status === 'failed' && <p className="text-sm text-danger">{r.error_code}</p>}
            {r.status === 'proposed' && (
              <div className="flex gap-2">
                <button className="btn btn-primary" data-testid={`aiw-approve-${r.id}`} disabled={approve.isPending} onClick={() => approve.mutate({ id: r.id })}>{t('aiwrite.approve')}</button>
                <button className="btn" data-testid={`aiw-reject-${r.id}`} disabled={reject.isPending} onClick={() => reject.mutate({ id: r.id })}>{t('aiwrite.reject')}</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
