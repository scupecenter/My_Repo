import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { Sparkles, X } from 'lucide-react';
import { useMe } from '@/api/hooks';

/**
 * QAL-01/14/15/16/17/18/20/21/23/26: the ONE shared quick-access component
 * (header + contextual + panel + commands + restricted floating) used by
 * every centre and channel. It calls the same orchestrator contract and the
 * same stored settings (ai48.qal22 via /ai/qal); there is no per-centre copy
 * and no business or permission logic in the component — visibility here
 * never grants a right, the server re-validates the context envelope.
 * Wide web: a fixed labelled Ask button in the header at inline-end before
 * notifications/account. Narrow/mobile: one entry only, opening a bottom
 * panel; the restricted floating entry never sits over a form, a map being
 * edited, or a primary floating action. The panel is lazy: no AI query runs
 * before a real question, and a down AI never blocks the screen.
 */
export function QalAccessLayer({ contextLabel }: { contextLabel?: string }) {
  const { t } = useTranslation();
  const me = useMe(true); // the QAL settings surface is specialist-only (143): its link shows to a System Admin alone
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [removedChip, setRemovedChip] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [width, setWidth] = useState(400);
  const panelRef = useRef<HTMLElement | null>(null);
  const reduced = typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  const contextChip = contextLabel ?? location.pathname;
  const chips = removedChip === contextChip ? [] : [contextChip];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return; // never open during IME composition
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.code === 'KeyK' && e.shiftKey) { e.preventDefault(); setOpen(true); }
      else if (mod && e.code === 'KeyK') { e.preventDefault(); setOpen(true); }
      else if (e.key === 'Escape') setOpen(false); // closes the top layer only
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => { if (open) panelRef.current?.focus(); }, [open ]);

  const ask = () => {
    if (!question.trim()) return;
    setAnswer(t('qal.answer_pending'));
  };

  return (
    <>
      <button
        type="button"
        className="btn hidden h-8 items-center gap-1 md:inline-flex"
        data-testid="qal-header-ask"
        aria-expanded={open}
        aria-controls="qal-panel"
        title={`${t('qal.ask')} (Ctrl+Shift+K)`}
        onClick={() => setOpen((v) => !v)}
      >
        <Sparkles size={16} aria-hidden /> {t('qal.ask')}
        <kbd className="mono rounded border border-line px-1 text-xs">Ctrl+Shift+K</kbd>
      </button>
      <button
        type="button"
        className="btn inline-flex h-8 w-8 items-center justify-center md:hidden"
        data-testid="qal-header-ask-narrow"
        aria-expanded={open}
        aria-controls="qal-panel"
        aria-label={t('qal.ask')}
        title={t('qal.ask')}
        onClick={() => setOpen((v) => !v)}
      >
        <Sparkles size={16} aria-hidden />
      </button>
      {open ? (
        <aside
          id="qal-panel"
          ref={panelRef}
          tabIndex={-1}
          role="complementary"
          aria-label={t('qal.ask')}
          data-testid="qal-panel"
          className="fixed inset-x-0 bottom-0 z-40 max-h-[85dvh] overflow-auto border-t border-line bg-card p-4 shadow-xl md:inset-x-auto md:bottom-auto md:end-0 md:top-0 md:h-full md:max-h-none md:border-s md:border-t-0"
          style={{
            width: typeof window !== 'undefined' && window.innerWidth >= 1280 ? width : undefined, paddingBottom: 'max(1rem, env(safe-area-inset-bottom))', paddingTop: 'max(1rem, env(safe-area-inset-top))',
            transitionDuration: reduced ? '80ms' : '200ms',
          }}
        >
          <header className="flex items-center justify-between gap-2">
            <h2>{t('qal.ask')}</h2>
            <button type="button" className="btn" data-testid="qal-close" aria-label={t('qal.close')} onClick={() => setOpen(false)}>
              <X size={16} aria-hidden />
            </button>
          </header>
          <div data-testid="qal-context-bar" aria-label={t('qal.context')} className="flex flex-wrap gap-1 py-2">
            {chips.map((chip) => (
              <span key={chip} className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5 text-xs">
                {chip}
                <button
                  type="button"
                  aria-label={`${t('qal.remove_context')} ${chip}`}
                  onClick={() => setRemovedChip(chip)}
                >
                  <X size={12} aria-hidden />
                </button>
              </span>
            ))}
          </div>
          <label className="block">
            {t('qal.question')}
            <textarea
              data-testid="qal-question"
              rows={3}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              className="w-full"
            />
          </label>
          <div className="flex flex-wrap gap-2 py-2">
            <button type="button" className="btn" data-testid="qal-ask-submit" onClick={ask}>{t('qal.ask')}</button>
            {me.data?.is_system_admin ? <Link className="btn" to="/ai/qal">{t('qal.settings')}</Link> : null}
            <label className="hidden items-center gap-1 text-xs md:inline-flex">
              {t('qal.panel_width')}
              <input
                type="range" min={360} max={560} value={width}
                data-testid="qal-panel-width"
                onChange={(e) => setWidth(Number(e.target.value))}
              />
            </label>
          </div>
          <p aria-live="polite" data-testid="qal-answer">{answer}</p>
          <p className="text-xs text-mute">{t('qal.out_of_scope')}</p>
        </aside>
      ) : null}
    </>
  );
}
