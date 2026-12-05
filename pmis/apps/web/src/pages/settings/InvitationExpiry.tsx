import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useInvitationExpiry,
  useSetInvitationExpiry,
} from "@/api/invitationExpiry";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

/**
 * Settings, Security, Invitation links (contract 0.15.5155): how many hours an invitation link works after it is sent (setting `invitations.expiry_hours`, a whole
 * number from 1 to 720, default 72). Own save, reason and audit row. A change applies to invitations sent from then on; an invitation already sent keeps its end time.
 * Only a System Admin, or a delegate of `admin.settings` edit, sees the data (the API answers 403 to anyone else).
 */
export function InvitationExpiry() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useInvitationExpiry();
  const set = useSetInvitationExpiry();
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError && (q.error as { status?: number }).status === 403)
    return (
      <section className="card p-4" data-testid="invitation-expiry-readonly">
        <p className="text-sm text-mute">{t("invitationExpiry.readonly")}</p>
      </section>
    );
  if (!q.data)
    return (
      <fieldset className="rounded-md border border-line p-3">
        <QueryFallback queries={[q]} testid="invitation-expiry-loading" />
      </fieldset>
    );
  const s = q.data;
  const text = draft ?? String(s.hours);
  const n = Number(text);
  const valid = text.trim() !== "" && Number.isInteger(n) && n >= 1 && n <= 720;
  const changed = valid && n !== s.hours;
  const save = (reason: string, done: (ok: boolean) => void) =>
    set.mutate(
      { version: s.version, body: { hours: n, reason } },
      {
        onSuccess: () => {
          setDraft(null);
          done(true);
        },
        onError: () => done(false),
      },
    );
  return (
    <fieldset
      className="space-y-2 rounded-md border border-line p-3"
      data-testid="invitation-expiry"
    >
      <legend className="px-1 text-sm font-semibold">
        {t("invitationExpiry.title")}
      </legend>
      <p className="text-xs text-mute">{t("invitationExpiry.note")}</p>
      <p className="mono text-xs text-mute" data-testid="invitation-expiry-version">
        {t("scopeMatch.version", { version: s.version })}
      </p>
      <label className="block text-sm">
        {t("invitationExpiry.hours")}
        <input
          type="number"
          min={1}
          max={720}
          step={1}
          className="input mt-1 w-32"
          data-testid="invitation-expiry-hours"
          value={text}
          onChange={(e) => setDraft(e.target.value)}
        />
      </label>
      {!valid && (
        <p className="text-xs text-danger" data-testid="invitation-expiry-invalid">
          {t("invitationExpiry.invalid")}
        </p>
      )}
      <UnsavedGuard
        scope="settings"
        dirty={draft !== null && changed}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) => save(reason, res))
        }
      />
      <button
        className="btn btn-accent"
        data-testid="invitation-expiry-save"
        disabled={!changed}
        onClick={() => setOpen(true)}
      >
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="invitation-expiry-dialog"
          title={t("invitationExpiry.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              { version: s.version, body: { hours: n, reason } },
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
