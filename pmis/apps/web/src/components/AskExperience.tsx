import { Mic, Send, Sparkles, Square, Volume2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  normalizeAskExperience, normalizeAskExtensions, useAsk, useAskExtension, useAskFeatures,
  type AskAnswerBundle, type AskContext, type AskExtensions, type AskQuickAction, type AskTurn,
} from '@/api/ask';
import { useAiSaveAnswer, useAiState, type AiSavedAnswer } from '@/api/ai';
import { API_BASE } from '@/api/client';
import { errText } from '@/components/FormDialog';
import { useVoiceConfig } from '@/api/voice';

/**
 * The ONE Ask experience (9939, ASK/QAL/MOB): multi-turn conversation with a
 * visible context/state bar, clarification options, the unified result
 * bundle (narrative, table, chart, query plan, preview, citations, quick
 * actions), confirmation before a generated query runs, save/share/convert
 * through the extension doors, writing drafts and voice in/out. The Ask page,
 * the anchored header panel, the mobile bottom sheet and Connect all render
 * this same component over AskService.answerQuestion — no parallel answer
 * path and no business logic or permission decision in the UI.
 */

interface Turn { question: string; answer: AskAnswerBundle }

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string; confidence?: number }> & { isFinal?: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function recognition(): SpeechRecognitionLike | null {
  const w = window as unknown as Record<string, unknown>;
  const Ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as (new () => SpeechRecognitionLike) | undefined;
  return Ctor ? new Ctor() : null;
}

export function AskExperience({
  context,
  initialQuestion,
  compact,
}: {
  context?: AskContext | null;
  initialQuestion?: string;
  compact?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const feats = useAskFeatures();
  const ask = useAsk();
  const ext = useAskExtension();
  const [q, setQ] = useState(initialQuestion ?? '');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [ctx, setCtx] = useState<AskContext | null>(context ?? null);
  const [extOut, setExtOut] = useState('');
  const [mode, setMode] = useState<'ask' | 'draft' | 'rewrite' | 'summarize' | 'translate'>('ask');
  const [writingText, setWritingText] = useState('');
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const voiceCfg = useVoiceConfig();
  const [speaking, setSpeaking] = useState(false);
  const [feedbackDone, setFeedbackDone] = useState<string | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const sentInitial = useRef(false);

  const extensions: AskExtensions = normalizeAskExtensions(
    (feats.data as { extensions?: AskExtensions } | undefined)?.extensions,
  );
  const experience = normalizeAskExperience(
    (feats.data as { experience?: Parameters<typeof normalizeAskExperience>[0] } | undefined)?.experience,
  );
  const last = turns.at(-1)?.answer;

  const send = (question: string) => {
    const text = question.trim();
    if (text.length < 2 || ask.isPending) return;
    const history: AskTurn[] = turns.flatMap((turn) => [
      { role: 'question' as const, text: turn.question },
      ...(turn.answer.text ? [{ role: 'answer' as const, text: turn.answer.text }] : []),
    ]);
    ask.mutate(
      { question: text, context: ctx ?? undefined, history, state: last?.state },
      {
        onSuccess: (answer) => {
          setTurns((prev) => [...prev, { question: text, answer }]);
          setQ('');
        },
      },
    );
  };

  useEffect(() => {
    if (initialQuestion && !sentInitial.current && feats.data?.enabled) {
      sentInitial.current = true;
      send(initialQuestion);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initial question applied once when enabled; setters must not retrigger it
  }, [initialQuestion, feats.data?.enabled]);

  const runExtension = (body: Record<string, unknown>) => {
    const turn = turns.at(-1);
    ext.mutate(
      {
        question: turn?.question ?? q.trim(),
        answer: turn?.answer.text ?? '',
        sources: (turn?.answer as { sources?: unknown[] } | undefined)?.sources ?? [],
        ...body,
      },
      { onSuccess: (r) => setExtOut(JSON.stringify(r, null, 2)) },
    );
  };

  const quick = (a: AskQuickAction) => {
    if (a.kind === 'follow_up' && a.question) send(a.question);
    else if (a.action === 'report_from_chat') runExtension({ action: 'report_from_chat', format: 'markdown' });
    else if (a.action === 'convert') runExtension({ action: 'convert', target: 'task' });
    else if (a.action === 'convert_decision') runExtension({ action: 'convert', target: 'decision' });
    else if (a.action === 'save_share') {
      runExtension({ action: 'save_share', share: extensions.save_share.allow_share && extensions.save_share.allow_external_share });
    } else if (a.action === 'writing') setMode('draft');
  };

  // AI-14: one voice configuration (voice.config) governs dictation and read-aloud here too.
  // Fail-closed: while the config is off, the emergency stop is on, the capability flag is off, or
  // the configured provider is not the browser recogniser, nothing is recognised, stored or sent;
  // the browser recogniser may send audio to the browser vendor's service, and the raw-retention
  // note under the composer says so. Dictated text stays editable and is never sent by itself.
  const vc = voiceCfg.data;
  const voiceLang = vc?.language === 'ar' ? (vc.dialect || 'ar-LY') : vc?.language === 'en' ? 'en-GB' : i18n.language === 'ar' ? (vc?.dialect || 'ar-LY') : 'en-GB';
  const dictationOn = extensions.voice.enabled && extensions.voice.input
    && vc?.enabled === true && vc.dictation_enabled && !vc.emergency_stop && vc.provider === 'browser';
  const dictationBlocked = extensions.voice.enabled && extensions.voice.input
    && vc?.enabled === true && vc.dictation_enabled && !vc.emergency_stop && vc.provider !== 'browser';
  const readAloudOn = extensions.voice.enabled && extensions.voice.output
    && vc?.enabled === true && vc.tts_enabled && !vc.emergency_stop;
  const startListening = () => {
    const rec = recognition();
    if (!rec) { setVoiceNote(t('voice.dictation_unsupported')); return; }
    setVoiceNote(null);
    setInterim('');
    rec.lang = voiceLang;
    rec.interimResults = true;
    rec.onresult = (e) => {
      let interimText = '';
      for (let i = 0; i < e.results.length; i += 1) {
        const alt = e.results[i]?.[0];
        if (!alt?.transcript) continue;
        if (e.results[i]?.isFinal) {
          const text = alt.transcript;
          setQ((prev) => (prev ? `${prev} ${text}` : text));
          if (typeof alt.confidence === 'number' && alt.confidence > 0 && alt.confidence < 0.6) {
            setVoiceNote(t('voice.low_confidence'));
          }
        } else {
          interimText += alt.transcript;
        }
      }
      setInterim(interimText);
    };
    rec.onend = () => { setListening(false); setInterim(''); };
    rec.onerror = () => { setListening(false); setInterim(''); setVoiceNote(t('voice.mic_denied')); };
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const speak = (text: string) => {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = voiceLang;
    u.rate = Math.min(1.5, Math.max(0.75, vc?.tts_rate ?? 1));
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(u);
  };

  if (!feats.data) return <p className="text-sm text-mute" data-testid="ask-exp-loading">{t('ask.waiting')}</p>;
  if (!feats.data.enabled) {
    return (
      <div className="space-y-2" data-testid="page-ask-off">
        <h2 className="flex items-center gap-2 font-bold"><Sparkles size={16} aria-hidden />{t('ask.title')}</h2>
        <p className="text-sm text-mute">{t('ask.subtitle')}</p>
        <p className="text-sm">{t('ask.off')}</p>
      </div>
    );
  }

  const writingOn = extensions.writing.enabled;

  return (
    <div className="space-y-3" data-testid="ask-experience">
      {(ctx?.surface || ctx?.screen || ctx?.entity || (ctx?.selection?.length ?? 0) > 0) && (
        <div className="flex flex-wrap items-center gap-1 text-xs" data-testid="ask-context-bar" aria-label={t('ask.context')}>
          <span className="font-semibold">{t('ask.context')}:</span>
          {ctx?.surface && <span className="chip bg-card2" data-testid="ask-context-surface">{t(`ask.surface_${ctx.surface}`, { defaultValue: ctx.surface })}</span>}
          {ctx?.screen && <span className="chip bg-card2" data-testid="ask-context-screen">{ctx.screen}</span>}
          {ctx?.entity && <span className="chip bg-card2" data-testid="ask-context-entity">{ctx.entity.label ?? `${ctx.entity.kind} ${ctx.entity.id}`}</span>}
          {(ctx?.selection?.length ?? 0) > 0 && (
            <span className="chip bg-card2" data-testid="ask-context-selection">
              {t('ask.selection_count', { count: ctx!.selection!.length })}
            </span>
          )}
          {ctx?.period && <span className="chip bg-card2">{ctx.period}</span>}
          <button type="button" className="btn btn-sm" data-testid="ask-context-clear" onClick={() => setCtx(null)}>
            {t('ask.context_clear')}
          </button>
        </div>
      )}

      {last?.state && (
        <div className="flex flex-wrap gap-1 text-xs text-mute" data-testid="ask-state-bar" aria-label={t('ask.state')}>
          <span className="chip bg-card2">{t(`ask.engine_${last.state.engine}`, { defaultValue: last.state.engine })}</span>
          {last.state.period && <span className="chip bg-card2">{last.state.period}</span>}
          {last.state.selection_count > 0 && (
            <span className="chip bg-card2">{t('ask.selection_count', { count: last.state.selection_count })}</span>
          )}
        </div>
      )}

      <div className={`space-y-3 overflow-y-auto ${compact ? 'max-h-[50dvh]' : ''}`} data-testid="ask-turns" aria-live="polite">
        {turns.map((turn, i) => (
          <div key={i} className="space-y-2" data-testid={`ask-turn-${i}`}>
            <p className="ms-auto max-w-[85%] rounded bg-card2 p-2 text-sm" data-testid={`ask-turn-q-${i}`}>{turn.question}</p>
            <AnswerBundle
              question={turn.question}
              answer={turn.answer}
              onClarify={send}
              onQuick={quick}
              onConfirm={() =>
                ask.mutate(
                  { question: turn.question, confirmed: turn.answer.generated, context: ctx ?? undefined },
                  { onSuccess: (answer) => setTurns((prev) => prev.map((x, k) => (k === i ? { ...x, answer } : x))) },
                )
              }
              confirmPending={ask.isPending}
            />
          </div>
        ))}
        {ask.isPending && <p className="animate-pulse text-sm text-mute" data-testid="ask-waiting">{t('ask.waiting')}</p>}
      </div>

      {last && experience.feedback && (
        <div className="flex items-center gap-1 text-xs" data-testid="ask-feedback">
          <span className="text-mute">{t('ask.feedback')}</span>
          {(['up', 'down'] as const).map((rating) => (
            <button
              key={rating}
              type="button"
              className="btn btn-sm"
              data-testid={`ask-feedback-${rating}`}
              aria-label={t(`ask.feedback_${rating}`)}
              disabled={feedbackDone !== null}
              onClick={() =>
                ext.mutate(
                  { action: 'feedback', rating, request_id: last.id ?? undefined },
                  { onSuccess: () => setFeedbackDone(rating) },
                )
              }
            >
              {rating === 'up' ? '▲' : '▼'}
            </button>
          ))}
          {feedbackDone && <span data-testid="ask-feedback-done">{t('ask.feedback_done')}</span>}
        </div>
      )}

      {writingOn && (
        <div className="flex flex-wrap gap-1" role="tablist" aria-label={t('ask.writing')} data-testid="ask-modes">
          {(['ask', 'draft', 'rewrite', 'summarize', 'translate'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              className={`btn btn-sm ${mode === m ? 'btn-accent' : ''}`}
              data-testid={`ask-mode-${m}`}
              onClick={() => setMode(m)}
            >
              {t(`ask.mode_${m}`)}
            </button>
          ))}
        </div>
      )}

      {mode !== 'ask' && writingOn ? (
        <div className="space-y-2" data-testid="ask-writing">
          <label className="block text-sm">
            <span className="sr-only">{t('ask.writing_text')}</span>
            <textarea
              className="input w-full"
              rows={4}
              data-testid="ask-writing-text"
              placeholder={t('ask.writing_text')}
              value={writingText}
              onChange={(e) => setWritingText(e.target.value)}
            />
          </label>
          <div className="flex flex-wrap items-center gap-1">
            <input
              className="input flex-1"
              data-testid="ask-input"
              placeholder={t('ask.writing_instruction')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-accent"
              data-testid="ask-writing-run"
              disabled={ext.isPending}
              onClick={() =>
                runExtension({
                  action: 'writing',
                  mode,
                  text: writingText,
                  target_language: i18n.language === 'ar' ? 'en' : 'ar',
                })
              }
            >
              {t('ask.writing_run')}
            </button>
          </div>
          <p className="text-xs text-mute">{t('ask.writing_draft_note')}</p>
        </div>
      ) : (
        <div className="flex items-center gap-1">
          <label className="flex-1">
            <span className="sr-only">{t('ask.placeholder')}</span>
            <input
              className="input w-full"
              data-testid="ask-input"
              maxLength={2000}
              placeholder={t('ask.placeholder')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); send(q); } }}
            />
          </label>
          {dictationOn && (
            <button
              type="button"
              className="btn min-h-11 min-w-11"
              data-testid="ask-voice-input"
              aria-label={t('ask.voice_input')}
              aria-pressed={listening}
              title={t('ask.voice_input')}
              onClick={() => (listening ? recRef.current?.stop() : startListening())}
            >
              {listening ? <Square size={14} aria-hidden /> : <Mic size={14} aria-hidden />}
            </button>
          )}
          {readAloudOn && last?.text && (
            <button
              type="button"
              className="btn min-h-11 min-w-11"
              data-testid="ask-voice-output"
              aria-label={t('ask.voice_output')}
              aria-pressed={speaking}
              title={t('ask.voice_output')}
              onClick={() => (speaking ? window.speechSynthesis?.cancel() : speak(last.text ?? ''))}
            >
              <Volume2 size={14} aria-hidden />
            </button>
          )}
          <button
            type="button"
            className="btn btn-accent min-h-11"
            data-testid="ask-send"
            disabled={ask.isPending || q.trim().length < 2}
            onClick={() => send(q)}
          >
            <Send size={14} aria-hidden />{t('ask.send')}
          </button>
        </div>
      )}
      {listening && (
        <p role="status" className="text-xs text-mute" data-testid="ask-voice-listening">
          {t('voice.recording')}{interim ? ` - ${interim}` : ''}
        </p>
      )}
      {dictationOn && (
        <p className="text-xs text-mute" data-testid="ask-voice-raw-note">
          {(vc?.raw_retention_days ?? 0) === 0 ? t('voice.raw_zero_note') : t('voice.raw_kept_note', { n: vc?.raw_retention_days ?? 0 })}
        </p>
      )}
      {dictationBlocked && <p role="status" className="text-xs text-mute" data-testid="ask-voice-provider-unavailable">{t('voice.provider_unavailable')}</p>}
      {voiceNote && <p role="alert" className="text-xs text-lateInk" data-testid="ask-voice-note">{voiceNote}</p>}
      {ask.isError && <p role="alert" className="text-sm text-lateInk" data-testid="ask-error">{errText(ask.error, t)}</p>}
      {extOut && (
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-panel p-2 text-xs" data-testid="ask-ext-output">{extOut}</pre>
      )}
    </div>
  );
}

function AnswerBundle({
  question,
  answer,
  onClarify,
  onQuick,
  onConfirm,
  confirmPending,
}: {
  question: string;
  answer: AskAnswerBundle;
  onClarify: (q: string) => void;
  onQuick: (a: AskQuickAction) => void;
  onConfirm: () => void;
  confirmPending: boolean;
}) {
  const { t, i18n } = useTranslation();
  const a = answer as AskAnswerBundle & Record<string, unknown>;
  const aiState = useAiState();
  const save = useAiSaveAnswer();
  const [saved, setSaved] = useState<AiSavedAnswer | null>(null);
  // Save an AI answer as a report (0.15.9589) inside the ONE Ask experience:
  // shown only in the read_write AI mode behind the single Ask gate (ai view
  // role in membership scope); the server door re-checks the right, re-reads
  // every cited record as the caller, and writes owner-only with an audit row.
  const answerText = answer.narrative ?? answer.text ?? '';
  const saveSources = ((answer as { sources?: { entity: string; id: string; display: string }[] }).sources ?? [])
    .filter((s) => ['register-record', 'task', 'document', 'company', 'warehouse-item'].includes(s.entity))
    .map((s) => ({ entity: s.entity, id: s.id, display: s.display.slice(0, 300) }));
  const maxChart = Math.max(1, ...(answer.chart?.series.map((s) => s.value) ?? [1]));
  return (
    <div className="card max-w-[95%] space-y-2 p-3" data-testid="ask-answer">
      <p className="text-xs font-semibold uppercase text-mute" data-testid="ask-engine">
        {t(`ask.engine_${answer.engine}`, { defaultValue: answer.engine })}
      </p>

      {answer.clarification?.needed && (
        <div className="space-y-1" data-testid="ask-clarification">
          <p className="text-sm">{t('ask.clarify')}</p>
          <div className="flex flex-wrap gap-1">
            {answer.clarification.options.map((o) => (
              <button key={o.key} type="button" className="btn btn-sm" data-testid={`ask-clarify-${o.key}`} onClick={() => onClarify(o.question)}>
                {i18n.language === 'ar' ? o.label_ar : o.label_en}
              </button>
            ))}
          </div>
        </div>
      )}

      {answer.pending && answer.generated && (
        <div className="space-y-2 rounded border border-line p-3" data-testid="ask-pending">
          <p className="text-sm">{t('ask.model_pending')}</p>
          {answer.generated.note && <p className="text-sm text-mute" data-testid="ask-pending-note">{answer.generated.note}</p>}
          <pre className="max-h-40 overflow-auto rounded bg-panel p-2 text-xs" data-testid="ask-pending-filter">
            {JSON.stringify(answer.generated.filter, null, 2)}
          </pre>
          <button type="button" className="btn btn-accent" data-testid="ask-confirm-run" disabled={confirmPending} onClick={onConfirm}>
            {t('ask.confirm_run')}
          </button>
        </div>
      )}

      {(answer.narrative || answer.text) && (
        <p className="whitespace-pre-wrap text-sm" data-testid="ask-text">{answer.narrative ?? answer.text}</p>
      )}

      {answer.table && answer.table.rows.length > 0 && (
        <div className="overflow-x-auto" data-testid="ask-table" role="table" aria-label={answer.table.columns.join(', ')}>
          <div role="row" className="flex gap-3 text-xs text-mute">
            {answer.table.columns.map((c) => <span key={c} role="columnheader" className="min-w-24 p-1 text-start">{c}</span>)}
          </div>
          {answer.table.rows.slice(0, 20).map((row, i) => (
            <div key={i} role="row" className="flex gap-3 text-sm">
              {row.map((cell, k) => <span key={k} role="cell" className="min-w-24 p-1">{cell ?? '—'}</span>)}
            </div>
          ))}
        </div>
      )}

      {answer.chart && answer.chart.series.length > 0 && (
        <div className="space-y-1" data-testid="ask-chart" role="img" aria-label={t('ask.chart')}>
          {answer.chart.series.slice(0, 12).map((s) => (
            <div key={s.label} className="flex items-center gap-2 text-xs">
              <span className="w-28 truncate">{s.label}</span>
              <span className="h-3 rounded bg-accent" style={{ width: `${Math.max(2, (s.value / maxChart) * 100)}%` }} />
              <b className="mono">{s.value}</b>
            </div>
          ))}
        </div>
      )}

      {!!a.digest && (
        <div className="space-y-1" data-testid="ask-digest">
          <p className="text-sm font-semibold" data-testid="ask-digest-title">
            {(a.digest as { total: number }).total > 0
              ? t('ask.digest_title', { days: (a.digest as { days: number }).days, total: (a.digest as { total: number }).total })
              : t('ask.digest_empty', { days: (a.digest as { days: number }).days })}
          </p>
          <ul className="list-inside list-disc space-y-1 text-sm">
            {((a.digest as { items: { title: string; fires: number; link?: string }[] }).items).map((d, i) => (
              <li key={i} data-testid={`ask-digest-item-${i}`}>
                {d.link ? <Link className="link" to={d.link}>{d.title}</Link> : d.title} ({d.fires})
              </li>
            ))}
          </ul>
        </div>
      )}

      {!!a.count && (
        <div data-testid="ask-count">
          <p className="text-sm" data-testid="ask-count-total">{t('ask.count_sites', { total: (a.count as { total: number }).total })}</p>
          <ul className="space-y-1">
            {((a.count as { sample: { title: string; href: string }[] }).sample).map((r, i) => (
              <li key={i} className="text-sm"><Link className="text-accent hover:underline" to={r.href}>{r.title}</Link></li>
            ))}
          </ul>
        </div>
      )}

      {!!a.groups && (
        <div className="space-y-2" data-testid="ask-groups">
          {((a.groups as { type: string; total: number; items: { title: string; subtitle?: string; href: string }[] }[])).map((g) => (
            <div key={g.type}>
              <p className="text-xs font-semibold uppercase text-mute">{t(`search.group_${g.type}`, { defaultValue: g.type })}</p>
              <ul className="space-y-1">
                {g.items.map((h, i) => (
                  <li key={`${g.type}-${i}`} className="text-sm">
                    <Link className="text-accent hover:underline" to={h.href}>{h.title}</Link>
                    {h.subtitle && <span className="text-mute"> · {h.subtitle}</span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {!!a.kpis && (
        <ul className="space-y-1" data-testid="ask-kpis">
          {((a.kpis as { code: string; value: number | null; unit: string }[])).map((k) => (
            <li key={k.code} className="flex items-center justify-between gap-2 text-sm">
              <span>{t(`kpi.${k.code}`, { defaultValue: k.code })}</span>
              <b className="mono">{k.value ?? '—'}{k.unit ? ` ${k.unit}` : ''}</b>
            </li>
          ))}
        </ul>
      )}

      {!!a.checks && ((a.checks as unknown[]).length > 0) && (
        <ul className="space-y-1" data-testid="ask-checks">
          {((a.checks as { kind: string; name_en?: string; name_ar?: string; href: string; expired?: number; soon?: number; lead_days?: number; count?: number; names?: string[] }[])).map((c, i) => (
            <li key={i} className="text-sm">
              <Link className="text-accent hover:underline" to={c.href}>
                {c.kind === 'expiry' && t('ask.check_expiry', { name: c.name_en, expired: c.expired, soon: c.soon, days: c.lead_days })}
                {c.kind === 'failed_jobs' && t('ask.check_failed_jobs', { count: c.count, names: (c.names ?? []).join(', ') })}
                {c.kind === 'link_health' && t('ask.check_link_health', { count: c.count })}
                {c.kind === 'team_certs' && t('ask.check_team_certs', { expired: c.expired, soon: c.soon })}
              </Link>
            </li>
          ))}
        </ul>
      )}

      {!!a.views && (
        <ul className="space-y-1" data-testid="ask-views">
          {((a.views as { id: string; name: string }[])).map((v) => <li key={v.id} className="text-sm">{v.name}</li>)}
        </ul>
      )}

      {!!a.report && (
        <p className="text-sm" data-testid="ask-report">
          <Link className="text-accent hover:underline" to={(a.report as { href: string }).href}>
            {(a.report as { matched?: string }).matched
              ? t('ask.report_matched', { name: (a.report as { matched: string }).matched })
              : t('ask.report_templates')}
          </Link>
        </p>
      )}

      {!!a.hints && (
        <div data-testid="ask-hints">
          <p className="text-sm">{t('ask.hints_title')}</p>
          <ul className="list-inside list-disc text-sm text-mute">
            {((a.hints as string[])).map((h) => <li key={h}>{t(`ask.hint_${h}`, { defaultValue: h })}</li>)}
          </ul>
        </div>
      )}

      {answer.citations && answer.citations.length > 0 && (
        <ul className="flex flex-wrap gap-1" data-testid="ask-citations">
          {answer.citations.map((c, i) => (
            <li key={i}><Link className="chip bg-card2 text-ink hover:underline" to={c.href}>{c.label}</Link></li>
          ))}
        </ul>
      )}

      {answer.query_plan && (
        <details data-testid="ask-query-plan">
          <summary className="cursor-pointer text-xs font-semibold text-mute">{t('ask.query_plan')}</summary>
          <pre className="max-h-40 overflow-auto rounded bg-panel p-2 text-xs">{JSON.stringify(answer.query_plan, null, 2)}</pre>
        </details>
      )}

      {answer.quick_actions && answer.quick_actions.length > 0 && (
        <div className="flex flex-wrap gap-1" data-testid="ask-quick-actions">
          {answer.quick_actions.map((act) =>
            act.kind === 'navigate' && act.href ? (
              <Link key={act.key} className="btn btn-sm" data-testid={`ask-quick-${act.key}`} to={act.href}>
                {i18n.language === 'ar' ? act.label_ar : act.label_en}
              </Link>
            ) : (
              <button key={act.key} type="button" className="btn btn-sm" data-testid={`ask-quick-${act.key}`} onClick={() => onQuick(act as AskQuickAction)}>
                {i18n.language === 'ar' ? act.label_ar : act.label_en}
              </button>
            ),
          )}
        </div>
      )}

      {answerText && !answer.pending && aiState.data?.access === 'read_write' && !saved && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn btn-sm min-h-11"
            data-testid="ask-save-report"
            disabled={save.isPending}
            onClick={() => save.mutate(
              {
                title: question.trim().slice(0, 200),
                question: question.trim(),
                answer: answerText,
                sources: saveSources,
                ai_call_id: answer.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(answer.id) ? answer.id : null,
              },
              { onSuccess: (r) => setSaved(r) },
            )}
          >
            {t('ai.ask.save')}
          </button>
          {save.isError && <p role="alert" className="text-sm text-lateInk" data-testid="ask-save-error">{errText(save.error, t)}</p>}
        </div>
      )}
      {saved && (
        <div className="flex flex-wrap items-center gap-2" data-testid="ask-saved-report">
          <span className="text-xs text-mute">{t('ai.ask.saved')}</span>
          <a className="text-xs underline" data-testid="ask-export-md" href={`${API_BASE}/ai/answers/${saved.id}/export?format=md`}>{t('ai.ask.export_md')}</a>
          <a className="text-xs underline" data-testid="ask-export-csv" href={`${API_BASE}/ai/answers/${saved.id}/export?format=csv`}>{t('ai.ask.export_csv')}</a>
        </div>
      )}

      {!!a.links && (
        <p className="flex flex-wrap gap-3 text-sm" data-testid="ask-links">
          {((a.links as { key: string; href: string }[])).map((l) => (
            <Link key={l.key} className="text-accent hover:underline" to={l.href}>
              {t(`ask.link_${l.key}`, { defaultValue: l.key })}
            </Link>
          ))}
        </p>
      )}
    </div>
  );
}
