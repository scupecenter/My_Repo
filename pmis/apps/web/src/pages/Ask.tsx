import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAsk, useAskFeatures, type AskAnswer } from '@/api/ask';
import { AskAnswerCard } from '@/components/AskAnswerCard';
import { errText } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';

/**
 * N-140 "Ask" stage A (migration 3210, contract 0.15.3210): one question box over the workspace data, in English or Arabic.
 * The deterministic engine resolves the phrasing onto the existing read paths (KPI catalogue, saved views, search, reports)
 * and answers with links; every answer is computed as the asking user. Off by default: while `ask.features` is off the page
 * says so and asks nothing. Read-only by construction.
 */
export function Ask() {
  const { t } = useTranslation();
  const feats = useAskFeatures();
  const ask = useAsk();
  const [q, setQ] = useState('');
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  if (!feats.data) return <QueryFallback queries={[feats]} testid="ask-loading" />;
  if (!feats.data.enabled)
    return (
      <section className="card mx-auto mt-8 max-w-xl space-y-2 p-4" data-testid="page-ask-off">
        <h1 className="text-lg font-bold">{t('ask.title')}</h1>
        <p className="text-sm text-mute">{t('ask.subtitle')}</p>
        <p className="text-sm">{t('ask.off')}</p>
      </section>
    );
  const send = () => {
    const question = q.trim();
    if (question.length < 3) return;
    ask.mutate({ question }, { onSuccess: (a) => setAnswer(a) });
  };
  return (
    <section className="mx-auto mt-8 max-w-xl space-y-4" data-testid="page-ask">
      <div>
        <h1 className="text-lg font-bold">{t('ask.title')}</h1>
        <p className="text-sm text-mute">{t('ask.subtitle')}</p>
      </div>
      <div className="card space-y-3 p-4">
        <label className="block text-sm">
          <span className="sr-only">{t('ask.placeholder')}</span>
          <input
            className="input w-full"
            data-testid="ask-input"
            value={q}
            placeholder={t('ask.placeholder')}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') send(); }}
          />
        </label>
        <button type="button" className="btn btn-accent" data-testid="ask-send" disabled={ask.isPending || q.trim().length < 3} onClick={send}>
          {t('ask.send')}
        </button>
        {ask.isError && <p role="alert" className="text-sm text-lateInk" data-testid="ask-error">{errText(ask.error, t)}</p>}
      </div>
      {answer && <AskAnswerCard answer={answer} />}
    </section>
  );
}
