import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAiAsk, useAiAskAvailability, useAiState, type AiAnswer, type AiRecordKind } from '@/api/ai';
import { useToast } from '@/components/Toast';

/**
 * "Ask about this record" (contract 0.15.9588): one button on every record page (register record, task, document,
 * company, warehouse item). It asks a free-form question with this record as the anchor through POST /ai/ask; the
 * answer cites the records it read. Shown only while AI is on and the ask feature switch is on (the Ask module's own switch and caps govern the answer, delegated server-side); the server still
 * applies the caller's rights, row security and masked fields.
 */
export function AskAboutRecordButton({ kind, id, testid }: { kind: AiRecordKind; id: string; testid?: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const state = useAiState();
  const availability = useAiAskAvailability();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<AiAnswer | null>(null);
  const run = useAiAsk();
  const tid = testid ?? `ai-ask-${kind}`;
  if (!state.data?.enabled || !state.data.features?.ask || availability.data?.available !== true) return null;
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
                onSuccess: setAnswer,
                onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err'),
              })}>{t('ai.ask.run')}</button>
            <button className="btn" data-testid={`${tid}-close`} onClick={() => { setOpen(false); setAnswer(null); }}>{t('ai.ask.close')}</button>
          </div>
          {answer && (
            <div className="space-y-2" data-testid={`${tid}-answer`}>
              <p className="whitespace-pre-wrap text-sm">{answer.text}</p>
              <div className="flex flex-wrap gap-2" data-testid={`${tid}-sources`}>
                <span className="text-xs text-mute">{t('ai.sources')}</span>
                {answer.sources.map((s, i) => (
                  s.href
                    ? <Link key={`${s.entity}-${s.id}`} className="text-xs underline" data-testid={`${tid}-source-${i}`} to={s.href}>{s.display}</Link>
                    : s.entity === 'company'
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
