import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  useConfirmAiAction, useEditAiAction, useRejectAiAction, useUndoAiAction,
  type AiActionChange, type AiActionProposal,
} from '@/api/aiActions';
import { errText } from '@/components/FormDialog';
import { StatusChip } from '@/components/ui/StatusChip';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * The unified Action Proposal Card (governed AI actions): every capability the
 * model can propose renders through this one card, in Arabic RTL and English
 * LTR alike (logical classes only, existing tokens/classes — no parallel
 * design system). It shows the title with its low/medium risk badge, the
 * Before -> After preview, the source record and the citations the model
 * read, and the proposal expiry countdown. Approve & Execute is disabled
 * while executing and always sends the same idempotency_key on a retry; Edit
 * changes the After values before anything runs; Reject takes an optional
 * reason. After a reversible execution an Undo button lives inside the undo
 * window and then disappears.
 */

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

function remainingLabel(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Field-level preview: the server's changes[], else a shallow diff of before/after objects. */
export function proposalChanges(p: AiActionProposal): AiActionChange[] {
  if (p.changes?.length) return p.changes;
  if (isRecord(p.before) || isRecord(p.after)) {
    const before = isRecord(p.before) ? p.before : {};
    const after = isRecord(p.after) ? p.after : {};
    const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    return fields
      .filter((f) => JSON.stringify(before[f] ?? null) !== JSON.stringify(after[f] ?? null))
      .map((f) => ({ field: f, before: before[f] ?? null, after: after[f] ?? null }));
  }
  if (p.before !== undefined || p.after !== undefined) return [{ field: 'value', before: p.before ?? null, after: p.after ?? null }];
  return [];
}

function undoDeadline(p: AiActionProposal): number | null {
  if (p.undo_deadline) {
    const t = Date.parse(p.undo_deadline);
    return Number.isNaN(t) ? null : t;
  }
  if (p.executed_at && p.undo_window_minutes) {
    const t = Date.parse(p.executed_at);
    return Number.isNaN(t) ? null : t + p.undo_window_minutes * 60_000;
  }
  return null;
}

export function AiActionProposalCard({ proposal, onUpdated }: {
  proposal: AiActionProposal;
  onUpdated?: (p: AiActionProposal) => void;
}) {
  const { t, i18n } = useTranslation();
  const confirm = useConfirmAiAction();
  const edit = useEditAiAction();
  const reject = useRejectAiAction();
  const undo = useUndoAiAction();
  const [override, setOverride] = useState<AiActionProposal | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [afterJson, setAfterJson] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  // One key per intent for the life of the card: a retry after a lost response
  // replays the same key, so the server executes (or undoes) at most once.
  const confirmKey = useRef<string | null>(null);
  const undoKey = useRef<string | null>(null);
  const keyOf = (ref: { current: string | null }) => (ref.current ??= crypto.randomUUID());

  const p = override ?? proposal;
  const changes = useMemo(() => proposalChanges(p), [p]);
  const proposed = p.status === 'proposed';
  const executing = p.status === 'executing' || confirm.isPending;
  const executed = p.status === 'executed' || p.status === 'applied';
  const expiresAt = p.expires_at ? Date.parse(p.expires_at) : Number.NaN;
  const deadline = undoDeadline(p);
  const now = useNow((proposed && !Number.isNaN(expiresAt)) || (executed && deadline !== null));
  const expired = proposed && !Number.isNaN(expiresAt) && expiresAt <= now;
  const undoLeft = deadline === null ? null : deadline - now;
  const proposalOnly = p.proposal_only === true;
  const canUndo = executed && p.reversible === true && p.undo_status !== 'undone' && undoLeft !== null && undoLeft > 0;
  const arrow = i18n.language === 'ar' ? '←' : '→';
  const busy = confirm.isPending || edit.isPending || reject.isPending || undo.isPending;
  const actionError = confirm.error ?? edit.error ?? reject.error ?? undo.error;

  const apply = (next: AiActionProposal) => { setOverride(next); onUpdated?.(next); };
  const format = (v: unknown): string => {
    if (v === null || v === undefined || v === '') return '—';
    if (typeof v === 'boolean') return v ? t('common.yes') : t('common.no');
    if (typeof v === 'object') return JSON.stringify(v);
    return String(v);
  };
  const draftText = (c: AiActionChange) => (typeof c.after === 'object' && c.after !== null ? JSON.stringify(c.after) : String(c.after ?? ''));
  const startEdit = () => {
    setDraft(Object.fromEntries(changes.map((c) => [c.field, draftText(c)])));
    setAfterJson(changes.length ? '' : JSON.stringify(p.after ?? null, null, 2));
    setEditError(null);
    setEditing(true);
  };
  const parseDraft = (c: AiActionChange, text: string): unknown => {
    if (typeof c.after === 'number') return Number(text);
    if (typeof c.after === 'boolean') return text.trim().toLowerCase() === 'true';
    if (typeof c.after === 'object' && c.after !== null) return JSON.parse(text) as unknown;
    return text;
  };
  const saveEdit = () => {
    try {
      if (changes.length) {
        const next = changes.map((c) => ({ ...c, after: parseDraft(c, draft[c.field] ?? draftText(c)) }));
        edit.mutate({ id: p.id, changes: next }, { onSuccess: (r) => { apply(r); setEditing(false); } });
      } else {
        const after = JSON.parse(afterJson) as unknown;
        edit.mutate({ id: p.id, after }, { onSuccess: (r) => { apply(r); setEditing(false); } });
      }
    } catch {
      setEditError(t('aiactions.edit_bad_json'));
    }
  };

  return (
    <article className="card space-y-3 p-3" data-testid={`aiact-card-${p.id}`} aria-label={p.title}>
      <UnsavedGuard scope="inline" dirty={editing} label={p.title} />
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium">{p.title}</h3>
        <StatusChip tone={p.risk === 'low' ? 'done' : 'wait'} data-testid={`aiact-risk-${p.id}`}>
          {t(`aiactions.risk_${p.risk}`)}
        </StatusChip>
        {proposalOnly && (
          <StatusChip tone="wait" data-testid={`aiact-proposal-only-${p.id}`}>{t('aiactions.proposal_only')}</StatusChip>
        )}
        <StatusChip tone={executed ? 'done' : p.status === 'failed' || p.status === 'undo_failed' ? 'late' : 'plain'} data-testid={`aiact-status-${p.id}`}>
          {expired ? t('aiactions.status_expired') : t(`aiactions.status_${p.status}`, { defaultValue: p.status })}
        </StatusChip>
        {proposed && !Number.isNaN(expiresAt) && (
          <span className="ms-auto text-xs text-mute" role="timer" data-testid={`aiact-expiry-${p.id}`}>
            {expired
              ? t('aiactions.expired')
              : t('aiactions.expires_in', { time: remainingLabel(expiresAt - now), at: fmtDateTime(p.expires_at, i18n.language) })}
          </span>
        )}
      </div>

      <p className="text-xs text-mute" data-testid={`aiact-meta-${p.id}`}>
        {t('aiactions.capability')}: <span dir="ltr">{p.capability}</span>
        {p.mode && <> · {t('aiactions.mode')}: {t(`aiactions.mode_${p.mode}`, { defaultValue: p.mode })}</>}
        {p.project_id && <> · {t('aiactions.project')}: <span dir="ltr">{p.project_id}</span></>}
        {p.reversible !== undefined && <> · {p.reversible ? t('aiactions.reversible') : t('aiactions.not_reversible')}</>}
      </p>

      {changes.length > 0 ? (
        <div className="overflow-x-auto rounded border border-line text-sm" data-testid={`aiact-preview-${p.id}`} role="table" aria-label={t('aiactions.preview')}>
          <div className="grid grid-cols-[1fr_1fr_auto_1fr] text-start text-xs text-mute" role="row">
            <span className="p-2 font-medium" role="columnheader">{t('aiactions.field')}</span>
            <span className="p-2 font-medium" role="columnheader">{t('aiactions.before')}</span>
            <span className="p-2" aria-hidden="true" />
            <span className="p-2 font-medium" role="columnheader">{t('aiactions.after')}</span>
          </div>
          {changes.map((c) => (
            <div key={c.field} className="grid grid-cols-[1fr_1fr_auto_1fr] border-t border-line" role="row" data-testid={`aiact-change-${p.id}-${c.field}`}>
              <span className="p-2 font-medium" role="rowheader">{c.label ?? c.field}</span>
              <span className="p-2 text-mute" role="cell">{format(c.before)}</span>
              <span className="p-2 text-mute" aria-hidden="true">{arrow}</span>
              <span className="p-2" role="cell">
                {editing ? (
                  <input
                    className="input w-full" data-testid={`aiact-edit-${p.id}-${c.field}`}
                    aria-label={`${t('aiactions.after')}: ${c.label ?? c.field}`}
                    value={draft[c.field] ?? draftText(c)}
                    onChange={(e) => setDraft({ ...draft, [c.field]: e.target.value })}
                  />
                ) : format(c.after)}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-mute" data-testid={`aiact-preview-${p.id}`}>{t('aiactions.no_preview')}</p>
      )}

      {editing && changes.length === 0 && (
        <label className="block space-y-1 text-sm">
          <span>{t('aiactions.after')}</span>
          <textarea className="input w-full" dir="ltr" rows={4} data-testid={`aiact-edit-json-${p.id}`}
            value={afterJson} onChange={(e) => setAfterJson(e.target.value)} />
        </label>
      )}
      {editError && <p className="text-sm text-danger" role="alert" data-testid={`aiact-edit-error-${p.id}`}>{editError}</p>}

      {p.source_record && (
        <p className="text-sm" data-testid={`aiact-source-${p.id}`}>
          <span className="text-mute">{t('aiactions.source_record')}: </span>
          {p.source_record.href
            ? <Link className="underline" to={p.source_record.href}>{p.source_record.display}</Link>
            : p.source_record.display}
        </p>
      )}
      {!!p.citations?.length && (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid={`aiact-citations-${p.id}`}>
          <span className="text-xs text-mute">{t('aiactions.citations')}</span>
          {p.citations.map((c, i) => (
            c.href
              ? <Link key={`${c.entity}-${c.id}-${i}`} className="text-xs underline" to={c.href} title={c.excerpt}>{c.display}</Link>
              : <span key={`${c.entity}-${c.id}-${i}`} className="text-xs" title={c.excerpt}>{c.display}</span>
          ))}
        </div>
      )}

      {p.error && <p className="text-sm text-danger" role="alert" data-testid={`aiact-error-${p.id}`}>{p.error}</p>}
      {actionError && <p className="text-sm text-danger" role="alert" data-testid={`aiact-action-error-${p.id}`}>{errText(actionError, t)}</p>}

      {proposed && !expired && proposalOnly && (
        <p className="text-sm text-mute" data-testid={`aiact-proposal-only-note-${p.id}`}>{t('aiactions.proposal_only_note')}</p>
      )}
      {proposed && !expired && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {!proposalOnly && (
            <button type="button" className="btn btn-primary" data-testid={`aiact-approve-${p.id}`}
              disabled={executing || busy || editing}
              onClick={() => confirm.mutate({ id: p.id, idempotency_key: keyOf(confirmKey) }, { onSuccess: apply })}>
              {executing ? t('aiactions.executing') : t('aiactions.approve_execute')}
            </button>
            )}
            {editing ? (
              <>
                <button type="button" className="btn" data-testid={`aiact-edit-save-${p.id}`} disabled={busy} onClick={saveEdit}>
                  {t('aiactions.edit_save')}
                </button>
                <button type="button" className="btn" data-testid={`aiact-edit-cancel-${p.id}`} disabled={busy}
                  onClick={() => setEditing(false)}>
                  {t('common.cancel')}
                </button>
              </>
            ) : (
              <button type="button" className="btn" data-testid={`aiact-edit-open-${p.id}`} disabled={busy} onClick={startEdit}>
                {t('aiactions.edit_before')}
              </button>
            )}
            <button type="button" className="btn" data-testid={`aiact-reject-${p.id}`} disabled={busy || editing}
              onClick={() => reject.mutate({ id: p.id, reason: reason.trim() || undefined }, { onSuccess: apply })}>
              {t('aiactions.reject')}
            </button>
          </div>
          <input className="input w-full" data-testid={`aiact-reject-reason-${p.id}`} maxLength={1000}
            placeholder={t('aiactions.reject_reason')} aria-label={t('aiactions.reject_reason')}
            value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
      )}

      {canUndo && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn" data-testid={`aiact-undo-${p.id}`} disabled={undo.isPending}
            onClick={() => undo.mutate({ id: p.id, idempotency_key: keyOf(undoKey) }, { onSuccess: apply })}>
            {undo.isPending ? t('aiactions.undoing') : t('aiactions.undo')}
          </button>
          <span className="text-xs text-mute" role="timer" data-testid={`aiact-undo-window-${p.id}`}>
            {t('aiactions.undo_within', { time: remainingLabel(undoLeft ?? 0) })}
          </span>
        </div>
      )}
      {executed && p.reversible && !canUndo && p.undo_status !== 'undone' && (
        <p className="text-xs text-mute" data-testid={`aiact-undo-closed-${p.id}`}>{t('aiactions.undo_closed')}</p>
      )}
    </article>
  );
}
