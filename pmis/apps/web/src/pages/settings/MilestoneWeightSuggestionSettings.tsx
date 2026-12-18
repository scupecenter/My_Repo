import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useMilestoneWeightSuggestion,
  useSetMilestoneWeightSuggestion,
} from "@/api/dashboardSettings";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

type Draft = {
  enabled: boolean;
  show_difference: boolean;
  warn_over_100: boolean;
  allow_apply: boolean;
};

/**
 * Settings, Dashboard, milestone weight suggestion (contract 0.15.10570, C5-2):
 * the workflow editor suggests a milestone weight equal to the sum of its
 * counting task weights. It is advice only and is never applied
 * automatically; applying is an explicit click through the existing weight
 * endpoint. These switches control showing the suggestion, its difference,
 * the over-100 warning and the apply action. Own save, reason and audit row.
 * Default: all on, because showing advice writes nothing.
 */
export function MilestoneWeightSuggestionSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useMilestoneWeightSuggestion();
  const set = useSetMilestoneWeightSuggestion();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="ms-weight-suggestion-loading" />
      </fieldset>
    );
  const s = q.data;
  const cur: Draft =
    draft ??
    {
      enabled: s.enabled,
      show_difference: s.show_difference,
      warn_over_100: s.warn_over_100,
      allow_apply: s.allow_apply,
    };
  const changed =
    cur.enabled !== s.enabled ||
    cur.show_difference !== s.show_difference ||
    cur.warn_over_100 !== s.warn_over_100 ||
    cur.allow_apply !== s.allow_apply;
  const row = (key: keyof Draft, label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        data-testid={`ms-weight-suggestion-${key}`}
        checked={cur[key]}
        onChange={(e) => setDraft({ ...cur, [key]: e.target.checked })}
      />
      {label}
    </label>
  );
  const save = (reason: string, done: () => void) =>
    set.mutate(
      { version: s.version, body: { ...cur, reason } },
      {
        onSuccess: () => {
          setDraft(null);
          done();
        },
      },
    );
  return (
    <fieldset
      className="space-y-2 rounded-md border border-line p-3"
      data-testid="ms-weight-suggestion"
    >
      <legend className="px-1 text-sm font-semibold">
        {t("msWeightSuggestion.title")}
      </legend>
      <p className="text-xs text-mute">{t("msWeightSuggestion.note")}</p>
      <p className="mono text-xs text-mute" data-testid="ms-weight-suggestion-version">
        {t("scopeMatch.version", { version: s.version })}
      </p>
      <div className="space-y-1">
        {row("enabled", t("msWeightSuggestion.enabled"))}
        {row("show_difference", t("msWeightSuggestion.show_difference"))}
        {row("warn_over_100", t("msWeightSuggestion.warn_over_100"))}
        {row("allow_apply", t("msWeightSuggestion.allow_apply"))}
      </div>
      <UnsavedGuard
        scope="settings"
        dirty={!!draft && changed}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate(
              { version: s.version, body: { ...cur, reason } },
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
      <button type="button"
        className="btn btn-accent"
        data-testid="ms-weight-suggestion-save"
        disabled={!draft || !changed}
        onClick={() => setOpen(true)}
      >
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="ms-weight-suggestion-dialog"
          title={t("msWeightSuggestion.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            save(reason, () => {
              toast(t("settings.audited"));
              setOpen(false);
            })
          }
        />
      )}
    </fieldset>
  );
}
