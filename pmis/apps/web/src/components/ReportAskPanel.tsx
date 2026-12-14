import { useState } from 'react';
import { MessagesSquare, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAskPresence, useCustomPreview } from '@/api/reports';
/**
 * Ask in Report Center / tables / reports (11720, QAL): a clearly labelled,
 * fast entry plus a contextual action, opening a non-blocking side panel
 * (the table stays usable). Visibility is decided by the server from the
 * role permission and membership scope. Every number carries its citation.
 */
export function ReportAskPanel({ reportKey, groupBy }: { reportKey: string; groupBy?: string }) {
  const { t, i18n } = useTranslation(); const ar = i18n.language === 'ar';
  const presence = useAskPresence('report_center'); const preview = useCustomPreview();
  const [open, setOpen] = useState(false); const [question, setQuestion] = useState('');
  if (presence.data && !presence.data.visible) return null;
  const ask = () => { if (!reportKey) return;
    preview.mutate({ lang: ar ? 'ar' : 'en', definition: {
      report_key: reportKey, title_en: question || 'Ask', title_ar: question || 'اسأل',
      kind: 'draft', columns: [], filters: [], aggregations: [],
      ...(groupBy ? { group_by: groupBy } : {}),
      format: { view: 'table', decimals: 2, conditional: false, currency: '' },
      limit: 500, period: {}, scope: {}, parameters: {} } }); };
  const data = preview.data;
  return (
    <section className="print:hidden" data-testid="rc-ask">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-primary" data-testid="rc-ask-open"
          aria-expanded={open} aria-controls="rc-ask-panel" aria-label={t('reportAsk.open')}
          onClick={() => setOpen((v) => !v)}><MessagesSquare size={16} />{t('reportAsk.open')}</button>
        <button type="button" className="btn" data-testid="rc-ask-contextual"
          aria-label={t('reportAsk.contextual')} onClick={() => { setOpen(true); ask(); }}>{t('reportAsk.contextual')}</button>
        <span className="text-xs text-mute">{t('reportAsk.hint')}</span>
      </div>
      {open && (
        <aside id="rc-ask-panel" data-testid="rc-ask-panel" aria-label={t('reportAsk.open')} className="card mt-2 space-y-3 p-4">
          <div className="flex items-center gap-2"><strong>{t('reportAsk.title')}</strong>
            <button type="button" className="btn ms-auto" data-testid="rc-ask-close"
              aria-label={t('reportAsk.close')} onClick={() => setOpen(false)}><X size={16} /></button></div>
          <label className="block text-sm">{t('reportAsk.question')}
            <input className="input block w-full" data-testid="rc-ask-question" value={question}
              onChange={(e) => setQuestion(e.target.value)} placeholder={t('reportAsk.placeholder')} /></label>
          <button type="button" className="btn btn-primary" data-testid="rc-ask-submit"
            disabled={!reportKey || preview.isPending} onClick={ask}>{t('reportAsk.submit')}</button>
          {preview.isError && <p className="text-lateInk" role="alert" data-testid="rc-ask-error">{t('reportAsk.failed')}</p>}
          {data && (<div className="space-y-3" data-testid="rc-ask-result">
            <p data-testid="rc-ask-narrative">{data.narrative}</p>
            <details data-testid="rc-ask-plan"><summary>{t('reportAsk.plan')}</summary>
              <p className="text-xs">{data.plan.intent} · {data.plan.query_id} · {data.plan.plan_hash}</p></details>
            {!!data.qc.issues.length && (<ul data-testid="rc-ask-qc">
              {data.qc.issues.map((i) => <li key={i.code + i.detail}>{i.severity}: {i.detail}</li>)}</ul>)}
            <div className="overflow-x-auto" role="table" data-testid="rc-ask-mini-table">
              <div role="row" className="flex">{data.mobile.columns.map((c) => <span role="columnheader" key={c.code} className="min-w-24 flex-1 p-2 text-start font-semibold">{ar ? c.label_ar : c.label_en}</span>)}</div>
              {data.mobile.rows.map((r, i) => (<div role="row" key={i} className="flex border-t border-line">
                {data.mobile.columns.map((c) => <span role="cell" key={c.code} className="min-w-24 flex-1 p-2">{String(r[c.code] ?? '')}</span>)}</div>))}
            </div>
            <ul className="text-xs" data-testid="rc-ask-citations">
              {data.citations.slice(0, 20).map((c) => (
                <li key={c.id}>[{c.id}] {ar ? c.label_ar : c.label_en}: {c.value} · {c.source} · {c.as_of} · {c.formula ?? ''}</li>))}
            </ul></div>)}
        </aside>)}
    </section>
  );
}
