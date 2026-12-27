import * as Dialog from "@radix-ui/react-dialog";
import { Download } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "@/api/client";
import { usePmoSettings, useSavePmoSettings, type PmoSettings } from "@/api/pmoFoundation";
import { downloadPmoExport, usePmoExports, useStartBulkExport, usePmoExportSettings, useStartSitePackage, type PmoExportFormat, type PmoExportJob } from "@/api/pmoExports";
import { errText, FormDialog } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";
import { Select } from '@/components/ui/Select';

/** The export dialog (contract 0.15.9643, item 1t): the export options of the PMO settings document. The file itself is produced by the export carrier; the dialog records what the file must contain. */
function PmoExportOptionsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePmoSettings();
  const save = useSavePmoSettings();
  const s: PmoSettings | undefined = q.data;
  const [draft, setDraft] = useState<{ default_format: "xlsx" | "csv"; notify_on_done: boolean; include_audit: boolean } | null>(null);
  const row = draft ?? s?.export ?? { default_format: "xlsx" as const, notify_on_done: false, include_audit: false };
  const format = row.default_format;
  const notify = row.notify_on_done;
  const audit = row.include_audit;
  const submit = (reason: string) => {
    if (!s) return;
    save.mutate(
      { version: s.version, body: { reason, export: { default_format: format, notify_on_done: notify, include_audit: audit } } },
      {
        onSuccess: () => {
          toast(t("pmo.export_saved"));
          setDraft(null);
          onClose();
        },
      },
    );
  };
  return (
    <FormDialog
      open={open}
      onClose={() => { setDraft(null); onClose(); }}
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
        <Select id="pmo-export-format" data-testid="pmo-export-format" className="input" value={format} onChange={(e) => setDraft({ ...row, default_format: e.target.value as "xlsx" | "csv" })}>
          <option value="xlsx">xlsx</option>
          <option value="csv">csv</option>
        </Select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="pmo-export-notify" checked={notify} onChange={(e) => setDraft({ ...row, notify_on_done: e.target.checked })} />
          {t("pmo.export_notify_on_done")}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="pmo-export-audit" checked={audit} onChange={(e) => setDraft({ ...row, include_audit: e.target.checked })} />
          {t("pmo.export_include_audit")}
        </label>
      </div>
    </FormDialog>
  );
}

const FORMATS: PmoExportFormat[] = ['pdf', 'xlsx', 'docx', 'png'];

/**
 * The PMO export dialog: one site package for one site, or one zip of packages for several sites (bulk export). The file holds the
 * site's records in the chosen format — pdf, spreadsheet, Word or picture — with the same scope, permissions and filters the reports
 * apply. The dialog is opened from the PMO dashboard (PMO-01): it takes the sites the dashboard has selected.
 */
function PmoSitePackageDialog({ open, sites, onClose }: { open: boolean; sites: { id: string; code: string }[]; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [format, setFormat] = useState<PmoExportFormat>('pdf');
  const touched = useRef(false);
  const settings = usePmoExportSettings();
  // The dialog opens on the Settings > PMO exports default format, until the caller picks another one.
  useEffect(() => {
    if (open && !touched.current && settings.data?.default_format) setFormat(settings.data.default_format);
  }, [open, settings.data?.default_format]);
  const [started, setStarted] = useState<PmoExportJob | null>(null);
  const list = usePmoExports(open);
  const startOne = useStartSitePackage();
  const startBulk = useStartBulkExport();
  const bulk = sites.length > 1;
  const job: PmoExportJob | undefined = started ? (list.data ?? []).find((j) => j.id === started.id) ?? started : undefined;
  const busy = startOne.isPending || startBulk.isPending;
  const go = () => {
    const onError = (e: unknown) => toast(e instanceof ApiError && e.status === 422 ? t('pmoExports.invalid') : errText(e, t), 'err');
    if (bulk) {
      startBulk.mutate({ site_ids: sites.map((s) => s.id), format }, { onSuccess: (j) => { setStarted(j); toast(t('pmoExports.started')); }, onError });
    } else if (sites[0]) {
      startOne.mutate({ site_id: sites[0].id, format }, { onSuccess: (j) => { setStarted(j); toast(t('pmoExports.started')); }, onError });
    }
  };
  const dl = () => {
    if (!job) return;
    downloadPmoExport(job.id).catch((x) => toast(x instanceof ApiError && x.code === 'export_expired' ? t('errors.export_expired') : t('errors.generic'), 'err'));
  };
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] bg-scrim/60" />
        <Dialog.Content data-testid="pmo-export-dialog" className="card fixed inset-x-0 top-[5vh] z-[70] mx-auto max-h-[90vh] w-[min(640px,94vw)] space-y-3 overflow-y-auto p-5">
          <Dialog.Title className="text-lg font-bold">{t('pmoExports.title')}</Dialog.Title>
          <Dialog.Description className="text-sm text-mute">{bulk ? t('pmoExports.body_bulk', { count: sites.length }) : t('pmoExports.body', { site: sites[0]?.code ?? '' })}</Dialog.Description>
          <div role="radiogroup" aria-label={t('pmoExports.format')} className="flex flex-wrap gap-3 text-sm">
            {FORMATS.map((f) => (
              <label key={f} className="flex items-center gap-2">
                <input type="radio" name="pmo-export-format" data-testid={`pmo-export-format-${f}`} checked={format === f} onChange={() => { touched.current = true; setFormat(f); }} />
                {t(`pmoExports.format_${f}`)}
              </label>
            ))}
          </div>
          <p className="text-sm text-mute">{t('pmoExports.note')}</p>
          {!job && (
            <div className="flex gap-2">
              <button type="button" className="btn" data-testid="pmo-export-start" disabled={busy || sites.length === 0} onClick={go}>{t('pmoExports.start')}</button>
              <button type="button" className="btn btn-ghost" data-testid="pmo-export-cancel" onClick={onClose}>{t('pmoExports.cancel')}</button>
            </div>
          )}
          {job && (
            <div className="space-y-2" data-testid="pmo-export-job">
              <p className="text-sm" data-testid="pmo-export-status">{t('pmoExports.status', { status: t(`pmoExports.status_${job.status}`) })}</p>
              {job.status === 'done' && (
                <button type="button" className="btn" data-testid="pmo-export-download" onClick={dl}><Download className="me-1 inline h-4 w-4" />{t('pmoExports.download')}</button>
              )}
              {job.status === 'failed' && <p className="text-sm text-lateInk" data-testid="pmo-export-error">{job.error ?? t('errors.generic')}</p>}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * One export dialog, two modes: with sites selected it builds the site package / bulk zip
 * (PMO-10); without sites it records the export options of the PMO settings document
 * (contract 0.15.9643). Neither mode replaces the other.
 */
export function PmoExportDialog({ open, sites, onClose }: { open: boolean; sites?: { id: string; code: string }[]; onClose: () => void }) {
  // Keyed by open state and selection: a new selection or a reopen remounts
  // the dialog, so no stale job survives and the format falls back to the
  // settings default until the caller picks again.
  if (sites && sites.length > 0) return <PmoSitePackageDialog key={`${open ? 'open' : 'closed'}:${sites.map((s) => s.id).join(',')}`} open={open} sites={sites} onClose={onClose} />;
  return <PmoExportOptionsDialog open={open} onClose={onClose} />;
}
