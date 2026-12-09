import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useScheduleHealthSettings, useSetScheduleHealth } from "@/api/scheduleHealth";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

/** Schedule health thresholds (migration 9534; owner defaults 2026-11-15): BEI minimum, positive lag percent, FS share percent.
 *  Warnings only, never official metrics. Own save, reason and audit row. */
export function ScheduleHealth() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useScheduleHealthSettings();
  const set = useSetScheduleHealth();
  const [draft, setDraft] = useState<{ bei_min: string; lag_max_pct: string; fs_min_pct: string } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="sched-health-loading" />
      </fieldset>
    );
  const s = q.data;
  const cur = draft ?? {
    bei_min: String(s.thresholds.bei_min),
    lag_max_pct: String(s.thresholds.lag_max_pct),
    fs_min_pct: String(s.thresholds.fs_min_pct),
    card_enabled: s.thresholds.card_enabled,
  };
  const nums = { bei_min: Number(cur.bei_min), lag_max_pct: Number(cur.lag_max_pct), fs_min_pct: Number(cur.fs_min_pct), card_enabled: cur.card_enabled };
  const valid = cur.bei_min !== "" && nums.bei_min >= 0 && nums.bei_min <= 1 && cur.lag_max_pct !== "" && nums.lag_max_pct >= 0 && nums.lag_max_pct <= 100 && cur.fs_min_pct !== "" && nums.fs_min_pct >= 0 && nums.fs_min_pct <= 100;
  const changed = valid && (nums.bei_min !== s.thresholds.bei_min || nums.lag_max_pct !== s.thresholds.lag_max_pct || nums.fs_min_pct !== s.thresholds.fs_min_pct || nums.card_enabled !== s.thresholds.card_enabled);
  const field = (k: "bei_min" | "lag_max_pct" | "fs_min_pct", testid: string, step: string) => (
    <label className="block text-sm">
      {t(`schedHealth.${k}`)}
      <input type="number" step={step} className="input mt-1 w-32" data-testid={testid} value={cur[k]}
        onChange={(e) => setDraft({ ...cur, [k]: e.target.value })} disabled={!s.can_edit} />
    </label>
  );
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="sched-health">
      <legend className="px-1 text-sm font-semibold">{t("schedHealth.title")}</legend>
      <p className="text-xs text-mute">{t("schedHealth.note")}</p>
      <p className="mono text-xs text-mute" data-testid="sched-health-version">{t("scopeMatch.version", { version: s.version })}</p>
      <div className="flex flex-wrap gap-3">
        {field("bei_min", "sched-health-bei", "0.01")}
        {field("lag_max_pct", "sched-health-lag", "1")}
        {field("fs_min_pct", "sched-health-fs", "1")}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="sched-health-card" checked={cur.card_enabled}
          onChange={(e) => setDraft({ ...cur, card_enabled: e.target.checked })} disabled={!s.can_edit} />
        {t("schedHealth.card_enabled")}
      </label>
      <UnsavedGuard scope="settings" dirty={draft !== null && changed} needsReason label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate({ version: s.version, body: { ...nums, reason } }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {s.can_edit && (
        <button className="btn btn-accent" data-testid="sched-health-save" disabled={draft === null || !changed} onClick={() => setOpen(true)}>
          {t("scopeMatch.save")}
        </button>
      )}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="sched-health-dialog" title={t("schedHealth.title")} busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: s.version, body: { ...nums, reason } }, { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } })} />
      )}
    </fieldset>
  );
}
