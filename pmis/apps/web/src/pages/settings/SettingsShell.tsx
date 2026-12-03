import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';

/**
 * SL-2: the one frame every Settings page sits in. Breadcrumbs (Settings > tab > section), the page description, a list of the blocks on the page
 * (in-page anchors, from its h2 headings) and a sticky Save / Discard bar that a page opts into with `useSettingsPageBar`.
 * It reuses what exists: the unsaved-input guard stays each page's own `UnsavedGuard`, and Save still opens the page's own audited reason dialog.
 * Layout only: no right, saved value or step-up rule is read or changed here.
 */
export interface PageBar { /** one card on the page; omit for a page with a single Save */ id?: string; label?: string; /** false: the person cannot edit this page, so no bar is shown */ enabled?: boolean; dirty: boolean; saving?: boolean; saveDisabled?: boolean; /** the test id the page's own Save button carried, kept on the bar's Save */ saveTestId?: string; /** custom Save caption when the page's own button did not say common.save */ saveLabel?: string; onSave: () => void; onDiscard: () => void }
interface BarEntry { id: string; label: string; dirty: boolean; saving: boolean; saveDisabled: boolean; saveTestId: string; saveLabel: string | null }
const NONE: BarEntry[] = [];
const same = (a: BarEntry[], b: BarEntry[]) => a.length === b.length && a.every((x, i) => { const y = b[i]!; return x.id === y.id && x.label === y.label && x.dirty === y.dirty && x.saving === y.saving && x.saveDisabled === y.saveDisabled && x.saveTestId === y.saveTestId && x.saveLabel === y.saveLabel; });

function createBarStore() {
  let state: BarEntry[] = NONE;
  const cbs = new Map<string, Pick<PageBar, 'onSave' | 'onDiscard'>>();
  const subs = new Set<() => void>();
  const put = (next: BarEntry[]) => {
    if (same(state, next)) return;
    state = next;
    subs.forEach((f) => f());
  };
  return {
    set: (b: PageBar) => {
      const id = b.id ?? 'page';
      cbs.set(id, { onSave: b.onSave, onDiscard: b.onDiscard });
      const e: BarEntry = { id, label: b.label ?? '', dirty: b.dirty, saving: !!b.saving, saveDisabled: !!b.saveDisabled, saveTestId: b.saveTestId ?? 'settings-bar-save', saveLabel: b.saveLabel ?? null };
      put(state.some((x) => x.id === id) ? state.map((x) => (x.id === id ? e : x)) : [...state, e]);
    },
    clear: (id = 'page') => { cbs.delete(id); put(state.filter((x) => x.id !== id).length ? state.filter((x) => x.id !== id) : NONE); },
    get: () => state,
    save: (id: string) => cbs.get(id)?.onSave(),
    discard: (id: string) => cbs.get(id)?.onDiscard(),
    subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
  };
}
type BarStore = ReturnType<typeof createBarStore>;
const Ctx = createContext<BarStore | null>(null);

/** A Settings page puts its Save and Discard in the shell's sticky bar. A page with several cards calls it once per card with an `id`: the bar shows one row per card, each Save keeps its own audited reason dialog. Outside the shell it does nothing, so the page keeps its own buttons. */
export function useSettingsPageBar(b: PageBar): boolean {
  const store = useContext(Ctx);
  const id = b.id ?? 'page';
  useEffect(() => { if (b.enabled === false) store?.clear(id); else store?.set(b); });
  useEffect(() => () => store?.clear(id), [store, id]);
  return !!store;
}

/** True inside the Settings shell. A page uses it to hide its own Save and Discard. */
export function useInSettingsShell(): boolean { return useContext(Ctx) !== null; }

/** Registers one card's Save and Discard in the shell bar. Render it where the card's own Save button would be, so it needs no hook above early returns. */
export function PageBarSlot(b: PageBar) { useSettingsPageBar(b); return null; }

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
        <div ref={body}>{children}</div>
        {bar.length > 0 && (
          <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 mt-3 border-t border-line bg-card p-2 md:bottom-0 md:z-10" data-testid="settings-bar" role="region" aria-label={t('common.save')}>
            {bar.map((e) => {
              const one = bar.length === 1;
              const sfx = one ? '' : `-${e.id}`;
              return (
                <div key={e.id} className="flex flex-wrap items-center gap-2">
                  <span className="me-auto text-sm text-mute" data-testid={`settings-bar-state${sfx}`}>{e.label && !one ? `${e.label}${e.dirty ? ': ' : ''}` : ''}{e.dirty ? t('settings.shell_unsaved') : ''}</span>
                  <button type="button" className="btn" data-testid={`settings-bar-discard${sfx}`} disabled={!e.dirty || e.saving} onClick={() => store.discard(e.id)}>{t('settings.shell_discard')}</button>
                  <button type="button" className="btn btn-accent" data-testid={e.saveTestId} disabled={!e.dirty || e.saving || e.saveDisabled} onClick={() => store.save(e.id)}>{e.saveLabel ?? t('common.save')}</button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Ctx.Provider>
  );
}
