import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';

/**
 * SL-2: the one frame every Settings page sits in. Breadcrumbs (Settings > tab > section), the page description, a list of the blocks on the page
 * (in-page anchors, from its h2 headings) and a sticky Save / Discard bar that a page opts into with `useSettingsPageBar`.
 * It reuses what exists: the unsaved-input guard stays each page's own `UnsavedGuard`, and Save still opens the page's own audited reason dialog.
 * Layout only: no right, saved value or step-up rule is read or changed here.
 */
export interface PageBar { /** false: the person cannot edit this page, so no bar is shown */ enabled?: boolean; dirty: boolean; saving?: boolean; saveDisabled?: boolean; /** the test id the page's own Save button carried, kept on the bar's Save */ saveTestId?: string; /** custom Save caption when the page's own button did not say common.save */ saveLabel?: string; onSave: () => void; onDiscard: () => void }
interface BarState { active: boolean; dirty: boolean; saving: boolean; saveDisabled: boolean; saveTestId: string; saveLabel: string | null }
const OFF: BarState = { active: false, dirty: false, saving: false, saveDisabled: false, saveTestId: 'settings-bar-save', saveLabel: null };
export interface PageBar { /** false: the person cannot edit this page, so no bar is shown */ enabled?: boolean; dirty: boolean; saving?: boolean; saveDisabled?: boolean; /** the test id the page's own Save button carried, kept on the bar's Save */ saveTestId?: string; onSave: () => void; onDiscard: () => void }
interface BarState { active: boolean; dirty: boolean; saving: boolean; saveDisabled: boolean; saveTestId: string }
const OFF: BarState = { active: false, dirty: false, saving: false, saveDisabled: false, saveTestId: 'settings-bar-save' };

function createBarStore() {
  let state = OFF;
    if (next.active === state.active && next.dirty === state.dirty && next.saving === state.saving && next.saveDisabled === state.saveDisabled && next.saveTestId === state.saveTestId && next.saveLabel === state.saveLabel) return;
  let cb: Pick<PageBar, 'onSave' | 'onDiscard'> = { onSave: () => undefined, onDiscard: () => undefined };
  const subs = new Set<() => void>();
  const put = (next: BarState) => {
    if (next.active === state.active && next.dirty === state.dirty && next.saving === state.saving && next.saveDisabled === state.saveDisabled && next.saveTestId === state.saveTestId) return;
    set: (b: PageBar) => { cb = { onSave: b.onSave, onDiscard: b.onDiscard }; put({ active: true, dirty: b.dirty, saving: !!b.saving, saveDisabled: !!b.saveDisabled, saveTestId: b.saveTestId ?? 'settings-bar-save', saveLabel: b.saveLabel ?? null }); },
    state = next;
    subs.forEach((f) => f());
  };
  return {
    set: (b: PageBar) => { cb = { onSave: b.onSave, onDiscard: b.onDiscard }; put({ active: true, dirty: b.dirty, saving: !!b.saving, saveDisabled: !!b.saveDisabled, saveTestId: b.saveTestId ?? 'settings-bar-save' }); },
    clear: () => put(OFF),
    get: () => state,
    save: () => cb.onSave(),
    discard: () => cb.onDiscard(),
    subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
  };
}
type BarStore = ReturnType<typeof createBarStore>;
const Ctx = createContext<BarStore | null>(null);

/** A Settings page puts its Save and Discard in the shell's sticky bar. Outside the shell it does nothing, so the page keeps its own buttons. */
export function useSettingsPageBar(b: PageBar): boolean {
  const store = useContext(Ctx);
  useEffect(() => { if (b.enabled === false) store?.clear(); else store?.set(b); });
  useEffect(() => () => store?.clear(), [store]);
  return !!store;
}

const slug = (s: string) => s.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40);

function useAnchors(root: React.RefObject<HTMLElement | null>, resetKey: string) {
  const [list, setList] = useState<{ id: string; text: string }[]>([]);
  useEffect(() => {
    const el = root.current;
    if (!el) return undefined;
    const scan = () => {
      const seen = new Set<string>();
      const next: { id: string; text: string }[] = [];
      el.querySelectorAll('h2').forEach((h) => {
        const text = (h.textContent ?? '').trim();
        if (!text) return;
        let id = h.id || `sec-${slug(text) || next.length}`;
        while (seen.has(id)) id += '-x';
        seen.add(id);
        if (!h.id) h.id = id;
        next.push({ id, text });
      });
      setList((old) => (old.length === next.length && old.every((o, i) => o.id === next[i]!.id && o.text === next[i]!.text) ? old : next));
    };
    scan();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const obs = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(scan, 150); });
    obs.observe(el, { childList: true, subtree: true, characterData: true });
    return () => { obs.disconnect(); clearTimeout(timer); };
  }, [root, resetKey]);
  return list;
}

export function SettingsShell({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation();
  const { pathname, hash } = useLocation();
  const store = useMemo(() => createBarStore(), []);
  const bar = useSyncExternalStore(store.subscribe, store.get);
  const body = useRef<HTMLDivElement>(null);
  const anchors = useAnchors(body, pathname);
  const [, tab, section] = /^\/admin\/settings\/([^/]+)(?:\/([^/]+))?/.exec(pathname) ?? [];
  const crumbs: { to: string; label: string }[] = [{ to: '/admin/settings/all', label: t('nav.admin.settings') }];
  if (tab && tab !== 'all') {
    crumbs.push({ to: `/admin/settings/${tab}`, label: t(`settings.tab_${tab}`, { defaultValue: tab }) });
    if (section) crumbs.push({ to: `/admin/settings/${tab}/${section}`, label: t(`settings.section_${tab}_${section}`, { defaultValue: section }) });
  }
  const descKey = tab && tab !== 'all' ? `settings.index_${tab}` : '';
  const description = descKey && i18n.exists(descKey) ? t(descKey) : '';
  useEffect(() => {
    if (!hash) return;
    document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView?.();
  }, [hash, anchors]);
  return (
    <Ctx.Provider value={store}>
      <div data-testid="settings-shell">
        <nav aria-label={t('settings.shell_crumbs')} className="mb-1 text-sm text-mute" data-testid="settings-crumbs">
          <ol className="flex flex-wrap items-center gap-1">
            {crumbs.map((c, i) => (
              <li key={c.to} className="flex items-center gap-1">
                {i > 0 && <span aria-hidden="true">/</span>}
                {i === crumbs.length - 1 ? <span aria-current="page" className="font-semibold text-ink">{c.label}</span> : <Link to={c.to} className="hover:underline">{c.label}</Link>}
              </li>
            ))}
          </ol>
        </nav>
        {description && <p className="mb-3 text-sm text-mute" data-testid="settings-description">{description}</p>}
        {anchors.length >= 3 && (
          <nav aria-label={t('settings.shell_anchors')} className="mb-3 flex flex-wrap items-center gap-1 text-xs" data-testid="settings-anchors">
            <span className="text-mute">{t('settings.shell_anchors')}</span>
            {anchors.map((a) => <a key={a.id} href={`#${a.id}`} className="btn px-2 py-0.5" data-testid={`settings-anchor-${a.id}`}>{a.text}</a>)}
          </nav>
        )}
            <button type="button" className="btn btn-accent" data-testid={bar.saveTestId} disabled={!bar.dirty || bar.saving || bar.saveDisabled} onClick={() => store.save()}>{bar.saveLabel ?? t('common.save')}</button>
        <div ref={body}>{children}</div>
        {bar.active && (
          <div className="sticky bottom-0 z-10 mt-3 flex flex-wrap items-center gap-2 border-t border-line bg-card p-2" data-testid="settings-bar" role="region" aria-label={t('common.save')}>
            <span className="me-auto text-sm text-mute" data-testid="settings-bar-state">{bar.dirty ? t('settings.shell_unsaved') : ''}</span>
            <button type="button" className="btn" data-testid="settings-bar-discard" disabled={!bar.dirty || bar.saving} onClick={() => store.discard()}>{t('settings.shell_discard')}</button>
            <button type="button" className="btn btn-accent" data-testid={bar.saveTestId} disabled={!bar.dirty || bar.saving || bar.saveDisabled} onClick={() => store.save()}>{t('common.save')}</button>
          </div>
        )}
      </div>
    </Ctx.Provider>
  );
}
