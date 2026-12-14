import { ChevronLeft, ChevronRight, Send, Share2, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import {
  normalizeAskExperience, useAskFeatures, useConnectAskFeatures, useAskMessages, useAskQuestion,
  useAskThreads, useDropAskThread, useShareAskAnswer, type AskContext,
} from '@/api/ask';
import { ApiError } from '@/api/client';
import { useMessageThreads } from '@/api/msg';
import { isAskExcluded, loadAskPresence, type AskPresencePrefs } from '@/lib/askPresence';
import { AskExperience } from './AskExperience';
import { EmptyState, LoadingSkeleton } from './States';
import '../styles/connect.css';

/**
 * The one Ask entry (9939, QAL-14/15/19): a clearly labelled header button on
 * wide web and ONE extended floating "Ask" entry on mobile, opening the same
 * anchored panel (bottom sheet on small screens) over the one Ask experience
 * plus the Connect conversation surface. Ctrl/Cmd+Shift+K and contextual
 * bars open it through the `ask:open` event with a visible context envelope.
 * While ask.features is off, no entry shows anywhere.
 */
export function openAsk(context?: AskContext) {
  window.dispatchEvent(new CustomEvent<AskContext>('ask:open', { detail: context ?? {} }));
}

export function askSurfaceFor(pathname: string): string {
  if (pathname.startsWith('/connect')) return 'connect';
  if (/^\/(reports|templates|dashboard)/.test(pathname)) return 'reports';
  if (/\/records\//.test(pathname) || /^\/(sites|companies|tasks)\/[^/]+/.test(pathname)) return 'records';
  if (/^\/(sites|registers|companies|tasks|my-work)/.test(pathname)) return 'tables';
  return 'centres';
}

export function AskButton() {
  const { t } = useTranslation();
  const loc = useLocation();
  const [presence, setPresence] = useState<AskPresencePrefs>(() => loadAskPresence());
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    const h = () => setPresence(loadAskPresence());
    window.addEventListener('ask:presence', h);
    return () => window.removeEventListener('ask:presence', h);
  }, []);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const h = () => setKeyboardOpen(window.innerHeight - vv.height > 150);
    vv.addEventListener('resize', h);
    return () => vv.removeEventListener('resize', h);
  }, []);
  const features = useAskFeatures();
  const connect = useConnectAskFeatures();
  const [open, setOpen] = useState(false);
  const [context, setContext] = useState<AskContext | null>(null);
  const [seed, setSeed] = useState<{ question: string; nonce: number } | null>(null);
  const seedNonce = useRef(0);
  const [tab, setTab] = useState<'ask' | 'conversations'>('ask');
  const experience = normalizeAskExperience(
    (features.data as { experience?: Parameters<typeof normalizeAskExperience>[0] } | undefined)?.experience,
  );
  useEffect(() => {
    const h = (e: Event) => {
      const detail = (e as CustomEvent<AskContext>).detail ?? {};
      const { question, ...ctx } = detail;
      setContext(ctx);
      // A seeded question (confirmed voice command) remounts the experience so it is asked once;
      // an open without one clears any old seed, and switching to conversations or closing
      // consumes it, so returning to Ask never re-sends the old question.
      setSeed(question?.trim() ? { question: question.trim(), nonce: ++seedNonce.current } : null);
      if (question?.trim()) setTab('ask');
      setOpen(true);
    };
    window.addEventListener('ask:open', h);
    return () => window.removeEventListener('ask:open', h);
  }, []);
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { setSeed(null); setOpen(false); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open ]);
  // Zero layout shift (QAL-16/24): the header slot is reserved from first
  // paint while the feature flags load, at the button's own size.
  if (features.isPending) return <span aria-hidden data-testid="ask-reserved" className="hidden min-h-11 min-w-[7.5rem] md:inline-flex" />;
  if (features.data?.enabled !== true) return null;
  if (isAskExcluded(presence, askSurfaceFor(loc.pathname))) return null;
  return (
    <>
      {experience.header && presence.show === 'full' && (
        <button
          type="button"
          className="btn hidden min-h-11 md:inline-flex"
          data-connect-surface
          data-testid="topbar-ask"
          aria-label={t('ask.title')}
          aria-expanded={open}
          title={`${t('ask.title')} (Ctrl+Shift+K)`}
          onClick={() => { setContext(null); setSeed(null); setOpen((v) => !v); }}
        >
          <Sparkles size={16} aria-hidden />{t('ask.title')}
          <kbd className="mono px-1 text-xs">Ctrl⇧K</kbd>
        </button>
      )}
      {experience.mobile_entry && presence.show === 'full' && presence.mobileEntry === 'fab' && !open && !keyboardOpen && (
        <button
          type="button"
          className={`btn btn-accent fixed bottom-24 z-40 min-h-12 rounded-full px-4 shadow md:hidden ${presence.panelSide === 'start' ? 'start-4' : 'end-4'}`}
          style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
          data-testid="ask-fab"
          aria-label={t('ask.title')}
          aria-expanded={open}
          onClick={() => { setContext(null); setSeed(null); setOpen(true); }}
        >
          <Sparkles size={16} aria-hidden />{t('ask.title')}
        </button>
      )}
      {open && (
        <div
          role="dialog"
          aria-modal="false"
          aria-label={t('ask.title')}
          data-testid="ask-panel"
          data-connect-surface
          className={`card fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col overflow-y-auto rounded-t-2xl p-3 shadow-xl md:inset-x-auto md:bottom-auto md:top-16 md:max-h-[80dvh] md:w-[min(var(--ask-panel-w),94vw)] md:rounded-2xl ${presence.panelSide === 'start' ? 'md:start-4' : 'md:end-4'}`}
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))', '--ask-panel-w': `${presence.panelWidth}px` } as CSSProperties}
        >
          <div className="mb-2 flex items-center gap-2">
            <h2 className="me-auto flex items-center gap-2 text-sm font-bold">
              <Sparkles size={16} aria-hidden />{t('ask.title')}
            </h2>
            <Link className="btn btn-sm" data-testid="ask-open-page" to="/ask" onClick={() => { setSeed(null); setOpen(false); }}>
              {t('ask.open_page')}
            </Link>
            <button type="button" className="btn btn-sm min-h-11 min-w-11" data-testid="ask-panel-close" aria-label={t('ask.close')} onClick={() => { setSeed(null); setOpen(false); }}>
              <X size={14} aria-hidden />
            </button>
          </div>
          {experience.connect && connect.data?.enabled === true && (
            <div className="mb-2 flex gap-2" role="tablist" aria-label={t('ask.title')}>
              <button type="button" role="tab" aria-selected={tab === 'ask'} className="btn btn-sm min-h-11" data-testid="ask-tab-experience" onClick={() => setTab('ask')}>{t('ask.title')}</button>
              <button type="button" role="tab" aria-selected={tab === 'conversations'} className="btn btn-sm min-h-11" data-testid="ask-tab-conversations" onClick={() => { setSeed(null); setTab('conversations'); }}>{t('ask.conversations')}</button>
            </div>
          )}
          {tab === 'conversations' && experience.connect && connect.data?.enabled === true ? (
            <div className="flex min-h-0 flex-col" data-testid="ask-connect-conversations">
              <AskPanel />
            </div>
          ) : (
            <AskExperience key={seed ? `seed-${seed.nonce}` : 'panel'} context={context} initialQuestion={seed?.question} compact />
          )}
        </div>
      )}
    </>
  );
}

/**
 * The contextual Ask bar (QAL-04/17): one clearly labelled entry on reports,
 * records, tables, centres and Connect screens, carrying the visible screen
 * context (and any selection a page announces through `ask:selection`).
 * It sits in normal flow above the page, so it never covers work.
 */
export function AskContextBar() {
  const { t } = useTranslation();
  const loc = useLocation();
  const features = useAskFeatures();
  const [sel, setSel] = useState<{ path: string; selection: AskContext['selection'] }>({ path: '', selection: [] });
  useEffect(() => {
    const h = (e: Event) => setSel({ path: window.location.pathname, selection: (e as CustomEvent<AskContext['selection']>).detail ?? [] });
    window.addEventListener('ask:selection', h);
    return () => window.removeEventListener('ask:selection', h);
  }, []);
  const selection = sel.path === loc.pathname ? sel.selection : [];
  const experience = normalizeAskExperience(
    (features.data as { experience?: Parameters<typeof normalizeAskExperience>[0] } | undefined)?.experience,
  );
  const surface = askSurfaceFor(loc.pathname);
  const surfaceOn = (experience as unknown as Record<string, boolean>)[surface] !== false;
  const [presence, setPresence] = useState<AskPresencePrefs>(() => loadAskPresence());
  useEffect(() => {
    const h = () => setPresence(loadAskPresence());
    window.addEventListener('ask:presence', h);
    return () => window.removeEventListener('ask:presence', h);
  }, []);
  if (features.data?.enabled !== true || !experience.contextual || !surfaceOn) return null;
  if (presence.show === 'commands' || isAskExcluded(presence, surface)) return null;
  if (loc.pathname.startsWith('/ask') || loc.pathname.startsWith('/login')) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2" data-testid="ask-contextual-bar">
      <button
        type="button"
        className="btn min-h-11"
        data-testid="ask-contextual"
        aria-label={t('ask.contextual_label', { surface: t(`ask.surface_${surface}`, { defaultValue: surface }) })}
        onClick={() => openAsk({ surface, screen: loc.pathname, selection })}
      >
        <Sparkles size={16} aria-hidden />
        {t('ask.contextual')}
        <span className="text-xs text-mute">{t(`ask.surface_${surface}`, { defaultValue: surface })}</span>
        {(selection?.length ?? 0) > 0 && (
          <span className="chip bg-card2" data-testid="ask-contextual-selection">
            {t('ask.selection_count', { count: selection!.length })}
          </span>
        )}
      </button>
    </div>
  );
}

function AskPanel() {
  const { t } = useTranslation();
  const [threadId, setThreadId] = useState<string | null>(null);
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
  return <AskConversation threadId={threadId || null} fresh={threadId === ''} onOpened={setThreadId} onBack={() => setThreadId(null)} />;
}

function AskConversation({ threadId, fresh, onOpened, onBack }: { threadId: string | null; fresh: boolean; onOpened: (id: string) => void; onBack: () => void }) {
  const { t, i18n } = useTranslation();
  const features = useConnectAskFeatures();
  const messages = useAskMessages(threadId);
  const ask = useAskQuestion();
  const [text, setText] = useState('');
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
