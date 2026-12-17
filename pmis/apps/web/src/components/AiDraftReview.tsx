import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Ai48Client, Ai48Field, Ai48Op, Ai48Record } from '@/api/ai48';

interface AiDraftDiffRow { field: string; before: string | null; after: string }

interface DraftSessionPayload {
  session?: {
    draft?: {
      state?: string;
      requestedBy?: string;
      proposal?: { kind?: string; title?: string; sources?: string[]; evidence?: string[] };
      diff?: AiDraftDiffRow[];
      audit?: Array<{ action: string; actorId: string; at: string }>;
    };
    participants?: string[];
    generatedByAi?: boolean;
  };
}

/** Visual before/after diff: removed values struck through in red,
 * proposed values in green, unchanged context named plainly. */
export function AiDraftDiffTable({ rows, fieldLabel }: {
  rows: AiDraftDiffRow[];
  fieldLabel?: (field: string) => string;
}) {
  const { t } = useTranslation();
  if (!rows.length) return <p data-testid="ai-draft-diff-empty">{t('ai48.draft_diff_empty')}</p>;
  return (
    <div role="table" data-testid="ai-draft-diff" className="w-full text-sm">
      <div role="row" className="grid grid-cols-3 font-semibold">
        <span role="columnheader" className="text-start">{t('ai48.draft_field')}</span>
        <span role="columnheader" className="text-start">{t('ai48.draft_before')}</span>
        <span role="columnheader" className="text-start">{t('ai48.draft_after')}</span>
      </div>
      {rows.map((row) => (
        <div role="row" key={row.field} data-testid={`ai-draft-diff-${row.field}`} className="grid grid-cols-3">
          <span role="cell" className="font-semibold">{fieldLabel ? fieldLabel(row.field) : row.field}</span>
          <span role="cell" className="bg-red-50 text-red-900 line-through dark:bg-red-950 dark:text-red-100">
            {row.before ?? '—'}
          </span>
          <span role="cell" className="bg-green-50 text-green-900 dark:bg-green-950 dark:text-green-100">
            {row.after}
          </span>
        </div>
      ))}
    </div>
  );
}

const ACTIONS = ['review', 'approve', 'reject', 'undo', 'publish'] as const;

/**
 * Dedicated AI draft review screen (PLC-031) on the WBS completion
 * surface: persisted multi-step sessions with a visual diff, cited
 * sources, the audit step log and Review/Approve/Reject/Undo/Publish
 * actions. Every action names the session and the version read
 * (optimistic concurrency) with a deterministic idempotency key, so
 * a double click replays instead of applying twice. Approval is the
 * only official entry; the AI never approves, sends or activates.
 */
export function AiDraftReview({ client }: { client: Ai48Client }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const surface = client.useSurface();
  const records = client.useRecords('PLC-031');
  const run = client.useRun();
  const [reason, setReason] = useState('');

  const op: Ai48Op | undefined = surface.data?.operations
    .find((o) => o.op === 'ai-creation-draft');
  const fieldLabel = (field: string): string => {
    const def: Ai48Field | undefined = op?.fields.find((f) => f.name === field);
    return def ? (ar ? def.label_ar : def.label_en) : field;
  };
  const sessions = (records.data?.items ?? [])
    .filter((r: Ai48Record) => r.kind === 'ai-creation-draft-session');

  return (
    <section aria-label={t('ai48.draft_review_title')} data-testid="ai-draft-review" className="space-y-4 p-4">
      <h2>{t('ai48.draft_review_title')}</h2>
      <p>{t('ai48.draft_review_note')}</p>
      <label>{t('ai48.reason')}
        <input data-testid="ai-draft-reason" value={reason}
          onChange={(e) => setReason(e.target.value)} />
      </label>
      {records.isPending ? <p>{t('ai48.loading')}</p> : null}
      {records.isError ? <div role="alert">{records.error.message}</div> : null}
      {!records.isPending && !sessions.length
        ? <p data-testid="ai-draft-none">{t('ai48.draft_none')}</p> : null}
      <ul className="space-y-4">
        {sessions.map((record: Ai48Record) => {
          const payload = record.payload as DraftSessionPayload;
          const draft = payload.session?.draft;
          const state = draft?.state ?? record.status;
          return (
            <li key={record.id} data-testid={`ai-draft-session-${record.id}`}
              className="rounded-md border border-line p-3">
              <strong>{draft?.proposal?.title ?? record.title}</strong>
              {' · '}{draft?.proposal?.kind ?? ''}{' · '}{state}{' · v'}{record.version}
              {payload.session?.generatedByAi ? <> · {t('ai48.draft_generated')}</> : null}
              <AiDraftDiffTable rows={draft?.diff ?? []} fieldLabel={fieldLabel} />
              <p>{t('ai48.draft_sources')}: {(draft?.proposal?.sources ?? []).join(' · ') || '—'}</p>
              <p>{t('ai48.draft_evidence')}: {(draft?.proposal?.evidence ?? []).join(' · ') || '—'}</p>
              <ol aria-label={t('ai48.draft_audit')}>
                {(draft?.audit ?? []).map((event, i) => (
                  <li key={`${event.at}-${i}`}>{event.action} · {event.actorId} · {event.at}</li>
                ))}
              </ol>
              {ACTIONS.map((action) => (
                <button key={action} type="button" className="btn"
                  data-testid={`ai-draft-${action}-${record.id}`}
                  disabled={run.isPending}
                  onClick={() => run.mutate({
                    op: 'ai-creation-draft',
                    body: {
                      action,
                      sessionId: record.id,
                      expectedVersion: record.version,
                      reason,
                      idempotencyKey: `${record.id}-${action}-v${record.version}`,
                    },
                  })}>
                  {t(`ai48.draft_${action}`)}
                </button>
              ))}
            </li>
          );
        })}
      </ul>
      {run.isError ? <div role="alert">{run.error.message}</div> : null}
      {run.isSuccess ? <p data-testid="ai-draft-done">{t('ai48.saved')}</p> : null}
    </section>
  );
}
