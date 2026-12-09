import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useSettingsTransferExport,
  useSettingsTransferImport,
  useSettingsTransferPreview,
  type SettingsBundle,
  type SettingsTransferDiff,
} from "@/api/settingsTransfer";
import { errText, FormDialog } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";

function downloadJson(name: string, data: unknown): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const SHORT = 80;
function short(v: unknown): string {
  if (v === undefined) return "";
  const s = JSON.stringify(v);
  return s.length > SHORT ? `${s.slice(0, SHORT)}…` : s;
}

/**
 * Settings, Data, Transfer (contract 0.15.2783, settings review item 24): the settings bundle between environments. Export downloads
 * every setting (the sign-in, MFA and Security-tab keys are never in the file). Import is a preview of the per-key diff first, then a
 * confirm and a reason; the database writes the changed and added keys with one audit row each. System Admin acting without delegation.
 */
export function SettingsTransfer() {
  const { t } = useTranslation();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const exp = useSettingsTransferExport();
  const prev = useSettingsTransferPreview();
  const imp = useSettingsTransferImport();
  const [bundle, setBundle] = useState<unknown>(null);
  const [bundleName, setBundleName] = useState("");
  const [readErr, setReadErr] = useState("");
  const [diff, setDiff] = useState<SettingsTransferDiff | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [open, setOpen] = useState(false);

  const onExport = () =>
    exp.mutate(undefined, {
      onSuccess: (b: SettingsBundle) => {
        downloadJson(`settings-bundle-${b.exported_at.slice(0, 10)}.json`, b);
        toast(t("settingsTransfer.exported", { count: b.settings.length }));
      },
    });

  const onFile = async (f: File | undefined) => {
    setDiff(null);
    setConfirm(false);
    setReadErr("");
    if (!f) return;
    try {
      setBundle(JSON.parse(await f.text()));
      setBundleName(f.name);
    } catch {
      setBundle(null);
      setReadErr(t("settingsTransfer.not_json"));
    }
  };

  const onPreview = () =>
    prev.mutate(
      { bundle },
      { onSuccess: (d) => setDiff(d) },
    );

  const counts = diff?.counts;
  const writable = (counts?.changed ?? 0) + (counts?.added ?? 0);
  const shown = (diff?.items ?? []).filter((x) => x.status !== "unchanged");

  return (
    <div className="space-y-4" data-testid="page-settings-transfer">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t("settingsTransfer.export_title")}</h2><p className="text-sm text-mute">{t("settingsTransfer.export_note")}</p></div>
        <div>
          <button type="button" className="btn btn-accent" data-testid="tr-export" disabled={exp.isPending} onClick={onExport}>{t("settingsTransfer.export_btn")}</button>
          {exp.isError && <p role="alert" className="mt-2 text-sm text-lateInk" data-testid="tr-export-error">{errText(exp.error, t)}</p>}
        </div>
      </section>

      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t("settingsTransfer.import_title")}</h2><p className="text-sm text-mute">{t("settingsTransfer.import_note")}</p></div>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={fileRef} type="file" accept="application/json,.json" className="text-sm" data-testid="tr-file" onChange={(e) => void onFile(e.target.files?.[0])} />
          <button type="button" className="btn" data-testid="tr-preview" disabled={!bundle || prev.isPending} onClick={onPreview}>{t("settingsTransfer.preview_btn")}</button>
        </div>
        {readErr && <p role="alert" className="text-sm text-lateInk" data-testid="tr-read-error">{readErr}</p>}
        {prev.isError && <p role="alert" className="text-sm text-lateInk" data-testid="tr-preview-error">{errText(prev.error, t)}</p>}
        {bundleName && <p className="text-xs text-mute" data-testid="tr-file-name" dir="ltr">{bundleName}</p>}

        {diff && counts && (
          <div className="space-y-3" data-testid="tr-diff">
            <p className="text-sm" data-testid="tr-counts">
              {t("settingsTransfer.counts", { changed: counts.changed, added: counts.added, unchanged: counts.unchanged, excluded: counts.excluded })}
            </p>
            {diff.signature && diff.signature !== "not_required" && (
              <p role={diff.signature === "valid" ? undefined : "alert"} className={`text-sm ${diff.signature === "valid" ? "text-mute" : "text-lateInk"}`} data-testid="tr-signature">
                {t(`settingsTransfer.sig_${diff.signature}`)}
              </p>
            )}
            {shown.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-start text-mute">
                    <th className="p-1 text-start">{t("settingsTransfer.col_key")}</th><th className="p-1 text-start">{t("settingsTransfer.col_status")}</th>
                    <th className="p-1 text-start">{t("settingsTransfer.col_before")}</th><th className="p-1 text-start">{t("settingsTransfer.col_after")}</th>
                  </tr></thead>
                  <tbody>
                    {shown.map((x) => (
                      <tr key={x.key} data-testid={`tr-row-${x.key}`}>
                        <td className="p-1 font-mono text-xs" dir="ltr">{x.key}</td>
                        <td className="p-1" data-testid={`tr-status-${x.key}`}>{t(`settingsTransfer.status_${x.status}`)}</td>
                        <td className="p-1 text-xs text-mute" dir="ltr"><bdi>{short("before" in x ? x.before : undefined)}</bdi></td>
                        <td className="p-1 text-xs" dir="ltr"><bdi>{short("after" in x ? x.after : undefined)}</bdi></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="tr-confirm" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
              {t("settingsTransfer.confirm_label")}
            </label>
            <div>
              <button type="button" className="btn btn-accent" data-testid="tr-import" disabled={!confirm || writable === 0 || imp.isPending || diff.signature === "invalid" || diff.signature === "unsigned"} onClick={() => setOpen(true)}>
                {t("settingsTransfer.import_btn", { count: writable })}
              </button>
            </div>
            {imp.isError && <p role="alert" className="text-sm text-lateInk" data-testid="tr-import-error">{errText(imp.error, t)}</p>}
          </div>
        )}
      </section>

      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="tr-dialog" title={t("settingsTransfer.import_title")} busy={imp.isPending}
          error={imp.isError ? errText(imp.error, t) : null}
          onSubmit={(reason) =>
            imp.mutate(
              { bundle, reason, confirm: true },
              {
                onSuccess: (d) => {
                  toast(t("settingsTransfer.imported", { count: d.applied ?? 0 }));
                  setOpen(false);
                  setDiff(d);
                  setConfirm(false);
                  setBundle(null);
                  setBundleName("");
                  if (fileRef.current) fileRef.current.value = "";
                },
              },
            )
          } />
      )}
    </div>
  );
}
