import { PANEL_W } from '@/lib/popoverWidth';
import * as Popover from '@radix-ui/react-popover';
import { Sparkles, Trash2, Share2, ChevronLeft, ChevronRight, Send } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { useAskFeatures, useAskMessages, useAskQuestion, useAskThreads, useDropAskThread, useShareAskAnswer } from '@/api/ask';
import { useMessageThreads } from '@/api/msg';
import { EmptyState, LoadingSkeleton } from './States';
import '../styles/connect.css';

/**
 * 8080 (design docs/spec/connect-ask.md): the top-bar Ask button and its panel. A conversation, not a page: questions
 * start-aligned, answers end-aligned in each direction, a citation chip under each answer (every link opens the real
 * screen with the asker's own access), follow-ups keep the context. The engine (N-140) answers asynchronously: while
 * the last word is a question the panel shows the waiting skeleton. While the door is off, no button shows at all.
 */
export function AskButton() {
  const { t } = useTranslation();
  const features = useAskFeatures();
  const [open, setOpen] = useState(false);
  const [initialQ, setInitialQ] = useState('');
  useEffect(() => {
    const h = (e: Event) => { setInitialQ(String((e as CustomEvent).detail?.question ?? '')); setOpen(true); };
    window.addEventListener('sham:ask-open', h);
    return () => window.removeEventListener('sham:ask-open', h);
  }, []);
  if (features.data?.enabled !== true) return null;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button className="btn" data-connect-surface data-testid="topbar-ask" aria-label={t('ask.title')} title={t('ask.title')}>
          <Sparkles size={16} />{t('ask.title')}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} data-testid="ask-panel" data-connect-surface className={`card z-50 ${PANEL_W} flex max-h-[70vh] flex-col p-2`}>
          {open && <AskPanel initialQ={initialQ} />}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function AskPanel({ initialQ = '' }: { initialQ?: string }) {
  const { t } = useTranslation();
  const [threadId, setThreadId] = useState<string | null>(initialQ ? '' : null);
  const threads = useAskThreads();
  const drop = useDropAskThread();
  if (threadId === null) {
    return (
      <div className="space-y-1 overflow-y-auto">
        <div className="flex items-center gap-2 p-1">
          <h2 className="me-auto text-sm font-bold">{t('ask.conversations')}</h2>
          <button className="btn btn-accent btn-sm" data-testid="ask-new" onClick={() => setThreadId('')}>{t('ask.new')}</button>
        </div>
        {threads.isPending && <LoadingSkeleton rows={3} />}
        {threads.data && threads.data.length === 0 && <EmptyState testid="ask-list-empty" title={t('ask.empty')} hint={t('ask.empty_hint')} />}
        {(threads.data ?? []).map((th) => (
          <div key={th.id} className="flex items-center gap-1 rounded px-1 py-1.5 hover:bg-hover">
            <button className="flex-1 text-start text-sm" data-testid={`ask-thread-${th.id}`} onClick={() => setThreadId(th.id)}>{th.title}</button>
            <button className="btn btn-sm" data-testid={`ask-thread-del-${th.id}`} aria-label={t('ask.delete')} onClick={() => drop.mutate({ id: th.id })}><Trash2 size={14} /></button>
          </div>
        ))}
      </div>
    );
  }
  return <AskConversation threadId={threadId || null} fresh={threadId === ''} initialQ={initialQ} onOpened={setThreadId} onBack={() => setThreadId(null)} />;
}

function AskConversation({ threadId, fresh, initialQ = '', onOpened, onBack }: { threadId: string | null; fresh: boolean; initialQ?: string; onOpened: (id: string) => void; onBack: () => void }) {
  const { t, i18n } = useTranslation();
  const features = useAskFeatures();
  const messages = useAskMessages(threadId);
  const ask = useAskQuestion();
  const [text, setText] = useState(initialQ);
  const endRef = useRef<HTMLDivElement>(null);
  const rows = messages.data ?? [];
  const waiting = ask.isPending || (rows.length > 0 && rows[rows.length - 1]!.role === 'question');
  useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'end' }); }, [rows.length, waiting]);
  const send = () => {
    const q = text.trim();
    if (!q || ask.isPending) return;
    setText('');
    ask.mutate({ thread_id: threadId ?? undefined, question: q }, {
      onSuccess: (r) => { if (fresh || threadId === null) onOpened(r.thread_id); },
      onError: () => setText(q),
    });
  };
  const noAccess = ask.error instanceof ApiError && ask.error.status === 403;
  const capped = ask.error instanceof ApiError && ask.error.status === 422;
  const Back = document.documentElement.dir === 'rtl' ? ChevronRight : ChevronLeft;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 p-1">
        <button className="btn btn-sm" data-testid="ask-back" aria-label={t('ask.conversations')} onClick={onBack}><Back size={14} /></button>
        <h2 className="text-sm font-bold">{t('ask.title')}</h2>
      </div>
      <div className="min-h-32 flex-1 space-y-2 overflow-y-auto p-1">
        {threadId !== null && messages.isPending && <LoadingSkeleton rows={3} />}
        {rows.map((m) => (
          <div key={m.id} data-testid={`ask-msg-${m.role}-${m.id}`} className={`card max-w-[85%] p-2 text-sm ${m.role === 'question' ? 'self-start bg-card2' : 'ms-auto self-end bg-openBg text-openInk'}`}>
            <p className="whitespace-pre-wrap">{m.body}</p>
            <p className="mt-1 text-xs text-mute">{new Date(m.created_at).toLocaleString(i18n.language === 'ar' ? 'ar-LY' : 'en-GB')}</p>
            {m.role === 'answer' && m.citations.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                {m.citations.map((c, i) => (
                  <Link key={i} to={c.href} className="chip gap-1 bg-card2 text-ink hover:underline" data-testid={`ask-cite-${m.id}-${i}`}>{c.label}</Link>
                ))}
              </div>
            )}
            {m.role === 'answer' && features.data?.allow_share_to_thread === true && <ShareAnswer threadId={threadId!} messageId={m.id} />}
          </div>
        ))}
        {waiting && <div className="card ms-auto max-w-[85%] animate-pulse self-end p-2 text-sm text-mute" data-testid="ask-waiting">{t('ask.waiting')}</div>}
        {noAccess && <p role="alert" className="text-sm text-lateInk" data-testid="ask-no-access">{t('ask.no_access')}</p>}
        {capped && <p role="alert" className="text-sm text-lateInk" data-testid="ask-capped">{t('ask.capped')}</p>}
        <div ref={endRef} />
      </div>
      <div className="flex items-center gap-1 p-1">
        <input className="input flex-1" data-testid="ask-input" maxLength={2000} placeholder={t('ask.placeholder')} value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } }} />
        <button className="btn btn-accent" data-testid="ask-send" aria-label={t('ask.send')} disabled={!text.trim() || ask.isPending} onClick={send}><Send size={14} /></button>
      </div>
    </div>
  );
}

/** The share-to-thread action: paste the answer, citations attached as links, into one of my Connect threads (the
 * ordinary reply door does the checks). */
function ShareAnswer({ threadId, messageId }: { threadId: string; messageId: string }) {
  const { t } = useTranslation();
  const [picking, setPicking] = useState(false);
  const threads = useMessageThreads(false);
  const share = useShareAskAnswer(threadId);
  const [done, setDone] = useState<string | null>(null);
  if (done) return <Link className="mt-1 inline-block text-xs underline" data-testid="ask-share-done" to={`/connect/chat/${done}`}>{t('ask.share_open')}</Link>;
  return (
    <div className="mt-1">
      <button className="btn btn-sm" data-testid={`ask-share-${messageId}`} onClick={() => setPicking((v) => !v)}>
        <Share2 size={12} />{t('ask.share')}
      </button>
      {picking && (
        <div className="card mt-1 max-h-40 space-y-0.5 overflow-y-auto p-1" data-testid="ask-share-picker">
          {(threads.data?.items ?? []).slice(0, 20).map((th) => (
            <button key={th.id} className="block w-full rounded px-1 py-1 text-start text-xs hover:bg-hover" data-testid={`ask-share-target-${th.id}`}
              disabled={share.isPending}
              onClick={() => share.mutate({ message_id: messageId, target_thread_id: th.id }, { onSuccess: (r) => setDone(r.thread_id) })}>
              {th.subject || th.id}
            </button>
          ))}
          {share.isError && <p role="alert" className="text-xs text-lateInk" data-testid="ask-share-error">{t('ask.share_failed')}</p>}
        </div>
      )}
    </div>
  );
}
