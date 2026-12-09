import { ListChecks, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type ChecklistKind, useAddRecordChecklistItem, useRecordChecklist, useRemoveRecordChecklistItem, useSetRecordChecklistItem } from '@/api/recordChecklist';
import { Link } from 'react-router-dom';
import { fmtDateTime } from '@/lib/time';
import { errText } from './FormDialog';
import { ErrorState, LoadingSkeleton } from './States';

/**
 * UX-6 step 1: the checklist of #812 in a snag or a register record, with the roll-up. Same rule as the parent: whoever may edit the record ticks,
 * adds and removes (`can_edit` from the server). The percent is derived; the weights count only where Settings > Screens lists the kind.
 */
export function RecordChecklistPanel({ kind, entityId }: { kind: ChecklistKind; entityId: string }) {
  const { t, i18n } = useTranslation();
  const q = useRecordChecklist(kind, entityId);
  const add = useAddRecordChecklistItem(kind, entityId);
  const set = useSetRecordChecklistItem(kind, entityId);
  const del = useRemoveRecordChecklistItem(kind, entityId);
  const [label, setLabel] = useState('');
  const [weight, setWeight] = useState('1');
  if (q.isLoading) return <LoadingSkeleton rows={2} testid="rchk-loading" />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} message={q.isError ? errText(q.error, t) : undefined} testid="rchk-error" />;
  const d = q.data;
  const err = add.isError ? add.error : set.isError ? set.error : del.isError ? del.error : null;
  const submit = () => {
    const v = label.trim();
    if (!v) return;
    const w = Number.parseInt(weight, 10);
    add.mutate({ label: v, ...(d.weighted && Number.isInteger(w) ? { weight: Math.min(100, Math.max(1, w)) } : {}) }, { onSuccess: () => { setLabel(''); setWeight('1'); } });
  };
  return (
    <section aria-labelledby={`rchk-${kind}`} data-testid="record-checklist">
      <h3 id={`rchk-${kind}`} className="mb-1 flex items-center gap-1 font-semibold"><ListChecks size={14} aria-hidden />{t('tchk.title')}</h3>
      {d.total > 0 && (
        <div className="mb-2" data-testid="rchk-rollup">
          <div className="h-2 overflow-hidden rounded bg-card2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(d.pct ?? 0)} aria-label={t('rchk.rollup')}>
            <div className="h-2 bg-link" style={{ width: `${Math.round(d.pct ?? 0)}%` }} />
          </div>
          <p className="mt-1 text-sm text-mute" data-testid="rchk-count">{t('rchk.count', { done: d.done, total: d.total, pct: Math.round(d.pct ?? 0) })}</p>
        </div>
      )}
      {d.items.length === 0 && (d.sub_items ?? []).length === 0 && <p className="text-sm text-mute" data-testid="rchk-none">{t('tchk.none')}</p>}
      <ul className="space-y-1">
        {d.items.map((i) => (
          <li key={i.id} className="flex items-start gap-2 border-t border-line py-1" data-testid={`rchk-item-${i.id}`}>
            <input type="checkbox" className="mt-1" checked={i.done} disabled={!d.can_edit || set.isPending} aria-label={i.label}
              data-testid={`rchk-tick-${i.id}`} onChange={(e) => set.mutate({ id: i.id, done: e.target.checked })} />
            <div className="min-w-0 flex-1">
              <span className={i.done ? 'text-mute line-through' : ''}>{i.label}</span>
              {d.weighted && <span className="ms-2 text-xs text-mute" data-testid={`rchk-weight-${i.id}`}>{t('rchk.weight', { n: i.weight })}</span>}
              {i.done && i.done_by && <div className="text-xs text-mute">{t('tchk.ticked_by', { name: i.done_by.display_name, at: i.done_at ? fmtDateTime(i.done_at, i18n.language) : '' })}</div>}
            </div>
            {d.can_edit && <button type="button" className="btn btn-ghost" aria-label={t('tchk.remove')} data-testid={`rchk-remove-${i.id}`} disabled={del.isPending} onClick={() => del.mutate(i.id)}><X size={14} /></button>}
          </li>
        ))}
      </ul>
      {(d.sub_items ?? []).length > 0 && (
        <div className="mt-2" data-testid="rchk-sub">
          <h4 className="text-sm font-semibold">{t('rchk.sub_title')}</h4>
          <ul className="space-y-1">
            {(d.sub_items ?? []).map((x) => (
              <li key={`${x.link_type}:${x.kind}:${x.id}`} className="flex items-center gap-2 border-t border-line py-1" data-testid={`rchk-sub-${x.id}`}>
                <input type="checkbox" checked={x.done} readOnly disabled aria-label={x.label} />
                <span className="min-w-0 flex-1">
                  {x.href ? <Link className="text-link" to={x.href}>{x.label}</Link> : x.label}
                  <span className="ms-2 text-xs text-mute">{i18n.language === 'ar' ? x.link_name_ar : x.link_name_en}</span>
                </span>
                {x.state && <span className="chip" data-testid={`rchk-sub-state-${x.id}`}>{x.state}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {d.can_edit && (
        <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <input className="input flex-1" data-testid="rchk-label" maxLength={200} value={label} placeholder={t('tchk.placeholder')} aria-label={t('tchk.placeholder')} onChange={(e) => setLabel(e.target.value)} />
          {d.weighted && <input className="input w-20" type="number" min={1} max={100} data-testid="rchk-weight" value={weight} aria-label={t('rchk.weight_label')} onChange={(e) => setWeight(e.target.value)} />}
          <button type="submit" className="btn" data-testid="rchk-add" disabled={add.isPending || !label.trim()}><Plus size={14} />{t('tchk.add')}</button>
        </form>
      )}
      {err && <p role="alert" className="mt-2 text-sm text-lateInk" data-testid="rchk-error-msg">{errText(err, t)}</p>}
    </section>
  );
}
