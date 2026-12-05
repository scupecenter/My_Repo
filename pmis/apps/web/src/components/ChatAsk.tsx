import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAsk, useAskFeatures, type AskAnswer } from '@/api/ask';
import type { MessageLink } from '@/api/types';
import { AskAnswerCard } from './AskAnswerCard';
import { errText } from './FormDialog';

type Tr = (key: string, opts?: Record<string, unknown>) => string;

/** The plain text of an answer for "Share in chat": figures, counts and titles only, the same rows the asker already sees. */
export function answerToText(answer: AskAnswer, question: string, t: Tr): string {
  const lines: string[] = [`${t('ask.chat_share_head')} ${question}`];
  for (const k of answer.kpis ?? []) lines.push(`${t(`kpi.${k.code}`, { defaultValue: k.code })}: ${k.value ?? '-'}${k.unit ? ` ${k.unit}` : ''}`);
  if (answer.count) {
    lines.push(t('ask.count_sites', { total: answer.count.total }));
    for (const r of answer.count.sample) lines.push(`- ${r.title}`);
  }
  for (const v of answer.views ?? []) lines.push(`- ${v.name}`);
  for (const g of answer.groups ?? []) for (const h of g.items) lines.push(`- ${h.title}${h.subtitle ? ` (${h.subtitle})` : ''}`);
  if (answer.report?.matched) lines.push(t('ask.report_matched', { name: answer.report.matched }));
  return lines.join('\n').slice(0, 5000);
}

/**
 * ASK-5: Ask inside Connect > Chat. The answer is private to the asker: it shows here, in the asker's own view, and nothing is
 * written to the thread unless the asker taps "Share in chat" (an ordinary message from the asker). It calls the same
 * `POST /ask` as the Ask page, so the answer is computed as the asker and row security applies. Renders nothing while Ask is off.
 */
export function ChatAsk({ links, request, onShare, sharing }: {
  links: MessageLink[]; request: { question: string; nonce: number } | null; onShare: (text: string) => void; sharing?: boolean;
}) {
  const { t } = useTranslation();
  const feats = useAskFeatures();
  const ask = useAsk();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [about, setAbout] = useState('');
  const [shown, setShown] = useState<{ answer: AskAnswer; question: string } | null>(null);
  const lastNonce = useRef(0);
  const enabled = feats.data?.enabled === true;
  const run = (question: string) => {
    const text = question.trim();
    if (text.length < 3) return;
    const full = about ? `${text} ${about}` : text;
    ask.mutate({ question: full }, { onSuccess: (a) => setShown({ answer: a, question: full }) });
  };
  // A "/ask <question>" typed in the reply box opens the panel and asks it, instead of sending a message.
  useEffect(() => {
    if (!enabled || !request || request.nonce === lastNonce.current) return;
    lastNonce.current = request.nonce;
    setOpen(true);
    setQ(request.question);
    ask.mutate({ question: request.question }, { onSuccess: (a) => setShown({ answer: a, question: request.question }) });
  }, [enabled, request, ask]);
  if (!enabled) return null;
  const labels = links.filter((l) => l.label);
  return (
    <div className="mt-2" data-testid="chat-ask">
      <button type="button" className="btn" data-testid="chat-ask-toggle" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{t('ask.title')}</button>
      {open && (
        <div className="card mt-2 space-y-2 p-3" data-testid="chat-ask-panel">
          <p className="text-xs text-mute" data-testid="chat-ask-private">{t('ask.chat_private')}</p>
          <input className="input w-full" data-testid="chat-ask-input" value={q} placeholder={t('ask.placeholder')} onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') run(q); }} />
          {labels.length > 0 && (
            <label className="block text-sm">{t('ask.chat_about')}
              <select className="input mt-1 w-full font-normal" data-testid="chat-ask-about" value={about} onChange={(e) => setAbout(e.target.value)}>
                <option value="">{t('ask.chat_about_none')}</option>
                {labels.map((l, i) => <option key={i} value={l.label}>{l.label}</option>)}
              </select>
            </label>
          )}
          <button type="button" className="btn btn-accent" data-testid="chat-ask-send" disabled={ask.isPending || q.trim().length < 3} onClick={() => run(q)}>{t('ask.send')}</button>
          {ask.isError && <p role="alert" className="text-sm text-lateInk" data-testid="chat-ask-error">{errText(ask.error, t)}</p>}
          {shown && (
            <>
              <AskAnswerCard answer={shown.answer} />
              <button type="button" className="btn" data-testid="chat-ask-share" disabled={sharing} onClick={() => onShare(answerToText(shown.answer, shown.question, t))}>{t('ask.chat_share')}</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
