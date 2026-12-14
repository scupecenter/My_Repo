import { Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { useAiAsk, useAiAskAvailability, useAiState, type AiAnswer } from '@/api/ai';
import { useMe } from '@/api/hooks';
import { AI_ASK_VISIBILITY_DEFAULTS, type AiAskSurface, type AiAskVisibility } from '@/api/types';
import { canViewModule } from '@/lib/perm';
import { useToast } from '@/components/Toast';

/**
 * Ask visibility (Ahmed acceptance criterion, settings in ai.config.ask.visibility, Settings > AI):
 * on wide screens a fixed header entry opening a contextual side panel — never a floating button
 * over tables, forms or maps; on mobile, Connect and field surfaces a restricted navigation entry
 * (bottom tab bar / menu drawer) opening a bottom panel. Show/hide, header position, panel size,
 * keyboard shortcut and excluded surfaces are admin settings. The entry shows only while AI and the
 * ask switch are on, the independent Ask module is actually present (GET /ai/ask/availability, so a
 * shown entry never fails with the delegation 503), the caller holds the `ai` view role permission
 * inside their membership (region) scope, and the current surface is not excluded. The server still
 * enforces rights, row security and masked fields on every answer.
 */
const OPEN_EVENT = 'sham:ai-ask-open';

/** The surface a path belongs to, for the excluded_surfaces setting. */
function aiAskSurface(pathname: string): AiAskSurface {
  if (pathname === '/connect' || pathname.startsWith('/connect/')) return 'connect';
  if (pathname === '/field' || pathname.startsWith('/field/')) return 'field';
  if (pathname.startsWith('/settings') || pathname.startsWith('/admin')) return 'settings';
  if (pathname.startsWith('/reports') || pathname.startsWith('/report')) return 'reports';
  if (pathname.includes('map')) return 'maps';
  if (/\/(new|edit|form)(\/|$)/.test(pathname)) return 'forms';
  return 'tables';
}

function useAskVisibilityGate(): { visible: boolean; visibility: AiAskVisibility; surface: AiAskSurface } {
  const loc = useLocation();
  const state = useAiState();
  const availability = useAiAskAvailability();
  const me = useMe(true);
  const visibility: AiAskVisibility = {
    ...AI_ASK_VISIBILITY_DEFAULTS,
    ...(state.data?.ask?.visibility ?? {}),
    excluded_surfaces: state.data?.ask?.visibility?.excluded_surfaces ?? [],
  };
  const surface = aiAskSurface(loc.pathname);
  // Role permission + membership scope: the `ai` view grant must apply in at least one of the
  // caller's regions (or all regions); a System Admin holds it everywhere.
  const inScope = !!me.data && (!!me.data.is_system_admin
    || me.data.effective.grants.some((g) => g.action === 'view' && (g.module_key === 'ai' || g.module_key === '*')
      && (g.region_ids === 'all' || (Array.isArray(g.region_ids) && g.region_ids.length > 0))));
  const visible = !!state.data?.enabled && !!state.data.features?.ask
    && availability.data?.available === true
    && visibility.show && !visibility.excluded_surfaces.includes(surface)
    && canViewModule(me.data, 'ai') && inScope;
  return { visible, visibility, surface };
}

const openAsk = () => window.dispatchEvent(new CustomEvent(OPEN_EVENT));

/** The fixed wide-screen header entry; rendered in both header slots, shown in the configured one. */
export function AskHeaderEntry({ slot }: { slot: 'header_start' | 'header_end' }) {
  const { t } = useTranslation();
  const { visible, visibility } = useAskVisibilityGate();
  if (!visible || visibility.position !== slot) return null;
  return (
    <button type="button" className="btn hidden md:inline-flex" data-testid="ai-ask-header-entry"
      data-position={visibility.position} aria-label={t('ai.ask.entry')} title={t('ai.ask.entry')}
      onClick={openAsk}>
      <Sparkles size={16} aria-hidden />{t('ai.ask.entry')}
    </button>
  );
}

/** The restricted mobile/Connect/field navigation entry: a bottom-tab-bar cell, or a drawer row. */
export function AskNavEntry({ variant }: { variant: 'tabbar' | 'drawer' }) {
  const { t } = useTranslation();
  const { visible } = useAskVisibilityGate();
  if (!visible) return null;
  if (variant === 'drawer') {
    return (
      <button type="button" className="btn m-2 justify-start md:hidden" data-testid="ai-ask-drawer-entry"
        aria-label={t('ai.ask.entry')} onClick={openAsk}>
        <Sparkles size={16} aria-hidden />{t('ai.ask.entry')}
      </button>
    );
  }
  return (
    <button type="button" data-testid="ai-ask-tabbar-entry" aria-label={t('ai.ask.entry')}
      className="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs text-mute md:hidden"
      onClick={openAsk}>
      <Sparkles size={20} aria-hidden /><span className="truncate">{t('ai.ask.entry')}</span>
    </button>
  );
}

const SIZE_CLASS: Record<AiAskVisibility['size'], string> = {
  sm: 'max-h-[50vh] md:w-80',
  md: 'max-h-[65vh] md:w-96',
  lg: 'max-h-[80vh] md:w-[32rem]',
};

/** The panel itself, mounted once in the shell: a contextual side panel on wide screens, a bottom
 * panel on mobile/Connect/field. The configured shortcut opens it (never while typing). */
export function AskVisibilityPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const loc = useLocation();
  const { visible, visibility, surface } = useAskVisibilityGate();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState<AiAnswer | null>(null);
  const run = useAiAsk();

  useEffect(() => {
    if (!visible) { setOpen(false); return; }
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, onOpen);
    const onKey = (e: KeyboardEvent) => {
      if (visibility.shortcut === 'none') return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      const key = e.key.toLowerCase();
      const hit = (visibility.shortcut === 'ctrl+.' && (e.ctrlKey || e.metaKey) && key === '.')
        || (visibility.shortcut === 'ctrl+/' && (e.ctrlKey || e.metaKey) && key === '/')
        || (visibility.shortcut === 'alt+a' && e.altKey && key === 'a');
      if (hit) { e.preventDefault(); setOpen((o) => !o); }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener(OPEN_EVENT, onOpen); window.removeEventListener('keydown', onKey); };
  }, [visible, visibility.shortcut]);

  if (!visible || !open) return null;
  return (
    <section role="dialog" aria-label={t('ai.ask.entry')} data-testid="ai-ask-panel" data-surface={surface}
      className={`card fixed inset-x-0 bottom-0 z-50 flex flex-col gap-2 overflow-y-auto p-3 shadow-lg md:inset-x-auto md:inset-y-0 md:end-0 md:max-h-none ${SIZE_CLASS[visibility.size]}`}>
      <div className="flex items-center gap-2">
        <h2 className="me-auto text-sm font-bold">{t('ai.ask.entry')}</h2>
        <span className="text-xs text-mute" data-testid="ai-ask-context">{t('ai.ask.context', { surface: t(`aiset.ask_surface_${surface}`), path: loc.pathname })}</span>
        <button type="button" className="btn btn-sm" data-testid="ai-ask-panel-close" aria-label={t('ai.ask.close')}
          onClick={() => { setOpen(false); setAnswer(null); }}><X size={14} aria-hidden /></button>
      </div>
      <textarea className="input w-full" rows={3} data-testid="ai-ask-panel-question"
        placeholder={t('ai.ask.placeholder_general')} value={question}
        onChange={(e) => setQuestion(e.target.value)} />
      <div>
        <button type="button" className="btn btn-accent" data-testid="ai-ask-panel-run"
          disabled={!question.trim() || run.isPending}
          onClick={() => run.mutate({ question: question.trim() }, {
            onSuccess: setAnswer,
            onError: (e) => toast(e.problem.detail ?? e.problem.title, 'err'),
          })}>{t('ai.ask.run')}</button>
      </div>
      {answer && (
        <div className="space-y-2" data-testid="ai-ask-panel-answer">
          <p className="whitespace-pre-wrap text-sm">{answer.text}</p>
          <div className="flex flex-wrap gap-2" data-testid="ai-ask-panel-sources">
            <span className="text-xs text-mute">{t('ai.sources')}</span>
            {answer.sources.map((s, i) => (
              s.href
                ? <Link key={`${s.entity}-${s.id}`} className="text-xs underline" data-testid={`ai-ask-panel-source-${i}`} to={s.href}>{s.display}</Link>
                : <span key={`${s.entity}-${s.id}`} className="text-xs" data-testid={`ai-ask-panel-source-${i}`}>{s.display}</span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
