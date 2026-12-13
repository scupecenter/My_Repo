import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePmoSettings, useSavePmoSettings, type PmoSettings } from "@/api/pmoFoundation";
import { errText, FormDialog } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";

/** The export dialog (contract 0.15.9643, item 1t): the export options of the PMO settings document. The file itself is produced by the export carrier; the dialog records what the file must contain. */
export function PmoExportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePmoSettings();
  const save = useSavePmoSettings();
  const s: PmoSettings | undefined = q.data;
  const [format, setFormat] = useState<"xlsx" | "csv">("xlsx");
  const [notify, setNotify] = useState(false);
  const [audit, setAudit] = useState(false);
  useEffect(() => {
    if (open && s) {
      setFormat(s.export.default_format);
      setNotify(s.export.notify_on_done);
      setAudit(s.export.include_audit);
    }
  }, [open, s]);
  const submit = (reason: string) => {
    if (!s) return;
    save.mutate(
      { version: s.version, body: { reason, export: { default_format: format, notify_on_done: notify, include_audit: audit } } },
      {
        onSuccess: () => {
          toast(t("pmo.export_saved"));
          onClose();
        },
      },
    );
  };
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={t("pmo.export_title")}
      testid="pmo-export-dialog"
      submitLabel={t("common.save")}
      busy={save.isPending}
      error={save.error ? errText(save.error, t) : null}
      onSubmit={submit}
    >
      <div className="space-y-3">
        <label className="block text-sm font-semibold" htmlFor="pmo-export-format">
          {t("pmo.export_format")}
        </label>
        <select id="pmo-export-format" data-testid="pmo-export-format" className="input" value={format} onChange={(e) => setFormat(e.target.value as "xlsx" | "csv")}>
          <option value="xlsx">xlsx</option>
          <option value="csv">csv</option>
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="pmo-export-notify" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
          {t("pmo.export_notify_on_done")}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="pmo-export-audit" checked={audit} onChange={(e) => setAudit(e.target.checked)} />
          {t("pmo.export_include_audit")}
        </label>
      </div>
    </FormDialog>
  );
}
