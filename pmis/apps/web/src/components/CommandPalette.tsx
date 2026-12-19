import * as Dialog from '@radix-ui/react-dialog';
import { useEffect, useId, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { useMe, useSession } from '@/api/hooks';
import { useRecordClaim, useRegisterRecord } from '@/api/registers';
import { useToast } from '@/components/Toast';
import { NAV } from '@/components/navItems';
import { ICONS, ICON_PROPS, type Concept } from '@/lib/icons';
import { loadPref, savePref } from '@/lib/localPref';
import { quickCreateItems, recordClaimOps, siteContext } from '@/lib/quickCreate';
import { useRecordMemory } from '@/lib/recordMemory';
import { SEARCH_GROUP_ORDER, useGlobalSearch, useSiteIdLookup, type SearchHit, type SearchType } from '@/api/search';
import { matches as settingsMatch, settingsIndex } from '@/pages/settings/SettingsSearch';
import { loadShortcutPrefs, saveShortcutPrefs, validShortcutKey, type ShortcutPrefs } from '@/lib/shortcuts';
import { ASK_SURFACES, loadAskPresence, saveAskPresence, type AskPresencePrefs, type AskShowMode } from '@/lib/askPresence';
import { perfSettings, useDebouncedValue } from '@/lib/perf';
import { useAskGate } from './AskPanel';

const MAX_IDS = 500;
/** A Site ID token: letters or digits with - . _ / inside, and at least one digit. */
const SITE_ID_TOKEN = /^(?=.*\d)[A-Za-z0-9][A-Za-z0-9._/-]{1,39}$/;

/**
 * A paste of several Site IDs (new lines, commas or spaces): at least two tokens, every one shaped like an ID. Null for ordinary text,
 * so "Tripoli site" still searches. Duplicates (any case) are sent once; at most 500 are checked.
 */
export function siteIdTokens(text: string): string[] | null {
  const tokens = text.split(/[\s,;]+/).filter(Boolean);
  if (tokens.length < 2 || !tokens.every((t) => SITE_ID_TOKEN.test(t))) return null;
  const unique = tokens.filter((t, i) => tokens.findIndex((x) => x.toUpperCase() === t.toUpperCase()) === i);
  return unique.slice(0, MAX_IDS);
}

/** The title with the matched ranges marked (ranges come from the server, offsets into the raw title). */
function Highlighted({ text, ranges }: { text: string; ranges: [number, number][] }) {
  const parts: ReactNode[] = [];
  let pos = 0;
  ranges.forEach(([start, end], i) => {
    if (start < pos || end > text.length || start >= end) return;
    if (start > pos) parts.push(text.slice(pos, start));
    parts.push(<mark key={i} className="rounded-sm bg-accent/25 text-ink">{text.slice(start, end)}</mark>);
    pos = end;
  });
  if (pos < text.length) parts.push(text.slice(pos));
  return <>{parts}</>;
}

interface Option {
  testid: string;
  run: () => void;
  content: ReactNode;
  /** DS-7: the icon of the kind of thing, and a small badge naming its type. */
  icon?: Concept;
  badge?: string;
}

/** DS-7: one icon per kind of search result (the same concepts the menu and the pages use). */
const TYPE_ICON: Record<SearchType, Concept> = {
  sites: 'site', registers: 'register', documents: 'document', meetings: 'meeting', people: 'people', contractors: 'contractor', tasks: 'dailyPlan',
  warehouse_items: 'warehouse', snags: 'quality', risks: 'late', issues: 'issue', invoices: 'procurement', linked: 'link', knowledge: 'handbook',
};
const CREATE_ICON: Record<string, Concept> = { site: 'site', status: 'weekly', message: 'message', absence: 'absence' };
interface Section {
  key: string;
  heading: ReactNode;
  options: Option[];
}

function hitOption(hit: SearchHit, type: SearchType, badge: string, go: (to: string) => void): Option {
  return {
    icon: TYPE_ICON[type],
    badge,
    testid: `palette-hit-${type}-${hit.id}`,
    run: () => go(hit.href),
    content: (
      <span className="block">
        <span className="block"><Highlighted text={hit.title} ranges={hit.match_ranges} /></span>
        {hit.subtitle && <span className="block text-xs text-mute">{hit.subtitle}</span>}
        {hit.snippet && <span className="block text-xs italic text-mute" data-testid={`palette-snippet-${hit.id}`}>{hit.snippet}</span>}
      </span>
    ),
  };
}

/** DS-7: the pages opened last from the bar, kept in the browser. */
export const PAGES_KEY = 'pmis.palette.pages';
export const PAGES_MAX = 5;
export const loadPages = (): string[] => {
  const v = loadPref<unknown>(PAGES_KEY, []);
  return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string').slice(0, PAGES_MAX) : [];
};
export const pushPage = (list: string[], key: string): string[] => [key, ...list.filter((k) => k !== key)].slice(0, PAGES_MAX);

export function CommandPalette({ open, onOpenChange, items }: { open: boolean; onOpenChange: (o: boolean) => void; items: { key: string; to: string; group?: string }[] }) {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const loc = useLocation();
  const toast = useToast();
  const me = useMe(true);
  const memory = useRecordMemory();
  // UX-1: on a register record page the bar can take or give back the claim of the level, with the exact rule the record drawer uses (server allowed_actions, a group level, not claimed yet).
  const onRecord = /^\/registers\/([^/]+)\/records\/([^/]+)\/?$/.exec(loc.pathname);
  const recKey = onRecord?.[1] ?? '';
  const record = useRegisterRecord(recKey, open && onRecord ? onRecord[2] : null).data;
  const claim = useRecordClaim(recKey);
  const meId = useSession().data?.user?.id;
  const listId = useId();
  const [q, setQ] = useState('');
  const [shortcutPrefs, setShortcutPrefs] = useState<ShortcutPrefs>(() => loadShortcutPrefs());
  const [shortcutError, setShortcutError] = useState(false);
  const [presence, setPresence] = useState<AskPresencePrefs>(() => loadAskPresence());
  const savePresence = (p: AskPresencePrefs) => setPresence(saveAskPresence(p));
  const [active, setActive] = useState(0);
  const term = q.trim();
  const ids = siteIdTokens(term);
  const debounced = useDebouncedValue(term, perfSettings().searchDebounceMs);
  const search = useGlobalSearch(!ids && term.length >= 2 ? debounced : '');
  const askGate = useAskGate();
  const askOn = askGate.visible && askGate.experience.command_palette;
  const lookup = useSiteIdLookup(ids ?? []);

  const [pages, setPages] = useState<string[]>(loadPages);
  const rememberPage = (key: string) => { const next = pushPage(pages, key); setPages(next); savePref(PAGES_KEY, next); };
  const clearPages = () => { setPages([]); savePref(PAGES_KEY, []); };

  const go = (to: string) => {
    onOpenChange(false);
    setQ('');
    setActive(0);
    nav(to);
  };

  // The sections in screen order. The keyboard index runs over their options in the same order.
  const sections: Section[] = [];
  const found = lookup.data?.found ?? [];
  if (ids) {
    if (lookup.data) {
      const options: Option[] = [];
      if (found.length > 0) {
        options.push({
          testid: 'palette-site-list',
          run: () => go(`/sites?site_codes=${found.map((f) => encodeURIComponent(f.site_code)).join(',')}`),
          content: <span className="font-semibold">{t('palette.site_list_found', { count: found.length })} · {t('palette.site_list_open')}</span>,
        });
      }
      for (const f of found) options.push({ testid: `palette-site-${f.id}`, run: () => go(f.href), content: <span className="mono">{f.site_code}</span>, icon: 'site', badge: t('palette.type_site') });
      sections.push({ key: 'site-list', heading: t('palette.site_list'), options });
    }
  } else {
    // UX-1: with nothing typed the bar offers what the person pinned and opened lately (the same memory as the sidebar), then what they may start
    if (term === '') {
      const recent = memory.recent.filter((r) => !memory.pins.some((p) => p.id === r.id));
      const recOpt = (r: (typeof memory.pins)[number], kind: string): Option => ({ testid: `palette-${kind}-${r.code}`, run: () => go(r.path), content: <span className="block"><span className="mono">{r.code}</span> <span className="text-xs text-mute">{r.name}</span></span>, icon: 'site', badge: t('palette.type_site') });
      if (memory.pins.length > 0) sections.push({ key: 'pinned', heading: t('palette.pinned'), options: memory.pins.map((r) => recOpt(r, 'pin')) });
      if (recent.length > 0) sections.push({ key: 'recent', heading: t('palette.recent'), options: recent.map((r) => recOpt(r, 'recent')) });
    }
    if (askOn && term.length >= 2) {
      sections.push({
        key: 'ask',
        heading: t('ask.title'),
        options: [{
          testid: 'palette-ask',
          run: () => go(`/ask?q=${encodeURIComponent(term)}&surface=command_palette`),
          content: <span className="font-semibold">{t('ask.palette_ask', { question: term })}</span>,
        }],
      });
    }
    const navOption = (i: { key: string; to: string }, prefix = 'palette'): Option => ({ testid: `${prefix}-${i.key}`, run: () => { rememberPage(i.key); go(i.to); }, content: t(`nav.${i.key}`), icon: NAV.find((n) => n.key === i.key)?.icon ?? 'site', badge: t('palette.type_page') });
    const matched = items.filter((i) => i.key !== 'ask' || askGate.visible).filter((i) => t(`nav.${i.key}`).toLowerCase().includes(term.toLowerCase()));
    // DS-7: with nothing typed, the pages opened last come first
    if (term === '') {
      const lastPages = pages.map((k) => items.find((i) => i.key === k)).filter((i): i is NonNullable<typeof i> => !!i);
      if (lastPages.length > 0) sections.push({ key: 'recent-pages', heading: t('palette.recent_pages'), options: lastPages.map((i) => navOption(i, 'palette-lastpage')) });
    }
    // DS-7: the pages under their menu group, in the menu's order
    const groupOrder: string[] = [];
    for (const i of matched) { const g = i.group ?? 'other'; if (!groupOrder.includes(g)) groupOrder.push(g); }
    for (const g of groupOrder) {
      const options = matched.filter((i) => (i.group ?? 'other') === g).map((i) => navOption(i));
      sections.push({ key: g === 'other' ? 'nav' : `nav-${g}`, heading: g === 'other' ? t('palette.nav') : t(`nav.group_${g}`, { defaultValue: t('palette.nav') }), options });
    }
    // DS-7 (after SL-1, #676): a typed word also hits the Settings tabs and sections, the same index the Settings search box uses.
    if (term !== '') {
      const sHits = settingsIndex(t, i18n.language, !!me.data?.is_system_admin).filter((h) => settingsMatch(term, h.haystack)).slice(0, 8);
      if (sHits.length > 0) {
        sections.push({
          key: 'settings',
          heading: t('palette.settings'),
          options: sHits.map((h): Option => ({
            testid: `palette-settings-${h.tab}${h.section ? `-${h.section}` : ''}`,
            run: () => go(h.to),
            content: h.section ? `${t(`settings.tab_${h.tab}`)} › ${t(`settings.section_${h.tab}_${h.section}`)}` : t(`settings.tab_${h.tab}`),
            icon: 'settings',
            badge: t('palette.type_settings'),
          })),
        });
      }
    }
    const qc = quickCreateItems(me.data, new Set(me.data?.effective.nav ?? []), t, siteContext(loc.pathname, [...memory.pins, ...memory.recent])).filter((i) => i.label.toLowerCase().includes(term.toLowerCase()));
    if (qc.length > 0) sections.push({ key: 'create', heading: t('palette.create'), options: qc.map((i): Option => ({ testid: `palette-create-${i.key}`, run: () => go(i.to), content: i.label, icon: CREATE_ICON[i.key] ?? 'site', badge: t('palette.type_create') })) });
    // context commands: copy the address of the page (no right needed), and take or give back the claim of a record level (only when the record says the person may)
    const actions: Option[] = [];
    const finish = () => { onOpenChange(false); setQ(''); setActive(0); };
    const copyLabel = t('palette.copy_link');
    actions.push({
      testid: 'palette-copy-link',
      run: () => {
        const href = `${window.location.origin}${loc.pathname}${loc.search}${loc.hash}`;
        void navigator.clipboard?.writeText(href).then(() => toast(t('palette.copied')), () => toast(t('palette.copy_failed')));
        finish();
      },
      content: copyLabel,
      icon: 'link',
      badge: t('palette.type_action'),
    });
    const doClaim = (op: 'claim' | 'release') => {
      if (!record) return;
      claim.mutate({ record, op }, { onSuccess: () => toast(t(op === 'claim' ? 'palette.claimed' : 'palette.released')), onError: () => toast(t('palette.claim_failed')) });
      finish();
    };
    const claimOps = recordClaimOps(record, meId);
    if (claimOps.includes('claim')) actions.push({ testid: 'palette-claim', run: () => doClaim('claim'), content: t('drawer.claim'), icon: 'holder', badge: t('palette.type_action') });
    if (claimOps.includes('release')) actions.push({ testid: 'palette-release', run: () => doClaim('release'), content: t('drawer.release'), icon: 'holder', badge: t('palette.type_action') });
    if (term.length >= 2) actions.push({
      testid: 'palette-ask-about',
      run: () => { window.dispatchEvent(new CustomEvent('sham:ask-open', { detail: { question: term } })); finish(); },
      content: t('palette.ask_about', { q: term }),
      icon: 'link',
      badge: t('palette.type_action'),
    });
    const shown = actions.filter((o) => o.testid === 'palette-ask-about' || (typeof o.content === 'string' ? o.content : '').toLowerCase().includes(term.toLowerCase()));
    if (shown.length > 0) sections.push({ key: 'actions', heading: t('palette.actions'), options: shown });
    const groups = term.length >= 2 ? (search.data?.groups ?? []) : [];
    for (const type of SEARCH_GROUP_ORDER) {
      const group = groups.find((g) => g.type === type);
      if (!group || group.items.length === 0) continue;
      sections.push({
        key: type,
        heading: <>{t(`palette.group.${type}`)}{group.truncated ? ` (${group.total})` : ''}{group.fuzzy ? <span className="ms-1 chip bg-waitBg text-waitInk" data-testid={`palette-fuzzy-${type}`}>{t('palette.fuzzy')}</span> : ''}</>,
        options: group.items.map((h) => hitOption(h, type, t(`palette.group.${type}`), go)),
      });
    }
  }
  const flat = sections.flatMap((s) => s.options);
  const cur = Math.min(active, Math.max(flat.length - 1, 0));

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(Math.min(cur + 1, flat.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(cur - 1, 0)); }
    else if (e.key === 'Enter' && flat[cur]) { e.preventDefault(); flat[cur].run(); }
  };
  // A paste with line breaks would lose them in a one-line input: they become spaces, so a list of Site IDs stays a list.
  const onPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    if (!/[\r\n]/.test(text)) return;
    e.preventDefault();
    const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).join(' ');
    setQ((prev) => (prev.trim() ? `${prev.trim()} ${lines}` : lines));
    setActive(0);
  };

  const loading = (term.length >= 2 && !ids && search.isFetching) || (!!ids && lookup.isFetching);
  let offset = 0;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-scrim/60" />
        <Dialog.Content data-testid="palette" className="card fixed inset-x-3 top-4 z-50 mx-auto box-border max-h-[calc(100dvh-2rem)] w-auto max-w-[560px] overflow-x-hidden overflow-y-auto p-3 pop sm:top-24 sm:max-h-[70vh]" style={{ maxWidth: 'min(560px, calc(100vw - 1.5rem))' }}>
          <Dialog.Title className="sr-only">{t('palette.title')}</Dialog.Title>
          <Dialog.Description className="sr-only">{t('palette.placeholder')}</Dialog.Description>
          <div className="flex items-center gap-2">
          <input ref={(el) => { if (el && !el.dataset.focused) { el.dataset.focused = '1'; el.focus(); } }} role="combobox" aria-expanded={flat.length > 0} aria-controls={listId} aria-autocomplete="list"
            aria-label={t('palette.placeholder')} aria-activedescendant={flat[cur] ? `${listId}-${cur}` : undefined}
            className="input min-w-0 flex-1" data-testid="palette-input" placeholder={t('palette.placeholder')} value={q}
            onChange={(e) => { setQ(e.target.value); setActive(0); }} onKeyDown={onKey} onPaste={onPaste} />
          <Dialog.Close className="btn shrink-0 px-2" data-testid="palette-close" aria-label={t('common.close')} title={t('common.close')}><X size={16} aria-hidden /></Dialog.Close>
          </div>
          {ids && ids.length >= MAX_IDS && <p className="mt-1 text-xs text-mute">{t('palette.too_many', { max: MAX_IDS })}</p>}
          <p role="status" aria-live="polite" className="mt-1 min-h-4 text-xs text-mute">
            {loading ? t('palette.searching') : search.isError && !ids ? t('palette.error') : ''}
          </p>
          <ul id={listId} role="listbox" aria-label={t('palette.title')} className="mt-1">
            {sections.map((s) => {
              const start = offset;
              offset += s.options.length;
              return (
                <li key={s.key} role="presentation">
                  <ul role="presentation">
                    <li role="presentation" className="px-2 pt-2 text-xs font-semibold text-mute" data-testid={`palette-section-${s.key}`}>{s.heading}</li>
                    {s.options.map((o, k) => {
                      const i = start + k;
                      return (
                        <li key={o.testid} role="presentation">
                          <button type="button" role="option" id={`${listId}-${i}`} aria-selected={i === cur} data-testid={o.testid}
                            className={`w-full min-w-0 break-words rounded-md p-2 text-start hover:bg-hover ${i === cur ? 'bg-hover' : ''}`}
                            onMouseEnter={() => setActive(i)} onClick={o.run}>
                            <span className="flex items-center gap-2">
                              {o.icon && (() => { const Icon = ICONS[o.icon]; return <Icon {...ICON_PROPS} className="shrink-0 text-mute" data-testid={`${o.testid}-icon`} />; })()}
                              <span className="min-w-0 flex-1">{o.content}</span>
                              {o.badge && <span className="chip shrink-0 bg-hover text-xs text-mute" data-testid={`${o.testid}-type`}>{o.badge}</span>}
                              {i === cur && <kbd className="chip hidden shrink-0 bg-hover text-xs sm:inline" aria-hidden>↵</kbd>}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              );
            })}
          </ul>
          {ids && lookup.data && lookup.data.not_found.length > 0 && (
            <p className="px-2 pt-2 text-sm" data-testid="palette-not-found">
              <span className="font-semibold">{t('palette.not_found', { count: lookup.data.not_found.length })}</span>{' '}
              <span className="mono">{lookup.data.not_found.join(', ')}</span>
            </p>
          )}
          <p className="mt-2 hidden gap-3 border-t border-line pt-2 text-xs text-mute sm:flex" data-testid="palette-keys">
            <span><kbd className="chip">↑</kbd> <kbd className="chip">↓</kbd> {t('palette.key_move')}</span>
            <span><kbd className="chip">↵</kbd> {t('palette.key_open')}</span>
            <span><kbd className="chip">Esc</kbd> {t('palette.key_close')}</span>
          </p>
          {term === '' && pages.length > 0 && (
            <div className="px-2 pt-1"><button type="button" className="text-xs text-mute underline" data-testid="palette-clear-pages" onClick={clearPages}>{t('palette.clear_pages')}</button></div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-2 text-xs text-mute" data-testid="palette-shortcut-settings">
            <label className="flex items-center gap-1">
              <input type="checkbox" data-testid="palette-shortcuts-enabled" checked={shortcutPrefs.enabled}
                onChange={(e) => { const p = { ...shortcutPrefs, enabled: e.target.checked }; setShortcutPrefs(p); saveShortcutPrefs(p); }} />
              {t('palette.shortcuts_enabled')}
            </label>
            <label className="flex items-center gap-1">{t('palette.shortcut_palette')}
              <input className="input w-10 px-1 py-0 text-center" data-testid="palette-shortcut-palette-key" maxLength={1} value={shortcutPrefs.paletteKey} dir="ltr"
                onChange={(e) => { const k = e.target.value.toLowerCase(); if (!validShortcutKey(k)) { setShortcutError(true); return; } setShortcutError(false); const p = { ...shortcutPrefs, paletteKey: k }; setShortcutPrefs(p); saveShortcutPrefs(p); }} />
            </label>
            <label className="flex items-center gap-1">{t('palette.shortcut_ask')}
              <input className="input w-10 px-1 py-0 text-center" data-testid="palette-shortcut-ask-key" maxLength={1} value={shortcutPrefs.askKey} dir="ltr"
                onChange={(e) => { const k = e.target.value.toLowerCase(); if (!validShortcutKey(k)) { setShortcutError(true); return; } setShortcutError(false); const p = { ...shortcutPrefs, askKey: k }; setShortcutPrefs(p); saveShortcutPrefs(p); }} />
            </label>
            {shortcutError && <span role="alert" className="text-lateInk" data-testid="palette-shortcut-error">{t('palette.shortcut_invalid')}</span>}
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-2 text-xs text-mute" data-testid="palette-ask-presence">
            <span className="font-semibold">{t('palette.ask_presence')}</span>
            <label className="flex items-center gap-1">{t('palette.ask_show')}
              <select className="input px-1 py-0" data-testid="palette-ask-show" value={presence.show}
                onChange={(e) => savePresence({ ...presence, show: e.target.value as AskShowMode })}>
                <option value="full">{t('palette.ask_show_full')}</option>
                <option value="contextual">{t('palette.ask_show_contextual')}</option>
                <option value="commands">{t('palette.ask_show_commands')}</option>
                <option value="hidden">{t('palette.ask_show_hidden')}</option>
              </select>
            </label>
            <label className="flex items-center gap-1">{t('palette.ask_side')}
              <select className="input px-1 py-0" data-testid="palette-ask-side" value={presence.panelSide}
                onChange={(e) => savePresence({ ...presence, panelSide: e.target.value as 'end' | 'start' })}>
                <option value="end">{t('palette.ask_side_end')}</option>
                <option value="start">{t('palette.ask_side_start')}</option>
              </select>
            </label>
            <label className="flex items-center gap-1">{t('palette.ask_width')}
              <input type="range" min={360} max={560} step={20} data-testid="palette-ask-width" value={presence.panelWidth}
                onChange={(e) => savePresence({ ...presence, panelWidth: Number(e.target.value) })} />
              <span className="mono">{presence.panelWidth}</span>
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" data-testid="palette-ask-mobile" checked={presence.mobileEntry === 'fab'}
                onChange={(e) => savePresence({ ...presence, mobileEntry: e.target.checked ? 'fab' : 'hidden' })} />
              {t('palette.ask_mobile_entry')}
            </label>
            <span>{t('palette.ask_excluded')}</span>
            {ASK_SURFACES.map((surface) => (
              <label key={surface} className="flex items-center gap-1">
                <input type="checkbox" data-testid={`palette-ask-exclude-${surface}`} checked={presence.excludedSurfaces.includes(surface)}
                  onChange={(e) => savePresence({ ...presence, excludedSurfaces: e.target.checked ? [...presence.excludedSurfaces, surface] : presence.excludedSurfaces.filter((x) => x !== surface) })} />
                {t(`ask.surface_${surface}`)}
              </label>
            ))}
          </div>
          {!loading && flat.length === 0 && term.length > 0 && <p className="p-2 text-mute">{t('palette.empty')}</p>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
