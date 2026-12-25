import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useMe } from "@/api/hooks";
import { useSettingsPrefs } from "@/lib/settingsPrefs";
import { WHERE_USED } from "./settingsWhereUsed";
import { SETTINGS_TABS, settingsSectionVisible, type SettingsViewer } from "./settingsTabs";
import { buildSettingDeepLink } from "./settingsDeepLink";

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
function settingsIndex(t: (k: string) => string, lang: string, viewer: SettingsViewer | null | undefined): SettingsHit[] {
  const whereUsed = (k: string) => (lang === "ar" ? WHERE_USED[k]?.ar : WHERE_USED[k]?.en) ?? "";
  const out: SettingsHit[] = [];
  for (const tab of SETTINGS_TABS) {
    const tabName = t(`settings.tab_${tab.key}`);
    out.push({ tab: tab.key, section: null, to: buildSettingDeepLink(tab.key, null), haystack: `${tabName} ${t(`settings.index_${tab.key}`)} ${tab.sections.length ? "" : whereUsed(tab.key)}` });
    for (const s of tab.sections) {
      if (!settingsSectionVisible(s, viewer)) continue;
      out.push({ tab: tab.key, section: s.key, to: buildSettingDeepLink(tab.key, s.key), haystack: `${tabName} ${t(`settings.section_${tab.key}_${s.key}`)} ${whereUsed(`${tab.key}/${s.key}`)}` });
    }
  }
  return out;
}

/** The search box at the top of Settings: type a word, pick a section. Arrow keys and Enter work, Escape clears. */
export function SettingsSearch() {
  const { t, i18n } = useTranslation();
  const me = useMe(true);
  const prefs = useSettingsPrefs();
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  /** The `/` shortcut (migration 10182): pressing `/` focuses the search, unless the user is typing in a field. Off when the preference is off. */
  useEffect(() => {
    if (!prefs.searchShortcut) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      e.preventDefault();
      document.getElementById('settings-search-input')?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [prefs.searchShortcut]);
  const hits = q.trim() ? settingsIndex(t, i18n.language, me.data).filter((h) => matches(q, h.haystack)).slice(0, 12) : [];
  const nameOf = (h: SettingsHit) => (h.section ? `${t(`settings.tab_${h.tab}`)} > ${t(`settings.section_${h.tab}_${h.section}`)}` : t(`settings.tab_${h.tab}`));
  return (
    <div className="relative my-2 max-w-xl" data-testid="settings-search">
      <label className="sr-only" htmlFor="settings-search-input">{t("settingsSearch.label")}</label>
      <input
        id="settings-search-input"
        type="search"
        className="input w-full pe-10" role="combobox" aria-expanded={q.trim() !== ""} aria-controls="settings-search-results" aria-activedescendant={hits[active] ? `settings-search-option-${active}` : undefined}
        placeholder={t("settingsSearch.placeholder")}
        title={t("settingsSearch.hint")}
        data-testid="settings-search-input"
        value={q}
        onChange={(e) => { setQ(e.target.value); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setQ("");
          else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, hits.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === "Enter" && hits[active]) { document.querySelector<HTMLAnchorElement>(`[data-testid="settings-search-hit-${active}"]`)?.click(); }
        }}
      />
      <kbd aria-hidden className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 rounded border border-line bg-card2 px-1.5 text-xs text-mute" data-testid="settings-search-kbd">/</kbd>
      {q.trim() !== "" && (
        <ul id="settings-search-results" className="card absolute z-20 mt-1 max-h-80 w-full overflow-auto border border-line p-1 text-sm shadow-lg" role="listbox" data-testid="settings-search-results">
          {hits.length === 0 && <li className="p-2 text-mute" data-testid="settings-search-none">{t("settingsSearch.none")}</li>}
          {hits.map((h, i) => (
            <li key={h.to} id={`settings-search-option-${i}`} role="option" aria-selected={i === active}>
              <Link to={h.to} data-testid={`settings-search-hit-${i}`} className={`block rounded px-2 py-1.5 ${i === active ? "bg-accentSoft font-semibold text-accentText" : "hover:bg-hover"}`} onClick={() => setQ("")}>
                {nameOf(h)}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** "Where this is used": a collapsed list under the title of a section. */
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
