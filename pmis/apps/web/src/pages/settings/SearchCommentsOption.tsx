import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useSearchComments, useSetSearchComments } from "@/api/searchComments";
import { errText, FormDialog } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";

/**
 * Settings, Documents, Search: include comments in the global search (contract 0.15.1445, ENG-3). Off by default. This switch is only the option; which comments a person finds
 * follows the rights they already have on the parent task or record. Own save, reason and audit row.
 */
export function SearchCommentsOption() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSearchComments();
  const set = useSetSearchComments();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return null;
  const s = q.data;
  const cur = draft ?? s.enabled;
  const changed = cur !== s.enabled;
  return (
    <div className="space-y-2 border-t border-line pt-4" data-testid="search-comments">
      <label className="flex items-start gap-2 text-sm" title={t("searchComments.hint")}>
        <input type="checkbox" className="mt-1" data-testid="search-comments-enabled" checked={cur} onChange={(e) => setDraft(e.target.checked)} />
        <span>
          <span className="font-semibold">{t("searchComments.title")}</span>
          <span className="block text-xs text-mute">{t("searchComments.note")}</span>
        </span>
      </label>
      <UnsavedGuard
        scope="settings"
        dirty={draft !== null && changed}
        needsReason
        label={t("ui.guard_settings")}
        onSave={(reason) =>
          new Promise<boolean>((res) =>
            set.mutate(
              { version: s.version, body: { enabled: cur, reason } },
              { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) },
            ),
          )
        }
      />
      <p className="mono text-xs text-mute" data-testid="search-comments-version">{t("scopeMatch.version", { version: s.version })}</p>
      <button className="btn btn-accent" data-testid="search-comments-save" disabled={!changed} onClick={() => setOpen(true)}>
        {t("scopeMatch.save")}
      </button>
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="search-comments-dialog"
          title={t("searchComments.title")}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              { version: s.version, body: { enabled: cur, reason } },
              { onSuccess: () => { toast(t("settings.audited")); setOpen(false); setDraft(null); } },
            )
          }
        />
      )}
    </div>
  );
}
