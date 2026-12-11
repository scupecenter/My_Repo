import { useState } from 'react';
import {
  useReportAiAnomalies,
  useReportAiAsk,
  useReportAiConfirm,
  useReportAiOutputs,
  useReportAiSend,
  useReportAiSummary,
} from '@/api/reportAi';

/**
 * The AI panel of the intelligence center (R1-11, A1..A5; 0.15.10142). Natural-language query through the
 * existing AI Ask, executive summary of a report, open anomalies with early warning, and the outputs with
 * their human workflow: a draft is confirmed by a human before it is sent anywhere. Every output names
 * its sources; nothing is sent without confirmation, and the kill switch stops every feature here.
 */
export function ReportAiPanel({ reportViewId }: { reportViewId?: string }) {
  const [question, setQuestion] = useState('');
  const [reason, setReason] = useState('');
  const ask = useReportAiAsk();
  const summary = useReportAiSummary();
  const outputs = useReportAiOutputs();
  const anomalies = useReportAiAnomalies();
  const confirm = useReportAiConfirm();
  const send = useReportAiSend();

  return (
    <section aria-label="report AI" data-testid="report-ai-panel">
      <h2>Ask the report</h2>
      <label>
        Question
        <input value={question} maxLength={2000} onChange={(e) => setQuestion(e.target.value)} />
      </label>
      <button
        type="button"
        disabled={!question.trim() || ask.isPending}
        onClick={() => ask.mutate({ question: question.trim(), report_view_id: reportViewId })}
      >
        Ask
      </button>
      {ask.data ? (
        <p data-testid="ai-answer">
          {ask.data.text}
          {ask.data.sources.length > 0 ? ` (sources: ${ask.data.sources.map((s) => s.display).join(', ')})` : ''}
        </p>
      ) : null}
      {reportViewId ? (
        <button type="button" disabled={summary.isPending} onClick={() => summary.mutate({ report_view_id: reportViewId })}>
          Executive summary
        </button>
      ) : null}
      {summary.data ? <p data-testid="ai-summary">{summary.data.text}</p> : null}

      <h3>Anomalies</h3>
      {anomalies.isPending ? (
        <p>Loading anomalies…</p>
      ) : (anomalies.data?.length ?? 0) === 0 ? (
        <p data-testid="ai-no-anomalies">No open anomalies.</p>
      ) : (
        <ul data-testid="ai-anomalies">
          {anomalies.data?.map((a) => (
            <li key={a.id}>
              {a.metric_key}: observed {a.observed_value ?? 'unknown'}, expected {a.expected_low}..{a.expected_high} ({a.severity})
            </li>
          ))}
        </ul>
      )}

      <h3>AI outputs</h3>
      <label>
        Reason for confirm / send
        <input value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {outputs.isPending ? (
        <p>Loading outputs…</p>
      ) : (
        <ul data-testid="ai-outputs">
          {outputs.data?.map((o) => (
            <li key={o.id}>
              {o.feature} — {o.status}
              {o.status === 'draft' ? (
                <button
                  type="button"
                  disabled={!reason.trim()}
                  onClick={() => confirm.mutate({ id: o.id, reason: reason.trim() })}
                >
                  Confirm
                </button>
              ) : null}
              {o.status === 'confirmed' ? (
                <button
                  type="button"
                  disabled={!reason.trim()}
                  onClick={() => send.mutate({ id: o.id, reason: reason.trim() })}
                >
                  Send
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
