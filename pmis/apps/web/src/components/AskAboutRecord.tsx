import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { API_BASE } from '@/api/client';
import { useAiAsk, useAiSaveAnswer, useAiState, type AiAnswer, type AiRecordKind, type AiSavedAnswer } from '@/api/ai';
import { useToast } from '@/components/Toast';

/**
 * "Ask about this record" (contract 0.15.9588): one button on every record page (register record, task, document,
 * company, warehouse item). It asks a free-form question with this record as the anchor through POST /ai/ask; the
 * answer cites the records it read. Shown only while AI is on and the ask feature switch is on; the server still
 * applies the caller's rights, row security and masked fields.
 */
export function AskAboutRecordButton({ kind, id, testid }: { kind: AiRecordKind; id: string; testid?: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const state = useAiState();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<AiAnswer | null>(null);
  const run = useAiAsk();
  const save = useAiSaveAnswer();
  const [saved, setSaved] = useState<AiSavedAnswer | null>(null);
  const tid = testid ?? `ai-ask-${kind}`;
  if (!state.data?.enabled || !state.data.features?.ask) return null;
  return (
    <div className="card space-y-2 p-3" data-testid={tid}>
      {!open && (
        <button className="btn" data-testid={`${tid}-open`} onClick={() => setOpen(true)}>{t('ai.ask.button')}</button>
      )}
      {open && (
        <>
          <textarea className="input w-full" rows={2} data-testid={`${tid}-question`} placeholder={t('ai.ask.placeholder')}
            value={question} onChange={(e) => setQuestion(e.target.value)} />
          <div className="flex gap-2">
            <button className="btn" data-testid={`${tid}-run`} disabled={!question.trim() || run.isPending}
              onClick={() => run.mutate({ question: question.trim(), records: [{ kind, id }] }, {
                onSuccess: (a) => { setAnswer(a); setSaved(null); },
                onError: (e) => toast(e.problem.detail ?? e.problem.title, 'error'),
              })}>{t('ai.ask.run')}</button>
            <button className="btn" data-testid={`${tid}-close`} onClick={() => { setOpen(false); setAnswer(null); setSaved(null); }}>{t('ai.ask.close')}</button>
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
              {state.data.access === 'read_write' && !saved && (
                <button className="btn" data-testid={`${tid}-save`} disabled={save.isPending}
                  onClick={() => save.mutate({ title: question.trim().slice(0, 200), question: question.trim(), answer: answer.text, sources: answer.sources, ai_call_id: answer.id }, {
                    onSuccess: (r) => { setSaved(r); toast(t('ai.ask.saved'), 'success'); },
                    onError: (e) => toast(e.problem.detail ?? e.problem.title, 'error'),
                  })}>{t('ai.ask.save')}</button>
              )}
              {saved && (
                <div className="flex flex-wrap gap-2" data-testid={`${tid}-saved`}>
                  <span className="text-xs text-mute">{t('ai.ask.saved')}</span>
                  <a className="text-xs underline" data-testid={`${tid}-export-md`} href={`${API_BASE}/ai/answers/${saved.id}/export?format=md`}>{t('ai.ask.export_md')}</a>
                  <a className="text-xs underline" data-testid={`${tid}-export-csv`} href={`${API_BASE}/ai/answers/${saved.id}/export?format=csv`}>{t('ai.ask.export_csv')}</a>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
