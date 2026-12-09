import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useSetCurveSource,
  useCurveSource,
} from "@/api/dashboardSettings";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { SettingChangePreview } from "./SettingChangePreview";

const SOURCES = ["snapshots", "tasks", "tasks_reports"] as const;
type Src = (typeof SOURCES)[number];
const asSrc = (v: string | undefined): Src => (v === "tasks" || v === "tasks_reports" ? v : "snapshots");

/** Settings, Dashboard, curve source (contract 0.15.1190): where the progress curve (planned vs actual, velocity and forecast) reads its figures: the frozen weekly snapshots (default), task data, or task data plus the Site Daily Reports (setting `dashboard.curve_source`). Typed values stay only as an override in Project Status. Own save, reason and audit row. */
export function CurveSource() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useCurveSource();
  const set = useSetCurveSource();
  const [draft, setDraft] = useState<Src | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="curve-source-loading" />
      </fieldset>
    );
  const s = q.data;
  const cur = draft ?? (asSrc(s.source));
  const changed = cur !== asSrc(s.source);
  return (
    <fieldset
      className="space-y-2 rounded-md border border-line p-3"
      data-testid="curve-source"
    >
      <legend className="px-1 text-sm font-semibold">
        {t("curveSource.title")}
      </legend>
      <p className="text-xs text-mute">{t("curveSource.note")}</p>
      <p className="mono text-xs text-mute" data-testid="curve-source-version">
        {t("scopeMatch.version", { version: s.version })}
      </p>
      <label className="block text-sm">
        {t("curveSource.source")}
        <select
          className="input mt-1 w-48"
          data-testid="curve-source-source"
          value={cur}
          onChange={(e) => setDraft(asSrc(e.target.value))}
        >
          {SOURCES.map((d) => (
            <option key={d} value={d}>
              {t(`curveSource.${d}`)}
            </option>
          ))}
        </select>
      </label>
      <SettingChangePreview id="screens/dashboard" testid="curve-source-preview" before={{ source: asSrc(s.source) }} after={{ source: cur }} />
      <UnsavedGuard
        scope="settings"
        dirty={draft !== null && changed}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate(
              { version: s.version, body: { source: cur, reason } },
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
        data-testid="curve-source-save"
        disabled={draft === null || !changed}
        onClick={() => setOpen(true)}
      >
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="curve-source-dialog"
          title={t("curveSource.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              { version: s.version, body: { source: cur, reason } },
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
