import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useHealthAlerts, useSetHealthAlerts } from "@/api/dashboardSettings";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

/** The alert rules are whole numbers: the threshold is 1 to 100 points, the stale days 1 to 30. */
export function alertsInvalid(threshold: number, staleDays: number): boolean {
  return (
    !Number.isInteger(threshold) ||
    !Number.isInteger(staleDays) ||
    threshold < 1 ||
    threshold > 100 ||
    staleDays < 1 ||
    staleDays > 30
  );
}

/**
 * Settings, Dashboard, health score change alerts (C5-10, migration 10541):
 * off by default; a band change, or a move of at least the threshold points,
 * notifies the site followers — one notification per user, site and day, later
 * moves the same day updating the unread notification instead of sending
 * another. The setting is `dashboard.health_alerts`; this card has its own
 * save, reason and audit row.
 */
export function HealthAlerts() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useHealthAlerts();
  const set = useSetHealthAlerts();
  const [draft, setDraft] = useState<{
    enabled: boolean;
    threshold: string;
    stale_days: string;
  } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="health-alerts-loading" />
      </fieldset>
    );
  const s = q.data;
  const cur = draft ?? {
    enabled: s.enabled,
    threshold: String(s.threshold),
    stale_days: String(s.stale_days),
  };
  const th = cur.threshold === "" ? NaN : Number(cur.threshold);
  const sd = cur.stale_days === "" ? NaN : Number(cur.stale_days);
  const invalid = alertsInvalid(th, sd);
  const changed =
    cur.enabled !== s.enabled || th !== s.threshold || sd !== s.stale_days;
  return (
    <fieldset
      className="space-y-2 rounded-md border border-line p-3"
      data-testid="health-alerts"
    >
      <legend className="px-1 text-sm font-semibold">
        {t("healthAlerts.title")}
      </legend>
      <p className="text-xs text-mute">{t("healthAlerts.note")}</p>
      <p className="mono text-xs text-mute" data-testid="health-alerts-version">
        {t("scopeMatch.version", { version: s.version })}
      </p>
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="input"
            data-testid="health-alerts-enabled"
            checked={cur.enabled}
            onChange={(e) => setDraft({ ...cur, enabled: e.target.checked })}
          />
          {t("healthAlerts.enabled")}
        </label>
        <label className="block text-sm">
          {t("healthAlerts.threshold")}
          <input
            type="number"
            min={1}
            max={100}
            className="input mt-1 w-28"
            data-testid="health-alerts-threshold"
            value={cur.threshold}
            onChange={(e) => setDraft({ ...cur, threshold: e.target.value })}
          />
        </label>
        <label className="block text-sm">
          {t("healthAlerts.stale_days")}
          <input
            type="number"
            min={1}
            max={30}
            className="input mt-1 w-28"
            data-testid="health-alerts-stale-days"
            value={cur.stale_days}
            onChange={(e) => setDraft({ ...cur, stale_days: e.target.value })}
          />
        </label>
      </div>
      <p className="text-xs text-mute">{t("healthAlerts.hint")}</p>
      {invalid && (
        <p className="text-sm text-lateInk" data-testid="health-alerts-invalid">
          {t("healthAlerts.invalid")}
        </p>
      )}
      <UnsavedGuard
        scope="settings"
        dirty={!!draft && changed && !invalid}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate(
              {
                version: s.version,
                body: { enabled: cur.enabled, threshold: th, stale_days: sd, reason },
              },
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
        data-testid="health-alerts-save"
        disabled={!draft || !changed || invalid}
        onClick={() => setOpen(true)}
      >
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="health-alerts-dialog"
          title={t("healthAlerts.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              {
                version: s.version,
                body: { enabled: cur.enabled, threshold: th, stale_days: sd, reason },
              },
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
