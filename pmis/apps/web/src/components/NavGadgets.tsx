import { ArrowUp, ChevronsDownUp, ChevronsUpDown, Maximize2, Minimize2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { setAllSections, useFocusMode, useNavGadgets } from '@/lib/navGadgets';

const SHOW_AFTER = 400;
const mainEl = (): ParentNode => document.querySelector('main') ?? document;

/**
 * The navigation gadgets of the signed-in frame: back to top (after scrolling), focus mode (menu and top bar hidden; Esc leaves),
 * the quick-toggle bar and collapse or expand all for the page's sections. Each one has a switch in Settings > Screens > Interface.
 */
export function NavGadgets() {
  const { t } = useTranslation();
  const [g] = useNavGadgets();
  const [focus, setFocus] = useFocusMode();
  const [far, setFar] = useState(false);
  useEffect(() => {
    const h = () => setFar(window.scrollY > SHOW_AFTER);
    h();
    window.addEventListener('scroll', h, { passive: true });
    return () => window.removeEventListener('scroll', h);
  }, []);
  useEffect(() => {
    if (!focus) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setFocus(false); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [focus, setFocus]);
  const top = () => window.scrollTo({ top: 0, behavior: 'smooth' });
  const bar = g.quick_bar;
  const showFocus = g.focus_mode;
  const showTop = g.back_to_top && far;
  const showCollapse = g.collapse_all;
  if (!bar && !showFocus && !showTop) return null;
  const btn = 'btn min-h-9 min-w-9 shadow';
  return (
    <div className="fixed bottom-4 end-4 z-overlay-lo flex flex-col items-end gap-2" data-testid="nav-gadgets">
      {(bar || focus) && (
        <div className="card flex gap-1 p-1" role="toolbar" aria-label={t('ui.gadgets_bar')} data-testid="nav-quick-bar">
          {showFocus && <button type="button" className={btn} data-testid="nav-focus" aria-pressed={focus} title={t(focus ? 'ui.gadget_focus_off' : 'ui.gadget_focus_on')} aria-label={t(focus ? 'ui.gadget_focus_off' : 'ui.gadget_focus_on')} onClick={() => setFocus(!focus)}>{focus ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>}
          {showCollapse && (bar || focus) && <>
            <button type="button" className={btn} data-testid="nav-collapse-all" title={t('ui.gadget_collapse')} aria-label={t('ui.gadget_collapse')} onClick={() => setAllSections(mainEl(), false)}><ChevronsDownUp size={16} /></button>
            <button type="button" className={btn} data-testid="nav-expand-all" title={t('ui.gadget_expand')} aria-label={t('ui.gadget_expand')} onClick={() => setAllSections(mainEl(), true)}><ChevronsUpDown size={16} /></button>
          </>}
        </div>
      )}
      {!bar && !focus && showFocus && <button type="button" className={btn} data-testid="nav-focus" aria-pressed={false} title={t('ui.gadget_focus_on')} aria-label={t('ui.gadget_focus_on')} onClick={() => setFocus(true)}><Maximize2 size={16} /></button>}
      {showTop && <button type="button" className={btn} data-testid="nav-top" title={t('ui.gadget_top')} aria-label={t('ui.gadget_top')} onClick={top}><ArrowUp size={16} /></button>}
    </div>
  );
}
