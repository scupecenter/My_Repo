import { Search } from 'lucide-react';
import { useId, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { useMe } from '@/api/hooks';
import { searchSettings } from '@/lib/settingsSearch';
import { WHERE_USED } from './settingsWhereUsed';
import { SETTINGS_TABS } from './Settings';

/**
 * SL-1: the Settings search box at the top of every Settings page. It searches the one catalogue of tabs and sections
 * (lib/settingsSearch) and opens the match. The command bar shows the same hits (palette section `settings`).
 * Admin-only sections are offered to System Admins only; Basic mode hides nothing here.
 */
export function SettingsSearch() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const me = useMe(true);
  const listId = useId();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const hits = searchSettings(q, t, { isAdmin: !!me.data?.is_system_admin, limit: 8 });
  const cur = Math.min(active, Math.max(hits.length - 1, 0));
  const slug = (id: string): string => id.replace(/[^A-Za-z0-9]+/g, '-');

  const open = (to: string) => {
    setQ('');
    setActive(0);
    nav(to);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(Math.min(cur + 1, hits.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(cur - 1, 0)); }
    else if (e.key === 'Enter' && hits[cur]) { e.preventDefault(); open(hits[cur].entry.to); }
    else if (e.key === 'Escape') { setQ(''); setActive(0); }
  };

  return (
    <div className="relative mt-2 max-w-md" data-testid="settings-search">
      <Search size={16} aria-hidden className="pointer-events-none absolute inset-y-0 start-3 my-auto text-mute" />
      <input
        role="combobox"
        aria-expanded={hits.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={hits[cur] ? `${listId}-${cur}` : undefined}
        aria-label={t('settings.search_placeholder')}
        className="input w-full ps-9"
        data-testid="settings-search-input"
        placeholder={t('settings.search_placeholder')}
        value={q}
        onChange={(e) => { setQ(e.target.value); setActive(0); }}
        onKeyDown={onKey}
      />
      {q.trim() !== '' && (
        <ul id={listId} role="listbox" aria-label={t('settings.search_placeholder')} className="card absolute z-20 mt-1 max-h-72 w-full overflow-y-auto p-1">
          {hits.map((h, i) => (
            <li key={h.entry.id} role="presentation">
              <button
                type="button"
                role="option"
                id={`${listId}-${i}`}
                aria-selected={i === cur}
                data-testid={`settings-search-result-${slug(h.entry.id)}`}
                className={`w-full rounded-md p-2 text-start hover:bg-hover ${i === cur ? 'bg-hover' : ''}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => open(h.entry.to)}
              >
                <span className="block">{h.title}</span>
                {h.tab && <span className="block text-xs text-mute">{h.tab}</span>}
              </button>
            </li>
          ))}
          {hits.length === 0 && <li className="p-2 text-sm text-mute" data-testid="settings-search-empty">{t('settings.search_empty')}</li>}
        </ul>
      )}
    </div>
  );
}


export interface SettingsHit { tab: string; section: string | null; to: string; haystack: string }

/** Lowercase, tatweel and spaces folded, so a typed word matches inside a label. */
export const fold = (s: string): string => s.toLowerCase().replace(/\u0640/g, "").replace(/\s+/g, " ").trim();

/** True when every word of the query appears in the text. */
export const matches = (query: string, haystack: string): boolean => {
  const words = fold(query).split(" ").filter(Boolean);
  const h = fold(haystack);
  return words.length > 0 && words.every((w) => h.includes(w));
};

/** The search index of Settings, built from the real tabs and sections (admin-only ones only for system administrators). */
export function settingsIndex(t: (k: string) => string, lang: string, isAdmin: boolean): SettingsHit[] {
  const whereUsed = (k: string) => (lang === "ar" ? WHERE_USED[k]?.ar : WHERE_USED[k]?.en) ?? "";
  const out: SettingsHit[] = [];
  for (const tab of SETTINGS_TABS) {
    const tabName = t(`settings.tab_${tab.key}`);
    out.push({ tab: tab.key, section: null, to: `/admin/settings/${tab.key}`, haystack: `${tabName} ${t(`settings.index_${tab.key}`)} ${tab.sections.length ? "" : whereUsed(tab.key)}` });
    for (const s of tab.sections) {
      if (s.adminOnly && !isAdmin) continue;
      out.push({ tab: tab.key, section: s.key, to: `/admin/settings/${tab.key}/${s.key}`, haystack: `${tabName} ${t(`settings.section_${tab.key}_${s.key}`)} ${whereUsed(`${tab.key}/${s.key}`)}` });
    }
  }
  return out;
}

/** The search box at the top of Settings: type a word, pick a section. Arrow keys and Enter work, Escape clears. */

export function WhereUsed({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const w = WHERE_USED[id];
  if (!w) return null;
  return (
    <details className="mb-3 rounded-md border border-line p-2 text-sm" data-testid={`where-used-${id.replace("/", "-")}`}>
      <summary className="cursor-pointer font-semibold" title={t("settingsUse.hint")}>{t("settingsUse.title")}</summary>
      <p className="mt-1 text-mute">{i18n.language === "ar" ? w.ar : w.en}</p>
      {w.to && <Link to={w.to} className="btn mt-1 px-2 py-1 text-xs" data-testid={`where-used-open-${id.replace("/", "-")}`}>{t("settingsUse.open")}</Link>}
    </details>
  );
}
