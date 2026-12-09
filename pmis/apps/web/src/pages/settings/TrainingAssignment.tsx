import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSetTrainingAssignment, useTrainingAssignment } from "@/api/trainingAssignment";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { useToast } from "@/components/Toast";

interface Draft {
  warn: boolean;
  block: boolean;
  types: string[];
}

/**
 * Settings, Workflow, Training check (G-8, contract 0.15.2001): what happens when a task is handed to a person who has no valid record of a required training type
 * (Training and Competency register). A warning first (on by default); the full block is a switch that is OFF by default. Own save, reason and audit row. The check
 * itself is not changed here: it is the one that already runs on the lead hand-over and, with this setting, on the other assignment paths.
 */
export function TrainingAssignment() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useTrainingAssignment();
  const set = useSetTrainingAssignment();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="training-assignment-loading" />;
  const s = q.data;
  const cur: Draft = draft ?? { warn: s.warn, block: s.block, types: s.required_types };
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const changed = cur.warn !== s.warn || cur.block !== s.block || !same(cur.types, s.required_types);
  const toggle = (code: string) =>
    setDraft({ ...cur, types: cur.types.includes(code) ? cur.types.filter((c) => c !== code) : [...cur.types, code] });
  return (
    <section className="card space-y-3 p-4" data-testid="training-assignment">
      <h2 className="font-bold">{t("trainingAssignment.title")}</h2>
      <p className="text-sm text-mute">{t("trainingAssignment.note")}</p>
      <p className="mono text-xs text-mute" data-testid="training-assignment-version">
        {t("scopeMatch.version", { version: s.version })}
      </p>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="training-assignment-warn" checked={cur.warn} onChange={(e) => setDraft({ ...cur, warn: e.target.checked })} />
        {t("trainingAssignment.warn")}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="training-assignment-block" checked={cur.block} onChange={(e) => setDraft({ ...cur, block: e.target.checked })} />
        {t("trainingAssignment.block")}
      </label>
      <p className="text-xs text-mute">{t("trainingAssignment.block_note")}</p>
      <UnsavedGuard
        scope="settings"
        dirty={draft !== null && changed}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate(
              { version: s.version, body: { warn: cur.warn, block: cur.block, required_types: cur.types, reason } },
              { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) },
            ),
          )
        }
      />
      <fieldset className="space-y-1" data-testid="training-assignment-types">
        <legend className="text-sm font-semibold">{t("trainingAssignment.types")}</legend>
        {s.available_types.map((v) => (
          <label key={v.code} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`training-assignment-type-${v.code}`} checked={cur.types.includes(v.code)} onChange={() => toggle(v.code)} />
            {i18n.language === "ar" && v.label_ar ? v.label_ar : v.label_en}
          </label>
        ))}
      </fieldset>
      <button className="btn btn-accent" data-testid="training-assignment-save" disabled={draft === null || !changed} onClick={() => setOpen(true)}>
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="training-assignment-dialog"
          title={t("trainingAssignment.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              { version: s.version, body: { warn: cur.warn, block: cur.block, required_types: cur.types, reason } },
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
    </section>
  );
}
