import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useRagThresholds, useSetRagThresholds } from "@/api/ragThresholds";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import type { RagContext } from "@/lib/rag";
import { UnsavedGuard } from "@/lib/unsavedGuard";

interface Row {
  enabled: boolean;
  green: string;
  amber: string;
}
type Draft = Record<string, Row>;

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
  const toast = useToast();
  const q = useRagThresholds();
  const set = useSetRagThresholds();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="rag-thresholds-loading" />
      </fieldset>
    );
  const items = q.data.items;
  const base: Draft = Object.fromEntries(
    items.map((i) => [i.code, { enabled: i.enabled, green: String(i.green), amber: String(i.amber) }]),
  );
  const cur = draft ?? base;
  const num = (s: string) => (s.trim() === "" ? NaN : Number(s));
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
  const changed = items.some((i) => {
    const r = cur[i.code]!;
    return r.enabled !== i.enabled || num(r.green) !== i.green || num(r.amber) !== i.amber;
  });
  const body = (reason: string) => ({
    reason,
    items: Object.fromEntries(
      items.map((i) => [i.code, { enabled: cur[i.code]!.enabled, green: num(cur[i.code]!.green), amber: num(cur[i.code]!.amber) }]),
    ),
  });
  const patch = (code: string, p: Partial<Row>) => setDraft({ ...cur, [code]: { ...cur[code]!, ...p } });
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
                  <label className="text-sm">
                    {t("ragt.green")}
                    <input
                      className="input ms-1 w-24"
                      inputMode="decimal"
                      data-testid={`rag-thresholds-green-${i.code}`}
                      value={r.green}
                      onChange={(e) => patch(i.code, { green: e.target.value })}
                    />
                  </label>
                  <label className="text-sm">
                    {t("ragt.amber")}
                    <input
                      className="input ms-1 w-24"
                      inputMode="decimal"
                      data-testid={`rag-thresholds-amber-${i.code}`}
                      value={r.amber}
                      onChange={(e) => patch(i.code, { amber: e.target.value })}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn"
                    data-testid={`rag-thresholds-suggest-${i.code}`}
                    onClick={() => patch(i.code, { green: String(i.default_green), amber: String(i.default_amber) })}
                  >
                    {t("ragt.suggest", { green: i.default_green, amber: i.default_amber })}
                  </button>
                  {err && (
                    <span className="text-xs text-lateInk" role="alert" data-testid={`rag-thresholds-error-${i.code}`}>
                      {err}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <UnsavedGuard
        scope="settings"
        dirty={draft !== null && changed && !invalid}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate(
              { version: q.data!.version, body: body(reason) },
              {
                onSuccess: () => {
                  setDraft(null);
                  res(true);
                },
                onError: () => res(false),
              },
            ),
          )
        }
      />
      <button
        className="btn btn-accent"
        data-testid="rag-thresholds-save"
        disabled={draft === null || !changed || invalid}
        onClick={() => setOpen(true)}
      >
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="rag-thresholds-dialog"
          title={t("ragt.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              { version: q.data!.version, body: body(reason) },
              {
                onSuccess: () => {
                  toast(t("settings.audited"));
                  setOpen(false);
                  setDraft(null);
                },
              },
            )
          }
        />
      )}
    </fieldset>
  );
}
