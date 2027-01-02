import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { openAsk, useAskGate } from './AskPanel';
import { useAiAsk, useAiAskConvert, useAiAskCreateSession, useAiAskDeleteSession, useAiAskRenameSession, useAiAskSessions, useAiState, useAiTrainingGrade, useAiTrainingModules, type AiAskAnswer, type AiAskContext, type AiRecordKind, type AiTrainingGrade, type AiTrainingModule } from '@/api/ai';
import { useToast } from '@/components/Toast';
import { Select } from '@/components/ui/Select';

/**
 * "Ask about this record" (contract 0.15.9588): one button on every record page (register record, task, document,
 * company, warehouse item). It asks a free-form question with this record as the anchor through POST /ai/ask; the
 * answer cites the records it read. Shown only while AI is on and the ask feature switch is on; the server still
 * applies the caller's rights, row security and masked fields.
 *
 * Ask memory (contract 0.15.9734): while the ask_memory switch is also on, the panel can hold a session - the first
 * question opens it, every follow-up is answered with the conversation so far in view, and the per-turn citations are
 * unchanged. A session is the caller's alone, expires 24 hours after its last turn and can be deleted here in one
 * click. With the switch off the panel is exactly the stateless ask of 9588.
 *
 * AI-02 / ASK / INT-02 (same carrier): the panel sends the structured context envelope (this record as the
 * server-verified selection), shows the visible dialogue state bar, renders the one unified bundle (answer,
 * table, chart, openable citations, query plan, QC warnings, execution status), asks clarification options
 * instead of guessing, and converts an answer to a proposed task / report / decision (proposal only).
 */
/** AI-11.01 training on simulation data only, inside the Ask panel: approved
 * modules from GET /ai/training/modules, answers graded server-side by
 * POST /ai/training/grade. No production record is read or shown here. */
function TrainingSection({ tid, ar }: { tid: string; ar: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [show, setShow] = useState(false);
  const modules = useAiTrainingModules(show);
  const grade = useAiTrainingGrade();
  const [answers, setAnswers] = useState<Record<string, Record<string, string>>>({});
  const [results, setResults] = useState<Record<string, AiTrainingGrade>>({});
  const renderModule = (m: AiTrainingModule) => {
    const mine = answers[m.module_id] ?? {};
    const result = results[m.module_id];
    return (
      <fieldset key={m.module_id} className="space-y-2 rounded border border-line p-2" data-testid={`${tid}-training-${m.module_id}`}>
        <legend className="px-1 text-sm font-medium">{ar ? m.title_ar : m.title_en}</legend>
        <p className="text-xs text-mute">{ar ? m.simulation_badge_ar : m.simulation_badge_en}</p>
        {m.quiz.map((q) => (
          <div key={q.question_id} className="space-y-1">
            <p className="text-sm">{ar ? q.prompt_ar : q.prompt_en}</p>
            <div className="flex flex-wrap gap-2">
              {q.options.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  className={mine[q.question_id] === o.id ? 'btn btn-accent' : 'btn'}
                  data-testid={`${tid}-training-${m.module_id}-${q.question_id}-${o.id}`}
                  onClick={() => setAnswers((prev) => ({ ...prev, [m.module_id]: { ...(prev[m.module_id] ?? {}), [q.question_id]: o.id } }))}
                >
                  {ar ? o.labelAr : o.labelEn}
                </button>
              ))}
            </div>
          </div>
        ))}
        <button
          type="button"
          className="btn"
          data-testid={`${tid}-training-${m.module_id}-grade`}
          disabled={grade.isPending || Object.keys(mine).length < m.quiz.length}
          onClick={() => grade.mutate(
            { module_id: m.module_id, answers: mine },
            {
              onSuccess: (r) => setResults((prev) => ({ ...prev, [m.module_id]: r })),
              onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err'),
            },
          )}
        >
          {t('ai.training.grade')}
        </button>
        {result && (
          <p className="text-sm" data-testid={`${tid}-training-${m.module_id}-result`}>
            {t(result.passed ? 'ai.training.passed' : 'ai.training.failed', { score: result.score_percent })}
          </p>
        )}
      </fieldset>
    );
  };
  return (
    <div className="space-y-2" data-testid={`${tid}-training`}>
      <button type="button" className="btn" data-testid={`${tid}-training-open`} onClick={() => setShow((v) => !v)}>
        {t('ai.training.title')}
      </button>
      {show && (modules.data?.items ?? []).map(renderModule)}
    </div>
  );
}

export function AskAboutRecordButton({ kind, id, testid }: { kind: AiRecordKind; id: string; testid?: string }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const state = useAiState();
  const loc = useLocation();
  const gate = useAskGate();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [lastQuestion, setLastQuestion] = useState('');
  const [answer, setAnswer] = useState<AiAskAnswer | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [turns, setTurns] = useState(0);
  const [semantic, setSemantic] = useState(false);
  const [contextOn, setContextOn] = useState(true);
  const run = useAiAsk();
  const convert = useAiAskConvert();
  const createSession = useAiAskCreateSession();
  const deleteSession = useAiAskDeleteSession();
  const renameSession = useAiAskRenameSession();
  const [title, setTitle] = useState('');
  const memoryOn = !!state.data?.features?.ask && !!state.data?.features?.ask_memory;
  const semanticOn = !!state.data?.features?.semantic_index;
  const sessions = useAiAskSessions(open && memoryOn);
  const tid = testid ?? `ai-ask-${kind}`;
  const panelOn = gate.visible && gate.experience.records;
  if ((!state.data?.enabled || !state.data.features?.ask) && !panelOn) return null;

  const context: AiAskContext | undefined = contextOn
    ? { surface: 'record', selection: [{ kind, id }], filters: {}, language: i18n.language?.startsWith('ar') ? 'ar' : 'en' }
    : undefined;
  const bundle = answer?.bundle;
  const bundleContext = (bundle?.state?.context ?? context) as AiAskContext | undefined;
  const ar = i18n.language?.startsWith('ar');

  const ask = (sid: string | null, q: string, clarificationAnswer?: string) => {
    setLastQuestion(q);
    run.mutate(
      { question: q, records: [{ kind, id }], ...(sid ? { session_id: sid } : {}), ...(context ? { context } : {}), ...(clarificationAnswer ? { clarification_answer: clarificationAnswer } : {}), ...(semantic ? { semantic: true } : {}) },
      {
        onSuccess: (a) => { setAnswer(a); if (sid && a.bundle.execution_status !== 'needs_clarification') setTurns((n) => n + 1); if (!clarificationAnswer) setQuestion(''); },
        onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err'),
      },
    );
  };

  const startSession = () => {
    createSession.mutate(context ? { context } : undefined, {
      onSuccess: (s) => setSessionId(s.id),
      onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err'),
    });
  };

  const dropSession = () => {
    if (!sessionId) return;
    deleteSession.mutate(sessionId, {
      onSuccess: () => { setSessionId(null); setTurns(0); setAnswer(null); },
      onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err'),
    });
  };

  const propose = (proposalKind: 'task' | 'report' | 'decision') => {
    if (!sessionId) return;
    convert.mutate(
      { session_id: sessionId, kind: proposalKind, title: (lastQuestion || question).slice(0, 300) || t(`ai.ask.convert_${proposalKind}`), note: answer?.text.slice(0, 2000) },
      {
        onSuccess: (r) => toast(t('ai.ask.proposal_done', { title: r.proposal.title })),
        onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err'),
      },
    );
  };

  return (
    <div className="card space-y-2 p-3" data-testid={tid}>
      {panelOn && (
        <button
          type="button"
          className="btn min-h-11"
          data-testid={`${tid}-panel`}
          aria-label={t('ai.ask.button')}
          onClick={() => openAsk({
            surface: 'records', screen: loc.pathname,
            entity: { kind, id },
            selection: [{ kind, id }],
          })}
        >
          {t('ai.ask.button')}
        </button>
      )}
      {!!state.data?.features?.ask && !open && (
        <button type="button" className="btn" data-testid={`${tid}-open`} onClick={() => setOpen(true)}>{t('ai.ask.button')}</button>
      )}
      {open && (
        <>
          {memoryOn && !sessionId && (
            <div className="flex flex-wrap items-center gap-2" data-testid={`${tid}-sessions`}>
              <button type="button" className="btn" data-testid={`${tid}-session-new`} disabled={createSession.isPending} onClick={startSession}>{t('ai.ask.session_new')}</button>
              {(sessions.data ?? []).length > 0 && (
                <Select className="input min-w-0 max-w-full flex-1" data-testid={`${tid}-session-pick`} value="" onChange={(e) => { if (e.target.value) { setSessionId(e.target.value); setTurns(0); } }}>
                  <option value="">{t('ai.ask.session_pick')}</option>
                  {(sessions.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.title || t('ai.ask.session_untitled')}</option>)}
                </Select>
              )}
            </div>
          )}
          {memoryOn && sessionId && (
            <div className="flex flex-wrap items-center gap-2" data-testid={`${tid}-session-active`}>
              <span className="text-xs text-mute">{t('ai.ask.session_active', { count: turns })}</span>
              <input className="input min-w-0 flex-1" data-testid={`${tid}-session-title`} placeholder={t('ai.ask.session_rename_placeholder')} aria-label={t('ai.ask.session_rename')} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
              <button type="button" className="btn" data-testid={`${tid}-session-rename`} disabled={!title.trim() || renameSession.isPending} onClick={() => renameSession.mutate({ id: sessionId, title: title.trim() }, { onSuccess: () => setTitle(''), onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err') })}>{t('ai.ask.session_rename')}</button>
              <button type="button" className="btn" data-testid={`${tid}-session-delete`} disabled={deleteSession.isPending} onClick={dropSession}>{t('ai.ask.session_delete')}</button>
            </div>
          )}
          <TrainingSection tid={tid} ar={!!ar} />
          {contextOn && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-mute" data-testid={`${tid}-state`}>
              <span className="font-medium">{t('ai.ask.state')}</span>
              <span>{t('ai.ask.state_selection', { count: bundleContext?.selection?.length ?? 1 })}</span>
              {bundleContext?.period && <span>{t('ai.ask.state_period', { from: bundleContext.period.from, to: bundleContext.period.to })}</span>}
              {bundleContext && Object.keys(bundleContext.filters ?? {}).length > 0 && (
                <span>{t('ai.ask.state_filters', { filters: JSON.stringify(bundleContext.filters) })}</span>
              )}
              <button type="button" className="btn" data-testid={`${tid}-clear-context`} onClick={() => setContextOn(false)}>{t('ai.ask.clear_context')}</button>
            </div>
          )}
          <textarea className="input w-full" rows={2} data-testid={`${tid}-question`}
            placeholder={sessionId ? t('ai.ask.followup_placeholder') : t('ai.ask.placeholder')}
            value={question} onChange={(e) => setQuestion(e.target.value)} />
          {semanticOn && (
            <label className="flex items-center gap-2 text-sm" title={t('ai.ask.semantic_tip')}>
              <input type="checkbox" data-testid={`${tid}-semantic`} checked={semantic} onChange={(e) => setSemantic(e.target.checked)} />{t('ai.ask.semantic')}
            </label>
          )}
          <div className="flex gap-2">
            <button type="button" className="btn" data-testid={`${tid}-run`} disabled={!question.trim() || run.isPending}
              onClick={() => ask(sessionId, question.trim())}>{t('ai.ask.run')}</button>
            <button type="button" className="btn" data-testid={`${tid}-close`} onClick={() => { setOpen(false); setAnswer(null); }}>{t('ai.ask.close')}</button>
          </div>
          {bundle?.clarification && (
            <div className="space-y-2" data-testid={`${tid}-clarification`}>
              <p className="text-sm font-medium">{t('ai.ask.clarification')}</p>
              <p className="text-sm">{ar ? bundle.clarification.question_ar : bundle.clarification.question_en}</p>
              <div className="flex flex-wrap gap-2">
                {bundle.clarification.options.map((o) => (
                  <button type="button" key={o.id} className="btn" data-testid={`${tid}-clarify-${o.id}`} disabled={run.isPending}
                    title={ar ? o.effect_ar : o.effect_en}
                    onClick={() => ask(sessionId, lastQuestion, o.id)}>{ar ? o.label_ar : o.label_en}</button>
                ))}
              </div>
            </div>
          )}
          {answer && bundle && !bundle.clarification && (
            <div className="space-y-2" data-testid={`${tid}-answer`}>
              <p className="whitespace-pre-wrap text-sm">{answer.text}</p>
              <p className="text-xs text-mute" data-testid={`${tid}-execution`}>{t('ai.ask.execution', { status: bundle.execution_status })}</p>
              {bundle.qc_warnings.length > 0 && (
                <div className="text-xs" data-testid={`${tid}-warnings`}>
                  <span className="font-medium">{t('ai.ask.warnings')}</span>
                  {bundle.qc_warnings.map((w) => <p key={w.code}>{ar ? w.detail_ar : w.detail_en}</p>)}
                </div>
              )}
              {bundle.chart.series.length > 0 && (
                <div data-testid={`${tid}-chart`}>
                  <p className="text-xs font-medium">{ar ? bundle.chart.title_ar : bundle.chart.title_en}</p>
                  {bundle.chart.series.map((s) => (
                    <div key={s.label} className="flex items-center gap-2 text-xs">
                      <span className="w-28">{s.label}</span>
                      <span className="inline-block h-2 bg-accent" style={{ width: `${Math.max(4, s.value * 16)}px` }} />
                      <span>{s.value}</span>
                    </div>
                  ))}
                </div>
              )}
              {bundle.table.rows.length > 0 && (
                <div className="overflow-x-auto" data-testid={`${tid}-table`}>
                  <p className="text-xs font-medium">{t('ai.ask.table')}</p>
                  <div className="w-full text-xs" role="table">
                    {bundle.table.rows.slice(0, 20).map((r, i) => (
                      <div key={`${r.citation_id}-${r.field}-${i}`} role="row" className="grid grid-cols-3 gap-2"><span role="cell">{r.display}</span><span role="cell">{r.field}</span><span role="cell">{String(r.value ?? '')}</span></div>
                    ))}
                  </div>
                </div>
              )}
              <details data-testid={`${tid}-plan`}>
                <summary className="text-xs font-medium">{t('ai.ask.plan')}</summary>
                <p className="text-xs text-mute">{t('ai.ask.plan_records', { count: bundle.plan.records_read, limit: bundle.plan.limit })} · {bundle.plan.as_of}</p>
              </details>
              <div className="flex flex-wrap gap-2" data-testid={`${tid}-sources`}>
                <span className="text-xs text-mute">{t('ai.sources')}</span>
                {bundle.citations.map((s, i) => (
                  s.open.web
                    ? <Link key={s.citation_id} className="text-xs underline" data-testid={`${tid}-source-${i}`} to={s.open.web}>{s.display}</Link>
                    : <span key={s.citation_id} className="text-xs" data-testid={`${tid}-source-${i}`} title={s.open.api}>{s.display}</span>
                ))}
              </div>
              {sessionId && bundle.proposed_actions.length > 0 && (
                <div className="flex flex-wrap gap-2" data-testid={`${tid}-convert`}>
                  {bundle.proposed_actions.map((a) => (
                    <button type="button" key={a.kind} className="btn" data-testid={`${tid}-convert-${a.kind}`} disabled={convert.isPending} onClick={() => propose(a.kind)}>
                      {t(`ai.ask.convert_${a.kind}`)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
