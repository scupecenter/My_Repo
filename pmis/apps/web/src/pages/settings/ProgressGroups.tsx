import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useProgressGroupsSetting, useSetProgressGroupsSetting } from "@/api/dashboardSettings";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

type Group = "region" | "contractor";

/**
 * Settings, Dashboard, progress cards (contract 0.15.952, R2-3 follow-up): the grouping the progress and baseline variance cards open with and the weight of
 * each milestone in earned progress (setting `dashboard.progress_groups`). An empty weight means the equal weight. Own save, reason and audit row. Nothing stored is
 * recomputed: the curves are drawn from baseline and actual dates when the card opens.
 */
export function ProgressGroups() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useProgressGroupsSetting();
  const set = useSetProgressGroupsSetting();
  const [group, setGroup] = useState<Group | null>(null);
  const [w, setW] = useState<Record<string, string> | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="progress-groups-loading" />
      </fieldset>
    );
  const s = q.data;
  const curGroup: Group = group ?? s.group;
  const text = (code: string): string => (w ? (w[code] ?? "") : s.weights[code] !== undefined ? String(s.weights[code]) : "");
  const parsed: Record<string, number> = {};
  let bad = false;
  for (const m of s.milestones) {
    const v = text(m.code).trim();
    if (v === "") continue;
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0 || n > 100) bad = true;
    else parsed[m.code] = n;
  }
  const same = JSON.stringify(Object.entries(parsed).sort()) === JSON.stringify(Object.entries(s.weights).sort());
  const dirty = (group !== null && group !== s.group) || (w !== null && !same);
  const body = (reason: string) => ({ group: curGroup, weights: parsed, reason });
  const reset = () => {
    setGroup(null);
    setW(null);
  };
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="progress-groups">
      <legend className="px-1 text-sm font-semibold">{t("progressGroups.title")}</legend>
      <p className="text-xs text-mute">{t("progressGroups.note")}</p>
      <p className="mono text-xs text-mute" data-testid="progress-groups-version">
        {t("scopeMatch.version", { version: s.version })}
      </p>
      <label className="block text-sm">
        {t("progressGroups.group")}
        <select className="input mt-1 w-48" data-testid="progress-groups-group" value={curGroup} onChange={(e) => setGroup(e.target.value === "contractor" ? "contractor" : "region")}>
          <option value="region">{t("progressGroups.region")}</option>
          <option value="contractor">{t("progressGroups.contractor")}</option>
        </select>
      </label>
      <div className="text-sm">
        <div className="mb-1">{t("progressGroups.weights")}</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {s.milestones.map((m) => (
            <label key={m.code} className="flex items-center gap-2 text-sm">
              <span className="w-56 truncate">
                {m.code} {i18n.language.startsWith("ar") && m.name_ar ? m.name_ar : m.name_en}
              </span>
              <input
                className="input w-24"
                inputMode="decimal"
                data-testid={`progress-groups-w-${m.code}`}
                aria-label={t("progressGroups.weight_for", { code: m.code, name: m.name_en })}
                value={text(m.code)}
                onChange={(e) => setW({ ...(w ?? Object.fromEntries(s.milestones.map((x) => [x.code, text(x.code)]))), [m.code]: e.target.value })}
              />
            </label>
          ))}
        </div>
        {bad && (
          <p className="mt-1 text-xs text-danger" data-testid="progress-groups-invalid">
            {t("progressGroups.invalid")}
          </p>
        )}
      </div>
      <UnsavedGuard
        scope="settings"
        dirty={dirty && !bad}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate(
              { version: s.version, body: body(reason) },
              {
                onSuccess: () => {
                  reset();
                  res(true);
                },
                onError: () => res(false),
              },
            ),
          )
        }
      />
      <button className="btn btn-accent" data-testid="progress-groups-save" disabled={!dirty || bad} onClick={() => setOpen(true)}>
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="progress-groups-dialog"
          title={t("progressGroups.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              { version: s.version, body: body(reason) },
              {
                onSuccess: () => {
                  toast(t("settings.audited"));
                  setOpen(false);
                  reset();
                },
              },
            )
          }
        />
      )}
    </fieldset>
  );
}
