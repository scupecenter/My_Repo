import { ChevronLeft, ChevronRight, Send, Share2, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import {
  normalizeAskExperience, useAskFeatures, useConnectAskFeatures, useAskMessages, useAskQuestion,
  useAskThreads, useDropAskThread, useShareAskAnswer, type AskContext, type AskExperience,
  type AskSurface, type AskVisibility,
} from '@/api/ask';
import { useAiAskAvailability, useAiSynthesize, useAiTranscribe, useAiTranslate } from '@/api/ai';
import { ApiError } from '@/api/client';
import { useMe } from '@/api/hooks';
import { useMessageThreads } from '@/api/msg';
import { canViewModule } from '@/lib/perm';
import { isAskExcluded, loadAskPresence, type AskPresencePrefs } from '@/lib/askPresence';
import { AskExperience as AskExperienceView } from './AskExperience';
import { PmiReportAskChip } from './PmiReportAskChip';
import { EmptyState, LoadingSkeleton } from './States';
import '../styles/connect.css';

/**
 * The ONE Ask entry, panel and shortcut (9939 + 9940): a clearly labelled
 * fixed header entry on wide web (position from settings) and ONE restricted
 * navigation entry on mobile/Connect/field (bottom tab bar, or the menu
 * drawer while no tab bar shows) — never a floating button over tables,
 * forms or maps. Both open the same panel (contextual panel on wide screens,
 * bottom sheet on small screens) over the one Ask experience plus the
 * Connect conversation surface; contextual bars and "Ask about this record"
 * open that same panel through the `ask:open` event with a visible context
 * envelope. ask.features.experience.visibility (show/position/size/shortcut/
 * excluded_surfaces) governs all of it — there is no second entry, panel,
 * shortcut or visibility set. The entry shows only while ask.features is on,
 * the independent Ask module is present (GET /ai/ask/availability, so a
 * shown entry never fails with the delegation 503), the caller holds the
 * `ai` view role permission inside their membership (region) scope, and the
 * current surface is not excluded. The server still enforces rights, row
 * security and masked fields on every answer.
 */
export function openAsk(context?: AskContext) {
  window.dispatchEvent(new CustomEvent<AskContext>('ask:open', { detail: context ?? {} }));
}

/** Item 19: the assistant context of the screen the person is on (Dashboard, a project, a
 * register), derived in this one place from the route. It grants nothing: the server re-checks
 * project membership (project_id), rights and row security, and a forged id never widens scope.
 * Only allowlisted filter parameters travel; a non-UUID project segment is named as an entity,
 * never sent as project_id (which the server validates as a UUID). */
const ASK_FILTER_PARAMS = ['state', 'status', 'region', 'site_code', 'register_key', 'record_type', 'q'] as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function askContextFor(pathname: string, search = ''): AskContext {
  const params = new URLSearchParams(search);
  const filters: Record<string, string> = {};
  for (const k of ASK_FILTER_PARAMS) {
    const v = params.get(k);
    if (v) filters[k] = v.slice(0, 200);
  }
  const period = params.get('period')?.slice(0, 60) || undefined;
  const base: AskContext = { surface: askSurfaceFor(pathname), screen: pathname.slice(0, 120),
    ...(Object.keys(filters).length ? { filters } : {}), ...(period ? { period } : {}) };
  if (/^\/dashboard(\/|$)/.test(pathname) || pathname === '/pmo/dashboards')
    return { ...base, surface: 'dashboard' };
  const reg = pathname.match(/^\/registers(?:\/([^/]+))?(?:\/records\/([^/]+))?/);
  if (reg) {
    const key = reg[1] ? decodeURIComponent(reg[1]) : undefined;
    return { ...base, surface: 'register',
      filters: { ...filters, ...(key ? { register_key: key.slice(0, 200) } : {}) },
      ...(reg[2] ? { entity: { kind: 'register-record', id: decodeURIComponent(reg[2]).slice(0, 64) } } : {}) };
  }
  const proj = pathname.match(/^\/(?:pmo\/)?projects(?:\/([^/]+))?/);
  if (proj) {
    const id = proj[1] ? decodeURIComponent(proj[1]) : undefined;
    return { ...base, surface: 'project',
      ...(id && UUID_RE.test(id) ? { project_id: id } : {}),
      ...(id && !UUID_RE.test(id) ? { entity: { kind: 'project', id: id.slice(0, 64) } } : {}) };
  }
  return base;
}

export function askSurfaceFor(pathname: string): AskSurface {
  if (pathname === '/connect' || pathname.startsWith('/connect/')) return 'connect';
  if (pathname === '/field' || pathname.startsWith('/field/')) return 'field';
  if (pathname.startsWith('/settings') || pathname.startsWith('/admin')) return 'settings';
  if (/^\/(reports|templates|dashboard)/.test(pathname)) return 'reports';
  if (pathname.includes('map')) return 'maps';
  if (/\/(new|edit|form)(\/|$)/.test(pathname)) return 'forms';
  if (/\/records\//.test(pathname) || /^\/(sites|companies|tasks)\/[^/]+/.test(pathname)) return 'records';
  if (/^\/(sites|registers|companies|tasks|my-work)/.test(pathname)) return 'tables';
  return 'centres';
}

/** The person's own Ask presence preferences (show mode, panel side/width,
 * mobile entry, excluded surfaces). They can only hide an entry, never grant
 * a capability: the gate above (admin visibility, role permission and
 * membership scope) always wins. */
function useAskPresence(): AskPresencePrefs {
  const [presence, setPresence] = useState<AskPresencePrefs>(() => loadAskPresence());
  useEffect(() => {
    const h = () => setPresence(loadAskPresence());
    window.addEventListener('ask:presence', h);
    return () => window.removeEventListener('ask:presence', h);
  }, []);
  return presence;
}

/** The single gate every Ask entry (header, navigation, contextual, palette,
 * record) shares. Fails closed while any read is pending or in error. */
export function useAskGate(): {
  visible: boolean; pending: boolean; experience: AskExperience; visibility: AskVisibility; surface: AskSurface;
} {
  const loc = useLocation();
  const presence = useAskPresence();
  const features = useAskFeatures();
  const availability = useAiAskAvailability();
  const me = useMe(true);
  const experience = normalizeAskExperience(
    (features.data as { experience?: Partial<AskExperience> } | undefined)?.experience,
  );
  const visibility = experience.visibility;
  const surface = askSurfaceFor(loc.pathname);
  // Role permission + membership scope: the `ai` view grant must apply in at
  // least one of the caller's regions (or all regions); a System Admin holds
  // it everywhere.
  const inScope = !!me.data && (!!me.data.is_system_admin
    || me.data.effective.grants.some((g) => g.action === 'view' && (g.module_key === 'ai' || g.module_key === '*')
      && (g.region_ids === 'all' || (Array.isArray(g.region_ids) && g.region_ids.length > 0))));
  const visible = features.data?.enabled === true
    && availability.data?.available === true
    && visibility.show && !visibility.excluded_surfaces.includes(surface)
    && !isAskExcluded(presence, surface)
    && canViewModule(me.data, 'ai') && inScope;
  return { visible, pending: features.isPending, experience, visibility, surface };
}

const SHORTCUT_LABEL: Record<AskVisibility['shortcut'], string | null> = {
  'ctrl+shift+k': 'Ctrl+Shift+K', 'ctrl+.': 'Ctrl+.', 'ctrl+/': 'Ctrl+/', 'alt+a': 'Alt+A', none: null,
};
const SIZE_CLASS: Record<AskVisibility['size'], string> = {
  sm: 'max-h-[70dvh] md:max-h-[70dvh]',
  md: 'max-h-[85dvh] md:max-h-[80dvh]',
  lg: 'max-h-[92dvh] md:max-h-[88dvh]',
};


/**
 * The header entry + the one panel. The shell renders both header slots;
 * only the configured position renders (and owns the panel and the one
 * shortcut), so exactly one entry and one panel exist at any time. With the
 * header switch off the owner still mounts the panel for the navigation,
 * contextual and record entries.
 */
export function AskButton({ slot = 'header_end' }: { slot?: 'header_start' | 'header_end' }) {
  const { t } = useTranslation();
  const loc = useLocation();
  const connect = useConnectAskFeatures();
  const { visible, pending, experience, visibility, surface } = useAskGate();
  const presence = useAskPresence();
  const [open, setOpen] = useState(false);
  const [context, setContext] = useState<AskContext | null>(null);
  const [seed, setSeed] = useState<{ question: string; nonce: number } | null>(null);
  const seedNonce = useRef(0);
  const [tab, setTab] = useState<'ask' | 'conversations'>('ask');
  const owner = visibility.position === slot;
  useEffect(() => {
    if (!owner) return;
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
  }, [owner]);
  const panelOpen = open && visible;
  useEffect(() => {
    if (!owner || !visible || visibility.shortcut === 'none' || isAskExcluded(presence, surface)) return;
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      const key = e.key.toLowerCase();
      const hit = (visibility.shortcut === 'ctrl+shift+k'
          && (e.ctrlKey || e.metaKey) && e.shiftKey && e.code === 'KeyK')
        || (visibility.shortcut === 'ctrl+.' && (e.ctrlKey || e.metaKey) && key === '.')
        || (visibility.shortcut === 'ctrl+/' && (e.ctrlKey || e.metaKey) && key === '/')
        || (visibility.shortcut === 'alt+a' && e.altKey && !e.ctrlKey && !e.metaKey && key === 'a');
      if (!hit) return;
      e.preventDefault();
      setContext(askContextFor(loc.pathname, loc.search));
      setSeed(null);
      setOpen((v) => !v);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [owner, visible, visibility.shortcut, surface, loc.pathname, loc.search, presence]);
  useEffect(() => {
    if (!panelOpen) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { setSeed(null); setOpen(false); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [panelOpen]);
  // Zero layout shift (QAL-16/24): the header slot is reserved from first
  // paint while the feature flags load, at the button's own size.
  if (owner && pending) return <span aria-hidden data-testid="ask-reserved" className="hidden min-h-11 min-w-[7.5rem] md:inline-flex" />;
  if (!owner || !visible || isAskExcluded(presence, surface)) return null;
  const shortcut = SHORTCUT_LABEL[visibility.shortcut];
  return (
    <>
      {experience.header && presence.show === 'full' && (
        <button
          type="button"
          className="btn hidden min-h-11 md:inline-flex"
          data-connect-surface
          data-testid="topbar-ask"
          data-position={visibility.position}
          aria-label={t('ask.title')}
          aria-expanded={panelOpen}
          aria-keyshortcuts={shortcut ?? undefined}
          title={shortcut ? `${t('ask.title')} (${shortcut})` : t('ask.title')}
          onClick={() => { setContext(null); setSeed(null); setOpen((v) => !v); }}
        >
          <Sparkles size={16} aria-hidden />{t('ask.title')}
          {shortcut && <kbd className="mono px-1 text-xs">{shortcut}</kbd>}
        </button>
      )}
      {panelOpen && (
        <div
          role="dialog"
          aria-modal="false"
          aria-label={t('ask.title')}
          data-testid="ask-panel"
          data-size={visibility.size}
          data-surface={surface}
          data-mode={surface === 'settings' ? 'explain_only' : 'draft_support'}
          data-connect-surface
          className={`card fixed inset-x-0 bottom-0 z-50 flex flex-col overflow-y-auto rounded-t-2xl p-3 shadow-xl md:inset-x-auto md:bottom-auto md:top-16 md:w-[min(var(--ask-panel-w),94vw)] md:rounded-2xl ${presence.panelSide === 'start' ? 'md:start-4' : 'md:end-4'} ${SIZE_CLASS[visibility.size]}`}
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))', paddingInlineStart: 'max(0.75rem, env(safe-area-inset-left))', paddingInlineEnd: 'max(0.75rem, env(safe-area-inset-right))', '--ask-panel-w': `${presence.panelWidth}px` } as CSSProperties}
        >
          <div className="mb-2 flex items-center gap-2">
            <h2 className="me-auto flex items-center gap-2 text-sm font-bold">
              <Sparkles size={16} aria-hidden />{t('ask.title')}
            </h2>
            <Link className="btn btn-sm" data-testid="ask-open-page" to="/ask" onClick={() => { setSeed(null); setOpen(false); }}>
              {t('ask.open_page')}
            </Link>
            <Link className="btn btn-sm" data-testid="ask-open-search-knowledge" to="/ai/search-knowledge" onClick={() => { setSeed(null); setOpen(false); }}>
              {t('ask.search_knowledge', { defaultValue: 'Search & knowledge' })}
            </Link>
            <Link className="btn btn-sm" data-testid="ask-open-plc-draft-ask" to="/ai/plc-draft-ask" onClick={() => { setSeed(null); setOpen(false); }}>
              {t('ask.plc_draft_ask', { defaultValue: 'PLC draft Ask' })}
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
          {surface === 'settings' && (
            <p className="mb-2 text-xs text-mute" data-testid="ask-settings-explain-only">
              {t('ask.settings_explain_only', { defaultValue: 'In Settings, Ask explains only — it creates no draft and changes nothing.' })}
            </p>
          )}
          {tab === 'conversations' && experience.connect && connect.data?.enabled === true ? (
            <div className="flex min-h-0 flex-col" data-testid="ask-connect-conversations">
              <AskPanel />
            </div>
          ) : (
            <AskExperienceView key={seed ? `seed-${seed.nonce}` : 'panel'} context={context} initialQuestion={seed?.question} compact />
          )}
        </div>
      )}
    </>
  );
}

/** The restricted mobile/Connect/field navigation entry: a bottom-tab-bar
 * cell, or a menu-drawer row while no tab bar shows (the shell renders one
 * or the other, never both). It opens the same one panel as a bottom sheet;
 * there is no floating entry. */
export function AskNavEntry({ variant }: { variant: 'tabbar' | 'drawer' }) {
  const { t } = useTranslation();
  const loc = useLocation();
  const { visible, experience, surface } = useAskGate();
  const presence = useAskPresence();
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const h = () => setKeyboardOpen(window.innerHeight - vv.height > 150);
    vv.addEventListener('resize', h);
    return () => vv.removeEventListener('resize', h);
  }, []);
  // The personal mobile-entry preference governs this restricted navigation
  // entry (never a floating button); hidden, an excluded surface or an open
  // keyboard hides it.
  if (!visible || !experience.mobile_entry || presence.show !== 'full'
    || presence.mobileEntry === 'hidden' || isAskExcluded(presence, surface)
    || (variant === 'tabbar' && keyboardOpen)) return null;
  const open = () => openAsk(askContextFor(loc.pathname, loc.search));
  if (variant === 'drawer') {
    return (
      <button type="button" className="btn m-2 min-h-11 justify-start md:hidden" data-testid="ask-drawer-entry"
        aria-label={t('ask.title')} onClick={open}>
        <Sparkles size={16} aria-hidden />{t('ask.title')}
      </button>
    );
  }
  return (
    <button type="button" data-testid="ask-tabbar-entry" aria-label={t('ask.title')}
      className="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs text-mute md:hidden"
      onClick={open}>
      <Sparkles size={20} aria-hidden /><span className="truncate">{t('ask.title')}</span>
    </button>
  );
}

/**
 * The contextual Ask bar (QAL-04/17): one clearly labelled in-flow entry on
 * reports, records, tables, centres and Connect screens, carrying the visible
 * screen context (and any selection a page announces through
 * `ask:selection`). It sits in normal flow above the page, so it never
 * covers work, and the same visibility gate (show/excluded surfaces) and
 * per-surface switches govern it.
 */
export function AskContextBar() {
  const { t } = useTranslation();
  const loc = useLocation();
  const { visible, experience, surface } = useAskGate();
  const presence = useAskPresence();
  const [sel, setSel] = useState<{ path: string; selection: AskContext['selection'] }>({ path: '', selection: [] });
  useEffect(() => {
    const h = (e: Event) => setSel({ path: window.location.pathname, selection: (e as CustomEvent<AskContext['selection']>).detail ?? [] });
    window.addEventListener('ask:selection', h);
    return () => window.removeEventListener('ask:selection', h);
  }, []);
  const selection = sel.path === loc.pathname ? sel.selection : [];
  const surfaceOn = (experience as unknown as Record<string, unknown>)[surface] !== false;
  if (!visible || !experience.contextual || !surfaceOn) return null;
  if (presence.show === 'commands' || isAskExcluded(presence, surface)) return null;
  if (loc.pathname.startsWith('/ask') || loc.pathname.startsWith('/login')) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2" data-testid="ask-contextual-bar">
      <PmiReportAskChip pathname={loc.pathname} />
      <button
        type="button"
        className="btn min-h-11"
        data-testid="ask-contextual"
        aria-label={t('ask.contextual_label', { surface: t(`ask.surface_${surface}`, { defaultValue: surface }) })}
        onClick={() => openAsk({ ...askContextFor(loc.pathname, loc.search), selection })}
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
  const transcribe = useAiTranscribe();
  const synthesize = useAiSynthesize();
  const translate = useAiTranslate();
  const [speechError, setSpeechError] = useState(false);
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
      {/* Package 43 public use (not Settings): transcribe an audio file into
          the box, translate the box text, or listen to it (TTS). The server
          gates speech/live_translation (OFF by default) and ai.view. */}
      <div className="flex flex-wrap items-center gap-1 p-1" data-testid="ask-speech-tools">
        <label className="btn btn-sm">
          {t('aiset.speech_transcribe')}
          <input type="file" accept="audio/*" className="hidden" data-testid="ask-speech-file" disabled={transcribe.isPending}
            onChange={(e) => {
              const f = e.target.files?.[0]; e.target.value = '';
              if (!f) return;
              setSpeechError(false);
              void f.arrayBuffer().then((buf) => {
                let bin = ''; const bytes = new Uint8Array(buf);
                for (let i = 0; i < bytes.length; i += 32768) bin += String.fromCharCode(...bytes.subarray(i, i + 32768));
                transcribe.mutate({ audio_base64: btoa(bin), file_name: f.name, content_type: f.type || 'audio/webm' },
                  { onSuccess: (r) => setText(r.text.slice(0, 2000)), onError: () => setSpeechError(true) });
              }).catch(() => setSpeechError(true));
            }} />
        </label>
        <button type="button" className="btn btn-sm" data-testid="ask-speech-translate" disabled={!text.trim() || translate.isPending}
          onClick={() => { setSpeechError(false); translate.mutate({ text: text.trim(), target_language: i18n.language === 'ar' ? 'en' : 'ar' },
            { onSuccess: (r) => setText(r.text.slice(0, 2000)), onError: () => setSpeechError(true) }); }}>{t('aiset.f_live_translation')}</button>
        <button type="button" className="btn btn-sm" data-testid="ask-speech-listen" disabled={!text.trim() || synthesize.isPending}
          onClick={() => { setSpeechError(false); synthesize.mutate({ text: text.trim() },
            { onSuccess: (r) => { void new Audio(`data:${r.content_type};base64,${r.audio_base64}`).play().catch(() => setSpeechError(true)); },
              onError: () => setSpeechError(true) }); }}>{t('aiset.speech_listen')}</button>
        {speechError && <p role="alert" className="text-sm text-lateInk" data-testid="ask-speech-error">{t('aiset.speech_failed')}</p>}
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
