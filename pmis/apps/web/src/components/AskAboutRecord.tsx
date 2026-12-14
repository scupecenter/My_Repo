import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAiAsk, useAiAskCreateSession, useAiAskDeleteSession, useAiAskRenameSession, useAiAskSessions, useAiState, type AiAnswer, type AiRecordKind } from '@/api/ai';
import { useToast } from '@/components/Toast';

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
 */
export function AskAboutRecordButton({ kind, id, testid }: { kind: AiRecordKind; id: string; testid?: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const state = useAiState();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<AiAnswer | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [turns, setTurns] = useState(0);
  const [semantic, setSemantic] = useState(false);
  const run = useAiAsk();
  const createSession = useAiAskCreateSession();
  const deleteSession = useAiAskDeleteSession();
  const renameSession = useAiAskRenameSession();
  const [title, setTitle] = useState('');
  const memoryOn = !!state.data?.features?.ask && !!state.data?.features?.ask_memory;
  const semanticOn = !!state.data?.features?.semantic_index;
  const sessions = useAiAskSessions(open && memoryOn);
  const tid = testid ?? `ai-ask-${kind}`;
  if (!state.data?.enabled || !state.data.features?.ask) return null;

  const ask = (sid: string | null) => {
    run.mutate({ question: question.trim(), records: [{ kind, id }], ...(sid ? { session_id: sid } : {}), ...(semantic ? { semantic: true } : {}) }, {
      onSuccess: (a) => { setAnswer(a); if (sid) setTurns((n) => n + 1); setQuestion(''); },
      onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err'),
    });
  };

  const startSession = () => {
    createSession.mutate(undefined, {
      onSuccess: (s) => setSessionId(s.id),
      onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err'),
    });
  };

  const dropSession = () => {
    if (!sessionId) return;
    deleteSession.mutate(sessionId, {
      onSuccess: () => { setSessionId(null); setTurns(0); },
      onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err'),
    });
  };

  return (
    <div className="card space-y-2 p-3" data-testid={tid}>
      {!open && (
        <button className="btn" data-testid={`${tid}-open`} onClick={() => setOpen(true)}>{t('ai.ask.button')}</button>
      )}
      {open && (
        <>
          {memoryOn && !sessionId && (
            <div className="flex flex-wrap items-center gap-2" data-testid={`${tid}-sessions`}>
              <button className="btn" data-testid={`${tid}-session-new`} disabled={createSession.isPending} onClick={startSession}>{t('ai.ask.session_new')}</button>
              {(sessions.data ?? []).length > 0 && (
                <select className="input min-w-0 max-w-full flex-1" data-testid={`${tid}-session-pick`} value="" onChange={(e) => { if (e.target.value) { setSessionId(e.target.value); setTurns(0); } }}>
                  <option value="">{t('ai.ask.session_pick')}</option>
                  {(sessions.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.title || t('ai.ask.session_untitled')}</option>)}
                </select>
              )}
            </div>
          )}
          {memoryOn && sessionId && (
            <div className="flex flex-wrap items-center gap-2" data-testid={`${tid}-session-active`}>
              <span className="text-xs text-mute">{t('ai.ask.session_active', { count: turns })}</span>
              <input className="input min-w-0 flex-1" data-testid={`${tid}-session-title`} placeholder={t('ai.ask.session_rename_placeholder')} aria-label={t('ai.ask.session_rename')} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
              <button className="btn" data-testid={`${tid}-session-rename`} disabled={!title.trim() || renameSession.isPending} onClick={() => renameSession.mutate({ id: sessionId, title: title.trim() }, { onSuccess: () => setTitle(''), onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err') })}>{t('ai.ask.session_rename')}</button>
              <button className="btn" data-testid={`${tid}-session-delete`} disabled={deleteSession.isPending} onClick={dropSession}>{t('ai.ask.session_delete')}</button>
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
            <button className="btn" data-testid={`${tid}-run`} disabled={!question.trim() || run.isPending}
              onClick={() => ask(sessionId)}>{t('ai.ask.run')}</button>
            <button className="btn" data-testid={`${tid}-close`} onClick={() => { setOpen(false); setAnswer(null); }}>{t('ai.ask.close')}</button>
          </div>
          {answer && (
            <div className="space-y-2" data-testid={`${tid}-answer`}>
              <p className="whitespace-pre-wrap text-sm">{answer.text}</p>
              <div className="flex flex-wrap gap-2" data-testid={`${tid}-sources`}>
                <span className="text-xs text-mute">{t('ai.sources')}</span>
                {answer.sources.map((s, i) => (
                  s.entity === 'company'
                    ? <Link key={`${s.entity}-${s.id}`} className="text-xs underline" data-testid={`${tid}-source-${i}`} to={`/companies/${s.id}`}>{s.display}</Link>
                    : <span key={`${s.entity}-${s.id}`} className="text-xs" data-testid={`${tid}-source-${i}`}>{s.display}</span>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
