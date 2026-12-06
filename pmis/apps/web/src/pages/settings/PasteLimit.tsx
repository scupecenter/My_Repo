import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useSetPasteLimit,
  usePasteLimit,
} from "@/api/pasteLimit";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";


/** Settings, Screens, Interface, paste limit (R3-4): the most cells one table paste or fill may write (setting `ui.paste_max_cells`, 50 to 5000, default 500). Own save, reason and audit row. */
export function PasteLimit() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePasteLimit();
  const set = useSetPasteLimit();
  const [draft, setDraft] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="paste-limit-loading" />
      </fieldset>
    );
  const s = q.data;
  const cur = draft ?? s.max_cells;
  const changed = cur !== s.max_cells;
  return (
    <fieldset
      className="space-y-2 rounded-md border border-line p-3"
      data-testid="paste-limit"
    >
      <legend className="px-1 text-sm font-semibold">
        {t("pasteLimit.title")}
      </legend>
      <p className="text-xs text-mute">{t("pasteLimit.note")}</p>
      <p className="mono text-xs text-mute" data-testid="paste-limit-version">
        {t("scopeMatch.version", { version: s.version })}
      </p>
      <label className="block text-sm">
        {t("pasteLimit.max_cells")}
        <input type="number" min={50} max={5000} step={1} className="input mt-1 w-48" data-testid="paste-limit-max" value={cur} onChange={(e) => setDraft(e.target.value === "" ? 0 : Number(e.target.value))} />
      </label>
      <UnsavedGuard
        scope="settings"
        dirty={draft !== null && changed}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate(
              { version: s.version, body: { max_cells: cur, reason } },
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
        data-testid="paste-limit-save"
        disabled={draft === null || !changed || cur < 50 || cur > 5000}
        onClick={() => setOpen(true)}
      >
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="paste-limit-dialog"
          title={t("pasteLimit.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              { version: s.version, body: { max_cells: cur, reason } },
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
