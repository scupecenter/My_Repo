import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSaveStateKindColours, useStateKindColours } from "@/api/settings";
import { errText, FormDialog } from "@/components/FormDialog";
import { StateChip } from "@/components/StateChip";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { STATE_KINDS, type StateKind } from "@/lib/stateKinds";
import { UnsavedGuard } from "@/lib/unsavedGuard";

const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * FR-4 step 3b (0.15.1384): the global colour override of each of the seven state kinds, one Settings table.
 * An empty field keeps the shared default. The setting is `state_kinds.colours`; this card has its own save,
 * reason and audit row, and the colours apply to every state chip from the next render (the CSS variable pair of the kind).
 */
export function StateKindColoursCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useStateKindColours();
  const set = useSaveStateKindColours();
  const [draft, setDraft] = useState<Record<StateKind, string> | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="kind-colours-loading" />
      </fieldset>
    );
  const s = q.data;
  const cur = draft ?? (Object.fromEntries(STATE_KINDS.map((k) => [k, s.colours[k] ?? ""])) as Record<StateKind, string>);
  const invalid = STATE_KINDS.filter((k) => cur[k] !== "" && !HEX.test(cur[k]));
  const changed = STATE_KINDS.some((k) => (cur[k] || null) !== (s.colours[k] ?? null));
  const body = (reason: string) => ({
    version: s.version,
    body: { colours: Object.fromEntries(STATE_KINDS.map((k) => [k, cur[k] || null])), reason },
  });
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="kind-colours">
      <legend className="px-1 text-sm font-semibold">{t("kindColours.title")}</legend>
      <p className="text-xs text-mute">{t("kindColours.note")}</p>
      <p className="mono text-xs text-mute" data-testid="kind-colours-version">
        {t("scopeMatch.version", { version: s.version })}
      </p>
      <div className="flex flex-wrap items-end gap-4">
        {STATE_KINDS.map((k) => (
          <label key={k} className="block text-sm" data-testid={`kind-colours-row-${k}`}>
            <StateChip kind={k} label={t(`lists.kind_${k}`)} colour={cur[k] || null} />
            <input
              className="input mt-1 w-28"
              data-testid={`kind-colours-in-${k}`}
              placeholder={t("kindColours.default")}
              maxLength={7}
              value={cur[k]}
              onChange={(e) => setDraft({ ...cur, [k]: e.target.value })}
            />
          </label>
        ))}
      </div>
      {invalid.length > 0 && (
        <p className="text-sm text-lateInk" data-testid="kind-colours-invalid">
          {t("kindColours.invalid", { kinds: invalid.map((k) => t(`lists.kind_${k}`)).join(", ") })}
        </p>
      )}
      <UnsavedGuard
        scope="settings"
        dirty={!!draft && changed && invalid.length === 0}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate(body(reason), {
              onSuccess: () => {
                setDraft(null);
                res(true);
              },
              onError: () => res(false),
            }),
          )
        }
      />
      <button
        className="btn btn-accent"
        data-testid="kind-colours-save"
        disabled={!draft || !changed || invalid.length > 0}
        onClick={() => setOpen(true)}
      >
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          withReason
          onClose={() => setOpen(false)}
          testid="kind-colours-dialog"
          title={t("kindColours.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(body(reason), {
              onSuccess: () => {
                toast(t("settings.audited"));
                setOpen(false);
                setDraft(null);
              },
            })
          }
        />
      )}
    </fieldset>
  );
}
