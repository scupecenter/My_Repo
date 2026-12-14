import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Sparkles, Share2 } from 'lucide-react';
import { useAskFeatures, useAskMessages, useAskQuestion, useShareAskAnswer } from '@/api/ask';

/**
 * Ask inside Connect Chat (3249): the same Connect Ask surface and engine bridge as the top-bar panel
 * (POST /connect/ask/questions, answered by the Ask carrier through answerConnectThread) - no parallel
 * engine. The answer is private to the asker; it enters this chat only through the explicit Share button,
 * which shows exactly what will be posted. Role rights and thread membership are enforced by the doors:
 * sharing re-checks membership of the target thread server-side.
 */
export function ChatAsk({ threadId }: { threadId: string }) {
  const { t } = useTranslation();
  const features = useAskFeatures();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [askThreadId, setAskThreadId] = useState<string | null>(null);
  const [confirmShare, setConfirmShare] = useState<string | null>(null);
  const ask = useAskQuestion();
  const messages = useAskMessages(askThreadId);
  const share = useShareAskAnswer(askThreadId ?? '');
  if (features.data?.enabled !== true) return null;
  const rows = messages.data ?? [];
  const waiting = ask.isPending || (rows.length > 0 && rows[rows.length - 1]!.role === 'question');
  const send = () => {
    const q = question.trim();
    if (!q || ask.isPending) return;
    setQuestion('');
    ask.mutate({ thread_id: askThreadId ?? undefined, question: q }, { onSuccess: (r) => setAskThreadId(r.thread_id) });
  };
  return (
    <div className="mt-2 rounded-md border border-line p-2" data-testid="chat-ask">
      <button type="button" className="btn btn-sm" data-testid="chat-ask-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Sparkles size={14} aria-hidden />{t('ask.title')}
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          <p className="text-xs text-mute">{t('ask.chat_private_note')}</p>
          <div className="space-y-1" data-testid="chat-ask-messages">
            {rows.map((m) => (
              <div key={m.id} className={m.role === 'question' ? 'text-sm' : 'card p-2 text-sm'} data-testid={`chat-ask-msg-${m.role}`}>
                <p className="whitespace-pre-wrap">{m.body}</p>
                {m.role === 'answer' && m.citations.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {m.citations.map((c, i) => <Link key={i} to={c.href} className="chip bg-card2 text-ink hover:underline" data-testid={`chat-ask-cite-${i}`}>{c.label}</Link>)}
                  </div>
                )}
                {m.role === 'answer' && features.data?.allow_share_to_thread === true && confirmShare !== m.id && (
                  <button type="button" className="btn btn-sm mt-1" data-testid="chat-ask-share" onClick={() => setConfirmShare(m.id)}>
                    <Share2 size={12} aria-hidden />{t('ask.share')}
                  </button>
                )}
                {m.role === 'answer' && confirmShare === m.id && (
                  <div className="mt-1 space-y-1" data-testid="chat-ask-share-confirm-box">
                    <p className="text-xs text-mute">{t('ask.share_confirm_note')}</p>
                    <p className="whitespace-pre-wrap rounded bg-card2 p-2 text-sm">{m.body}</p>
                    <button type="button" className="btn btn-sm btn-accent" data-testid="chat-ask-share-confirm" disabled={share.isPending}
                      onClick={() => share.mutate({ message_id: m.id, target_thread_id: threadId }, { onSuccess: () => setConfirmShare(null) })}>{t('ask.share_confirm')}</button>
                    <button type="button" className="btn btn-sm" data-testid="chat-ask-share-cancel" onClick={() => setConfirmShare(null)}>{t('common.cancel')}</button>
                  </div>
                )}
              </div>
            ))}
            {waiting && <p role="status" className="text-xs text-mute" data-testid="chat-ask-waiting">{t('ask.waiting')}</p>}
            {ask.isError && <p role="alert" className="text-xs text-lateInk" data-testid="chat-ask-error">{t('ask.no_access')}</p>}
          </div>
          <div className="flex items-center gap-1">
            <input className="input flex-1" data-testid="chat-ask-input" maxLength={2000} placeholder={t('ask.placeholder')} value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } }} />
            <button type="button" className="btn btn-accent btn-sm" data-testid="chat-ask-send" disabled={!question.trim() || ask.isPending} onClick={send}>{t('ask.send')}</button>
          </div>
        </div>
      )}
    </div>
  );
}
