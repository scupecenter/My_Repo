import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useFilterFieldValues } from "@/api/views";
import { useTableDisplayDefaults } from "@/api/display";
import { perfSettings, useDebouncedValue } from "@/lib/perf";

/**
 * The value checklist of a filter (a multi-select or, with `single`, a radio list) with its own search, shared by the unified filter (UnifiedFilter.tsx)
 * and the AND/OR builder (FilterBuilder.tsx). When the server cut the list (`truncated`, 0.15.49) the search asks the server as the user types.
 */
export function Check({
  on,
  children,
  testid,
  onClick,
  radio,
}: {
  on: boolean;
  children: ReactNode;
  testid: string;
  onClick: () => void;
  radio?: boolean;
}) {
  return (
    <button
      type="button"
      role={radio ? "radio" : "checkbox"}
      aria-checked={on}
      data-testid={testid}
      onClick={onClick}
      className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-start text-sm hover:bg-hover focus-visible:bg-hover"
    >
      <span
        aria-hidden
        className={`flex size-4 shrink-0 items-center justify-center border ${radio ? "rounded-full" : "rounded"} ${on ? "border-accent bg-accent text-accentInk" : "border-line"}`}
      >
        {on ? <span className="size-1.5 rounded-full bg-accentInk" /> : null}
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </button>
  );
}


/**
 * A multi-select checklist with its own search (the real values of the column). When the list was cut by the server (`truncated`, 0.15.49) the search asks the
 * server as the user types (debounced), so a value beyond the first 500 is reachable; the values already chosen stay on the list.
 */
export function ChoiceList({
  options,
  selected,
  onToggle,
  onOnly,
  onlyEnabled,
  truncated,
  single,
  idp,
  search,
}: {
  options: { value: string; label: string }[];
  selected: string[];
  onToggle: (v: string) => void;
  /** Filter Only: isolate this one value (the selection becomes [v] alone, applied at once, the list stays open). Multi-select only. */
  onOnly?: (v: string) => void;
  /** Overrides the Settings > Display `filteronly` switch (tests); unset reads the setting, whose seed is on. */
  onlyEnabled?: boolean;
  truncated?: boolean;
  single?: boolean;
  idp: string;
  search?: { screen: string; field: string; lang: string };
}) {
  const { t } = useTranslation();
  const display = useTableDisplayDefaults();
  const showOnly = !single && !!onOnly && (onlyEnabled ?? display.filteronly !== false);
  const [q, setQ] = useState("");
  const term = useDebouncedValue(q.trim(), perfSettings().filterDebounceMs);
  const remote = useFilterFieldValues(
    search?.screen ?? "",
    search?.field ?? "",
    term,
    !!search && !!truncated,
  );
  const server = !!search && !!truncated && q.trim() !== "" && !!remote.data;
  const pending = !!search && !!truncated && q.trim() !== "" && (term !== q.trim() || remote.isFetching);
  const found = server
    ? remote.data!.items.map((o) => ({
        value: o.value,
        label: (search!.lang === "ar" && o.label_ar) || o.label_en,
      }))
    : [];
  const chosen = server
    ? selected
        .filter((v) => !found.some((o) => o.value === v))
        .map((v) => ({ value: v, label: options.find((o) => o.value === v)?.label ?? v }))
    : [];
  const matches = (o: { value: string; label: string }) =>
    !q.trim() ||
    o.label.toLowerCase().includes(q.trim().toLowerCase()) ||
    o.value.toLowerCase().includes(q.trim().toLowerCase());
  // A chosen value that is not in the loaded options (found through the server search of a
  // truncated list) stays on the list after the search is cleared, so it never vanishes.
  const chosenOutside = selected
    .filter((v) => !options.some((o) => o.value === v))
    .map((v) => ({ value: v, label: v }))
    .filter(matches);
  const shown = server ? [...chosen, ...found] : [...chosenOutside, ...options.filter(matches)];
  return (
    <div className="space-y-1">
      {(options.length > 6 || truncated) && (
        <input
          type="search"
          className="input min-h-11"
          placeholder={t("filters.search_values")}
          aria-label={t("filters.search_values")}
          data-testid={`${idp}-search`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      )}
      <div
        role={single ? "radiogroup" : "group"}
        aria-label={t("filters.values")}
        className="max-h-60 overflow-auto"
        data-testid={`${idp}-options`}
      >
        {shown.map((o) => (
          <div key={o.value} className="group relative flex items-center">
            <div className="min-w-0 flex-1">
              <Check
                radio={single}
                on={selected.includes(o.value)}
                testid={`${idp}-opt-${o.value}`}
                onClick={() => onToggle(o.value)}
              >
                {o.label}
              </Check>
            </div>
            {showOnly && (
              <button
                type="button"
                data-testid={`${idp}-only-${o.value}`}
                aria-label={t("filters.only_aria", { value: o.label })}
                title={t("filters.only_aria", { value: o.label })}
                onClick={() => onOnly!(o.value)}
                className="min-h-11 shrink-0 rounded-md px-2 text-xs font-semibold text-accent opacity-100 hover:bg-hover focus-visible:bg-hover focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
              >
                {t("filters.only")}
              </button>
            )}
          </div>
        ))}
        {!shown.length && !pending && (
          <p className="p-2 text-sm text-mute">{t("filters.no_values")}</p>
        )}
        {pending && (
          <p className="p-2 text-xs text-mute" data-testid={`${idp}-searching`}>
            {t("filters.searching")}
          </p>
        )}
      </div>
      {truncated && (
        <p className="px-2 text-xs text-mute" data-testid={`${idp}-truncated`}>
          {t("filters.truncated")}
        </p>
      )}
    </div>
  );
}
