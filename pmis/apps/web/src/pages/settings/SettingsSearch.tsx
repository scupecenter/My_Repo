import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useMe } from "@/api/hooks";
import { useSettingsSearch } from "@/api/settings";
import { WHERE_USED } from "./settingsWhereUsed";
import { SETTINGS_TABS, useSecurityVisible } from "./Settings";
import { buildSettingDeepLink } from "./settingsDeepLink";
import { SETTINGS_REGISTRY } from "./settingsRegistry";

export interface SettingsHit { tab: string; section: string | null; to: string; haystack: string; key?: string; title?: string }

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

/** The `@modified` token (VS Code style): it turns the changed-only filter on and is stripped from the search text. */
export const MODIFIED_TOKEN = "@modified";

/** Split a query into its search text and whether the changed-only filter is on. */
export function parseModifiedQuery(q: string): { text: string; changedOnly: boolean } {
  const changedOnly = q.includes(MODIFIED_TOKEN);
  return { text: q.split(MODIFIED_TOKEN).join(" ").replace(/\s+/g, " ").trim(), changedOnly };
}

/**
 * The registry entries as search hits (the local fallback when the server search
 * has no answer yet, and the only path while it is unreachable). A hidden setting
 * never appears: admin-only sections only for system administrators, the security
 * group only for callers who may view the security settings.
 */
export function registryHits(query: string, lang: string, isAdmin: boolean, mayViewSecurity: boolean): SettingsHit[] {
  if (!query.trim()) return [];
  return SETTINGS_REGISTRY.filter((e) => {
    if (e.adminOnly && !isAdmin) return false;
    if (e.group === "security" && !mayViewSecurity) return false;
    return true;
  })
    .filter((e) => matches(query, `${e.key} ${e.group} ${e.section} ${e.titleEn} ${e.titleAr} ${e.descEn} ${e.descAr} ${e.synonymsEn.join(" ")} ${e.synonymsAr.join(" ")}`))
    .map((e) => ({
      tab: e.group,
      section: e.section,
      to: buildSettingDeepLink(e.group, e.section, e.key),
      key: e.key,
      title: lang === "ar" ? e.titleAr : e.titleEn,
      haystack: "",
    }));
}

/** The match counts per group, for the counters in the results and for the sidebar (C2-9). */
export function countHitsByGroup(hits: SettingsHit[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const h of hits) counts[h.tab] = (counts[h.tab] ?? 0) + 1;
  return counts;
}

/**
 * The search box at the top of Settings (C2-2): it searches the content, the
 * descriptions and the synonyms (Arabic and English) of every setting, not only
 * the tab and section titles. `@modified` (or the Changed-only button) keeps only
 * the settings changed from their shipped value, from the server search
 * (`GET /settings/search`); the counters show the matches per group; every result
 * opens through a deep link (C2-1). When the server search has no answer yet the
 * local registry index answers instead, so the box never waits on the network to
 * show what it already knows. Arrow keys and Enter work, Escape clears.
 */
export function SettingsSearch() {
  const { t, i18n } = useTranslation();
  const me = useMe(true);
  const secVisible = useSecurityVisible();
  const isAdmin = !!me.data?.is_system_admin;
  const [q, setQ] = useState("");
  const [modifiedToggle, setModifiedToggle] = useState(false);
  const [active, setActive] = useState(0);
  const [debouncedQ, setDebouncedQ] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQ(q), 150);
    return () => window.clearTimeout(timer);
  }, [q]);
  const { text, changedOnly: modifiedInQuery } = parseModifiedQuery(q);
  const changedOnly = modifiedInQuery || modifiedToggle;
  const { text: debouncedText } = parseModifiedQuery(debouncedQ);
  const server = useSettingsSearch(debouncedText, changedOnly);
  const sectionHits = text.trim() ? settingsIndex(t, i18n.language, isAdmin).filter((h) => matches(text, h.haystack)) : [];
  const serverHits: SettingsHit[] = (server.data?.items ?? []).map((it) => ({
    tab: it.group,
    section: it.section,
    to: it.deep_link,
    key: it.key,
    title: i18n.language === "ar" ? it.title_ar : it.title_en,
    haystack: "",
  }));
  const localHits = changedOnly ? [] : registryHits(text, i18n.language, isAdmin, secVisible);
  const registryResults = server.data ? serverHits : localHits;
  const allHits = changedOnly ? registryResults : [...sectionHits, ...registryResults];
  const counts = countHitsByGroup(allHits);
  const searching = changedOnly && server.isPending && debouncedText.trim() !== "";
  const hits = allHits.slice(0, 12);
  const nameOf = (h: SettingsHit) => h.title ?? (h.section ? `${t(`settings.tab_${h.tab}`)} > ${t(`settings.section_${h.tab}_${h.section}`)}` : t(`settings.tab_${h.tab}`));
  const groupName = (g: string) => (SETTINGS_TABS.some((x) => x.key === g) ? t(`settings.tab_${g}`) : g === "pmo" ? "PMO" : g);
  return (
    <div className="relative my-2 max-w-xl" data-testid="settings-search">
      <label className="sr-only" htmlFor="settings-search-input">{t("settingsSearch.label")}</label>
      <div className="flex gap-1">
        <input
          id="settings-search-input"
          type="search"
          className="input w-full"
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
        <button
          type="button"
          className={`btn px-2 py-1 text-xs ${changedOnly ? "btn-accent" : ""}`}
          data-testid="settings-search-modified"
          aria-pressed={changedOnly}
          title={t("settingsSearch.modifiedHint")}
          onClick={() => setModifiedToggle((v) => !v)}
        >
          {t("settingsSearch.modified")}
        </button>
      </div>
      {q.trim() !== "" && (
        <ul className="card absolute z-20 mt-1 max-h-80 w-full overflow-auto p-1 text-sm" role="listbox" data-testid="settings-search-results">
          {Object.keys(counts).length > 0 && (
            <li className="flex flex-wrap gap-1 p-1" data-testid="settings-search-counts">
              {Object.entries(counts).map(([g, n]) => (
                <span key={g} className="chip bg-card2 text-xs" data-testid={`settings-search-count-${g}`}>{groupName(g)} ({n})</span>
              ))}
            </li>
          )}
          {searching && <li className="p-2 text-mute" data-testid="settings-search-loading">{t("settingsSearch.loading")}</li>}
          {!searching && hits.length === 0 && <li className="p-2 text-mute" data-testid="settings-search-none">{t("settingsSearch.none")}</li>}
          {hits.map((h, i) => (
            <li key={h.to} role="option" aria-selected={i === active}>
              <Link to={h.to} data-testid={`settings-search-hit-${i}`} className={`block rounded px-2 py-1 ${i === active ? "bg-accentSoft text-accentText" : ""}`} onClick={() => setQ("")}>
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
