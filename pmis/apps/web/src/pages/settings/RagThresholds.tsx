import { useTranslation } from "react-i18next";
import { useRagThresholds, useSetRagThresholds } from "@/api/ragThresholds";
import { QueryFallback } from "@/components/States";
import type { RagContext } from "@/lib/rag";
import { RagRowInputs, RagSaveBar, ragNum, useRagDraft } from "./RagSettingsShell";

/** The group order of the catalogue groups on the screen. */
const GROUPS = ["kpi", "progress", "contractors", "risk", "site", "milestone", "warehouse"] as const;

/**
 * Settings > RAG thresholds (contract 0.15.4918, ENG-19): the one home of every red/amber/green threshold of the app, grouped by
 * where the colour shows. A context colours only after it is turned on and saved, so nothing changes on deploy; the suggested
 * numbers are shown for each row and are not stored until saved. The order check follows the direction of the context (higher is
 * better wants the green edge above the amber one; lower is better the other way round). Own save, reason and audit row.
 */
export function RagThresholds() {
  const { t, i18n } = useTranslation();
  const q = useRagThresholds();
  const set = useSetRagThresholds();
  const { draft, setDraft, cur, changed, patch, bodyItems } = useRagDraft(q.data?.items ?? []);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="rag-thresholds-loading" />
      </fieldset>
    );
  const items = q.data.items;
  const num = ragNum;
  const errorOf = (it: RagContext): string | null => {
    const r = cur[it.code]!;
    const g = num(r.green);
    const a = num(r.amber);
    if (Number.isNaN(g) || Number.isNaN(a) || g < it.min || g > it.max || a < it.min || a > it.max)
      return t("ragt.range", { min: it.min, max: it.max });
    if (it.direction === "higher" ? g < a : g > a) return t("ragt.order");
    return null;
  };
  const invalid = items.some((i) => errorOf(i) !== null);
  const body = (reason: string) => ({ reason, items: bodyItems() });
  const label = (i: { label_en: string; label_ar: string }) => (i18n.language.startsWith("ar") ? i.label_ar : i.label_en);
  const groups = GROUPS.map((g) => ({ g, rows: items.filter((i) => i.grp === g) })).filter((x) => x.rows.length > 0);
  return (
    <fieldset className="space-y-3 rounded-md border border-line p-3" data-testid="rag-thresholds">
      <legend className="px-1 text-sm font-semibold">{t("ragt.title")}</legend>
      <p className="text-xs text-mute">{t("ragt.note")}</p>
      <p className="mono text-xs text-mute" data-testid="rag-thresholds-version">
        {t("scopeMatch.version", { version: q.data.version })}
      </p>
      {groups.map(({ g, rows }) => (
        <section key={g} className="space-y-2" data-testid={`rag-thresholds-group-${g}`}>
          <h3 className="text-sm font-semibold text-mute">{t(`ragt.group_${g}`)}</h3>
          <ul className="space-y-2">
            {rows.map((i) => {
              const r = cur[i.code]!;
              const err = errorOf(i);
              return (
                <li key={i.code} className="flex flex-wrap items-center gap-3" data-testid={`rag-thresholds-row-${i.code}`}>
                  <label className="flex min-w-60 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={r.enabled}
                      aria-label={`${t("ragt.enabled")}: ${label(i)}`}
                      data-testid={`rag-thresholds-on-${i.code}`}
                      onChange={(e) => patch(i.code, { enabled: e.target.checked })}
                    />
                    {label(i)}
                    <span className="text-xs text-mute">{t(`ragt.dir_${i.direction}`)}</span>
                  </label>
                  <RagRowInputs prefix="rag-thresholds" i18nPrefix="ragt" item={i} row={r} err={err} patch={patch} />
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <RagSaveBar
        prefix="rag-thresholds"
        title={t("ragt.title")}
        version={q.data.version}
        canSave={draft !== null && changed && !invalid}
        body={body}
        mutate={set.mutate}
        isPending={set.isPending}
        isError={set.isError}
        error={set.error}
        onSaved={() => setDraft(null)}
      />
    </fieldset>
  );
}
