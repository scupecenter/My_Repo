import { useEffect, useState } from 'react';
import { MessagesSquare, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAskDraftRound, useAskPresence, useCustomDrill } from '@/api/reports';
import { Select } from '@/components/ui/Select';
/**
 * Ask in Report Center / tables / reports (11720, QAL): a clearly labelled,
 * fast entry plus a contextual action, opening a non-blocking panel (the
 * table stays usable). Visibility, placement, size and shortcut are decided
 * by the server from the role permission, the membership scope and the Ask
 * settings: fixed header entry with a contextual panel on a wide screen
 * (never floating over tables, forms or maps), restricted bottom entry
 * with a bottom panel on mobile. Every number carries its citation.
 *
 * One draft, many rounds: the first round creates ONE report draft
 * definition (reference + version from the server); every later round sends
 * that reference with its expected version and a columns/filters patch, and
 * the same draft is re-previewed — table, chart and narrative move together
 * from that one run. The question goes to the one shared Ask; there is no
 * second Ask engine here, nothing is published and no source data is written.
 */
export function ReportAskPanel({ reportKey, groupBy }: { reportKey: string; groupBy?: string }) {
  const { t, i18n } = useTranslation(); const ar = i18n.language === 'ar';
  const [mobile, setMobile] = useState(() => typeof window !== 'undefined'
    && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = () => setMobile(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);
  const presence = useAskPresence('report_center', mobile ? 'mobile' : 'wide');
  const round = useAskDraftRound();
  const drill = useCustomDrill();
  const [open, setOpen] = useState(false); const [question, setQuestion] = useState('');
  // Draft and history are keyed by report: a different report starts a
  // different draft, and rounds never cross reports.
  const [draft, setDraft] = useState<{ key: string; id: string; version: number;
    definition: Record<string, unknown> } | null>(null);
  const [history, setHistory] = useState<{ key: string;
    turns: { role: 'question' | 'answer'; text: string }[] }>({ key: '', turns: [] });
  const [resultKey, setResultKey] = useState('');
  const [filterColumn, setFilterColumn] = useState(''); const [filterValue, setFilterValue] = useState('');
  const [columns, setColumns] = useState<string[]>([]);
  const shortcut = presence.data?.shortcut ?? '';
  useEffect(() => {
    if (!shortcut) return;
    const onKey = (e: KeyboardEvent) => {
      const parts = shortcut.toLowerCase().split('+').map((x) => x.trim());
      const key = parts[parts.length - 1];
      if (e.key.toLowerCase() !== key) return;
      if (parts.includes('ctrl') !== (e.ctrlKey || e.metaKey)) return;
      if (parts.includes('alt') !== e.altKey) return;
      if (parts.includes('shift') !== e.shiftKey) return;
      e.preventDefault(); setOpen((v) => !v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shortcut]);
  if (presence.data && !presence.data.visible) return null;
  const initialDefinition = {
    report_key: reportKey, title_en: 'Ask report draft', title_ar: 'مسودة تقرير Ask',
    kind: 'draft', columns: [], filters: [], aggregations: [],
    ...(groupBy ? { group_by: groupBy } : {}),
    format: { view: 'table', decimals: 2, conditional: false, currency: '' },
    limit: 500, period: {}, scope: {}, parameters: {} };
  const activeDraft = draft?.key === reportKey ? draft : null;
  const definition = activeDraft?.definition ?? initialDefinition;
  const ask = () => { if (!reportKey) return;
    const q = question.trim() || t('reportAsk.placeholder');
    const patch = activeDraft ? {
      ...(filterColumn && filterValue.trim()
        ? { filters: [{ column: filterColumn, op: 'eq', value: filterValue.trim() }] } : {}),
      ...(columns.length ? { columns } : {}),
    } : {};
    round.mutate({ question: q, lang: ar ? 'ar' : 'en',
      ...(activeDraft ? { draft_id: activeDraft.id, expected_version: activeDraft.version }
        : { definition: initialDefinition }),
      patch, history: history.key === reportKey ? history.turns : [] },
    { onSuccess: (data) => {
      setResultKey(reportKey);
      if (data.draft) setDraft({ key: reportKey, id: data.draft.id, version: data.draft.version,
        definition: data.draft.definition });
      setHistory((h) => ({ key: reportKey, turns: [...(h.key === reportKey ? h.turns : []),
        { role: 'question' as const, text: q },
        { role: 'answer' as const, text: data.narrative }].slice(-40) }));
      if (!filterColumn && data.run.columns.length) setFilterColumn(data.run.columns[0]!.code);
      const chosen = (data.draft?.definition.columns as string[] | undefined) ?? [];
      setColumns(chosen.length ? chosen : data.run.columns.map((c) => c.code));
    } }); };
  const data = resultKey === reportKey ? round.data : undefined;
  const toggleColumn = (code: string) =>
    setColumns((cs) => (cs.includes(code) ? cs.filter((c) => c !== code) : [...cs, code]));
  return (
    <section className="print:hidden" data-testid="rc-ask">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-primary" data-testid="rc-ask-open"
          aria-expanded={open} aria-controls="rc-ask-panel" aria-label={t('reportAsk.open')}
          onClick={() => setOpen((v) => !v)}><MessagesSquare size={16} />{t('reportAsk.open')}</button>
        {presence.data?.contextual !== false && (
          <button type="button" className="btn" data-testid="rc-ask-contextual"
            aria-label={t('reportAsk.contextual')} onClick={() => { setOpen(true); ask(); }}>{t('reportAsk.contextual')}</button>
        )}
        <span className="text-xs text-mute">{t('reportAsk.hint')}</span>
      </div>
      {open && (
        <aside id="rc-ask-panel" data-testid="rc-ask-panel" aria-label={t('reportAsk.open')}
          data-placement={presence.data?.placement ?? 'header+contextual'}
          className={`card mt-2 space-y-3 p-4 ${presence.data?.panel === 'bottom' ? 'fixed inset-x-0 bottom-0 z-40 max-h-[70vh] overflow-y-auto rounded-b-none' : ''} ${presence.data?.size === 'large' ? 'text-base' : presence.data?.size === 'compact' ? 'text-xs' : ''}`}>
          <div className="flex items-center gap-2"><strong>{t('reportAsk.title')}</strong>
            <button type="button" className="btn ms-auto" data-testid="rc-ask-close"
              aria-label={t('reportAsk.close')} onClick={() => setOpen(false)}><X size={16} /></button></div>
          <label className="block text-sm">{t('reportAsk.question')}
            <input className="input block w-full" data-testid="rc-ask-question" value={question}
              onChange={(e) => setQuestion(e.target.value)} placeholder={t('reportAsk.placeholder')} /></label>
          {activeDraft && data && (
            <div className="flex flex-wrap items-end gap-2" data-testid="rc-ask-round-controls">
              <label className="text-sm">{t('reportAsk.filterColumn')}
                <Select className="input block" data-testid="rc-ask-filter-column" value={filterColumn}
                  onChange={(e) => setFilterColumn(e.target.value)}>
                  {data.run.columns.map((c) => <option key={c.code} value={c.code}>{ar ? c.label_ar : c.label_en}</option>)}
                </Select></label>
              <label className="text-sm">{t('reportAsk.filterValue')}
                <input className="input block" data-testid="rc-ask-filter-value" value={filterValue}
                  onChange={(e) => setFilterValue(e.target.value)} /></label>
              <fieldset className="text-sm"><legend>{t('reportAsk.columns')}</legend>
                <div className="flex flex-wrap gap-2">
                  {data.run.columns.map((c) => (
                    <label key={c.code} className="flex items-center gap-1">
                      <input type="checkbox" data-testid={`rc-ask-column-${c.code}`}
                        checked={columns.includes(c.code)} onChange={() => toggleColumn(c.code)} />
                      {ar ? c.label_ar : c.label_en}</label>))}
                </div></fieldset>
            </div>)}
          <button type="button" className="btn btn-primary" data-testid="rc-ask-submit"
            disabled={!reportKey || round.isPending} onClick={ask}>{t('reportAsk.submit')}</button>
          {round.isError && <p className="text-lateInk" role="alert" data-testid="rc-ask-error">{t('reportAsk.failed')}</p>}
          {data && (<div className="space-y-3" data-testid="rc-ask-result">
            {data.draft && <p className="text-xs" data-testid="rc-ask-draft">
              {t('reportAsk.draft')}: {data.draft.id} · {t('reportAsk.version')} {data.draft.version}</p>}
            <p data-testid="rc-ask-narrative">{data.narrative}</p>
            {(data.ask?.text || data.ask?.narrative) && (
              <p className="text-sm" data-testid="rc-ask-shared">{data.ask.text ?? data.ask.narrative}</p>)}
            {data.ask && !data.ask.enabled && (
              <p className="text-xs text-mute" data-testid="rc-ask-off">{t('reportAsk.askOff')}</p>)}
            <details data-testid="rc-ask-plan"><summary>{t('reportAsk.plan')}</summary>
              <p className="text-xs">{data.plan.intent} · {data.plan.query_id} · {data.plan.plan_hash}
                {data.plan.grain ? ` · ${data.plan.grain}` : ''}{data.plan.timezone ? ` · ${data.plan.timezone}` : ''}</p></details>
            {!!data.chart?.series.length && (
              <ul className="space-y-1" data-testid="rc-ask-chart" aria-label={t('reportAsk.chart')}>
                {data.chart.series.map((s) => (
                  <li key={s.label} className="flex items-center gap-2 text-sm">
                    <span className="w-32 truncate">{s.label || '-'}</span>
                    <span className="h-4 rounded bg-accentSoft border border-line"
                      style={{ width: `${Math.max(2, (s.value / Math.max(1, ...data.chart!.series.map((x) => x.value))) * 100)}%` }} />
                    <span>{s.value}{s.citation_id ? ` [${s.citation_id}]` : ''}</span>
                  </li>))}
              </ul>)}
            {!!data.qc.issues.length && (<ul data-testid="rc-ask-qc">
              {data.qc.issues.map((i) => <li key={i.code + i.detail}>{i.severity}: {i.detail}</li>)}</ul>)}
            <div className="overflow-x-auto" role="table" data-testid="rc-ask-table">
              <div role="row" className="flex">{data.run.columns.map((c) => <span role="columnheader" key={c.code} className="min-w-24 flex-1 p-2 text-start font-semibold">{ar ? c.label_ar : c.label_en}</span>)}</div>
              {data.run.rows.map((r, i) => (<div role="row" key={i} className="flex border-t border-line">
                {data.run.columns.map((c) => <span role="cell" key={c.code} className="min-w-24 flex-1 p-2">{String(r[c.code] ?? '')}</span>)}</div>))}
            </div>
            <div className="overflow-x-auto" role="table" data-testid="rc-ask-mini-table">
              <div role="row" className="flex">{data.mobile.columns.map((c) => <span role="columnheader" key={c.code} className="min-w-24 flex-1 p-2 text-start font-semibold">{ar ? c.label_ar : c.label_en}</span>)}</div>
              {data.mobile.rows.map((r, i) => (<div role="row" key={i} className="flex border-t border-line">
                {data.mobile.columns.map((c) => <span role="cell" key={c.code} className="min-w-24 flex-1 p-2">{String(r[c.code] ?? '')}</span>)}</div>))}
            </div>
            <ul className="text-xs" data-testid="rc-ask-citations">
              {data.citations.slice(0, 20).map((c) => (
                <li key={c.id}>[{c.id}] {ar ? c.label_ar : c.label_en}: {c.value} · {c.source} · {c.as_of} · {c.formula ?? ''}
                  {' '}<button type="button" className="btn" data-testid={`rc-ask-drill-${c.id}`}
                    disabled={drill.isPending}
                    onClick={() => drill.mutate({ definition, group_key: c.drill.group_key,
                      column: c.metric, lang: ar ? 'ar' : 'en' })}>{t('reportAsk.drill')}</button></li>
              ))}
            </ul>
            {drill.data && (
              <p className="text-xs" data-testid="rc-ask-drill-result">
                {t('reportAsk.drill')}: {drill.data.count}
                {drill.data.citation ? ` [${drill.data.citation.id}]` : ''}
                {drill.data.reconciles ? ' ✓' : ''}
              </p>)}
            </div>)}
        </aside>)}
    </section>
  );
}
