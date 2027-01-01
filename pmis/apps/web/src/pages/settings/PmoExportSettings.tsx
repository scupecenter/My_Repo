import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useClearPmoPdfEngine, usePmoExportSettings, useSavePmoExportSettings, useTestPmoPdfEngine, type PmoExportFormat } from "@/api/pmoExports";
import { usePmoSettings, useSavePmoSettings } from "@/api/pmoFoundation";
import { errText, FormDialog } from "@/components/FormDialog";
import { QueryFallback } from "@/components/States";
import { useToast } from "@/components/Toast";
import { UnsavedGuard } from "@/lib/unsavedGuard";
import { Select } from '@/components/ui/Select';

/** Settings, PMO, Export (contract 0.15.9643): the export section of the PMO settings document. */
function PmoSettingsExportSection() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePmoSettings();
  const save = useSavePmoSettings();
  const [draft, setDraft] = useState<{ default_format: "xlsx" | "csv"; notify_on_done: boolean; include_audit: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data)
    return (
      <section className="card p-4" data-testid="page-pmo-export-settings">
        <QueryFallback queries={[q]} testid="pmo-export-settings-loading" />
      </section>
    );
  const s = q.data;
  const row = draft ?? s.export;
  return (
    <section className="card space-y-4 p-4" data-testid="page-pmo-export-settings">
      <h2 className="font-bold">{t("pmo.export_title")}</h2>
      <label className="block text-sm font-semibold" htmlFor="pmo-export-format">
        {t("pmo.export_format")}
      </label>
      <Select
        id="pmo-export-format"
        data-testid="pmo-export-format"
        className="input"
        value={row.default_format}
        onChange={(e) => setDraft({ ...row, default_format: e.target.value as "xlsx" | "csv" })}
      >
        <option value="xlsx">xlsx</option>
        <option value="csv">csv</option>
      </Select>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="pmo-export-notify" checked={row.notify_on_done} onChange={(e) => setDraft({ ...row, notify_on_done: e.target.checked })} />
        {t("pmo.export_notify_on_done")}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="pmo-export-audit" checked={row.include_audit} onChange={(e) => setDraft({ ...row, include_audit: e.target.checked })} />
        {t("pmo.export_include_audit")}
      </label>
      <div>
        <button type="button" className="btn btn-accent" data-testid="pmo-export-save" onClick={() => setOpen(true)}>
          {t("common.save")}
        </button>
      </div>
      <UnsavedGuard scope="settings" dirty={draft !== null} needsReason label={t("ui.guard_settings")} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: s.version, body: { reason, export: row } }, { onSuccess: () => { toast(t("pmo.export_saved")); setOpen(false); setDraft(null); res(true); }, onError: () => res(false) }))} />
      <FormDialog
        open={open}
        onClose={() => setOpen(false)}
        title={t("pmo.export_title")}
        testid="pmo-export-save-dialog"
        busy={save.isPending}
        error={save.error ? errText(save.error, t) : null}
        onSubmit={(reason) =>
          save.mutate(
            { version: s.version, body: { reason, export: row } },
            { onSuccess: () => { toast(t("pmo.export_saved")); setOpen(false); setDraft(null); } },
          )
        }
      >
        <p className="text-sm">{t("pmo.save_confirm")}</p>
      </FormDialog>
    </section>
  );
}

interface Values {
  default_format: string;
  pdf_orientation: string;
  site_row_cap: number;
  bulk_max_sites: number;
  include_cover: boolean;
  notify_on_done: boolean;
  pdf_engine_enabled: boolean;
  pdf_chromium_path: string;
  pdf_no_sandbox: boolean;
}

/**
 * Complete settings screen (full-settings rule): every option is clear, simple and bilingual,
 * switches are off by default, and an admin only chooses, activates and adds data — no coding.
 * Saved through the carrier's own guarded door with a reason, If-Match version and audit.
 */
function PmoExportRulesSection() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePmoExportSettings();
  const save = useSavePmoExportSettings();
  const testEngine = useTestPmoPdfEngine();
  const clearEngine = useClearPmoPdfEngine();
  const [draft, setDraft] = useState<Values | null>(null);
  const [open, setOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="pmoExportSet-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="pmoExportSet-loading" />;
  const src = q.data as unknown as Record<string, unknown>;
  const loaded: Values = { default_format: (src.default_format as never) ?? 'pdf', pdf_orientation: (src.pdf_orientation as never) ?? 'portrait', site_row_cap: (src.site_row_cap as never) ?? 1500, bulk_max_sites: (src.bulk_max_sites as never) ?? 50, include_cover: (src.include_cover as never) ?? true, notify_on_done: (src.notify_on_done as never) ?? false, pdf_engine_enabled: (src.pdf_engine_enabled as never) ?? true, pdf_chromium_path: (src.pdf_chromium_path as never) ?? '', pdf_no_sandbox: (src.pdf_no_sandbox as never) ?? false };
  const v = draft ?? loaded;
  const set = (next: Values) => setDraft(next);
  const canEdit = q.data.can_edit !== false;
  return (
    <section className="card space-y-3 p-4" data-testid="page-pmoExportSet-settings">
      <div>
        <h2 className="font-bold">{t('pmoExportSet.title')}</h2>
        <p className="text-sm text-mute">{t('pmoExportSet.note')}</p>
        <p className="text-xs text-mute">{t('pmoExportSet.off_by_default')}</p>
      </div>
      <label className="block text-sm font-semibold">{t('pmoExportSet.default_format')}
        <Select className="input mt-1 w-56 font-normal" disabled={!canEdit} data-testid="pmoExportSet-default_format" value={v.default_format} onChange={(e) => set({ ...v, default_format: e.target.value })}><option value="pdf">{t('pmoExportSet.default_format_pdf')}</option><option value="xlsx">{t('pmoExportSet.default_format_xlsx')}</option><option value="docx">{t('pmoExportSet.default_format_docx')}</option><option value="png">{t('pmoExportSet.default_format_png')}</option></Select>
        <span className="block text-xs font-normal text-mute">{t('pmoExportSet.default_format_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoExportSet.pdf_orientation')}
        <Select className="input mt-1 w-56 font-normal" disabled={!canEdit} data-testid="pmoExportSet-pdf_orientation" value={v.pdf_orientation} onChange={(e) => set({ ...v, pdf_orientation: e.target.value })}><option value="portrait">{t('pmoExportSet.pdf_orientation_portrait')}</option><option value="landscape">{t('pmoExportSet.pdf_orientation_landscape')}</option></Select>
        <span className="block text-xs font-normal text-mute">{t('pmoExportSet.pdf_orientation_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoExportSet.site_row_cap')}
        <input type="number" min={100} max={5000} className="input mt-1 w-32 font-normal" disabled={!canEdit}
          data-testid="pmoExportSet-site_row_cap" value={v.site_row_cap} onChange={(e) => set({ ...v, site_row_cap: Number(e.target.value) })} />
        <span className="block text-xs font-normal text-mute">{t('pmoExportSet.site_row_cap_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoExportSet.bulk_max_sites')}
        <input type="number" min={1} max={200} className="input mt-1 w-32 font-normal" disabled={!canEdit}
          data-testid="pmoExportSet-bulk_max_sites" value={v.bulk_max_sites} onChange={(e) => set({ ...v, bulk_max_sites: Number(e.target.value) })} />
        <span className="block text-xs font-normal text-mute">{t('pmoExportSet.bulk_max_sites_hint')}</span>
      </label>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" disabled={!canEdit} data-testid="pmoExportSet-include_cover" checked={v.include_cover === true} onChange={(e) => set({ ...v, include_cover: e.target.checked })} />
        <span>{t('pmoExportSet.include_cover')}<span className="block text-xs font-normal text-mute">{t('pmoExportSet.include_cover_hint')}</span></span>
      </label>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" disabled={!canEdit} data-testid="pmoExportSet-notify_on_done" checked={v.notify_on_done === true} onChange={(e) => set({ ...v, notify_on_done: e.target.checked })} />
        <span>{t('pmoExportSet.notify_on_done')}<span className="block text-xs font-normal text-mute">{t('pmoExportSet.notify_on_done_hint')}</span></span>
      </label>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" disabled={!canEdit} data-testid="pmoExportSet-pdf_engine_enabled" checked={v.pdf_engine_enabled === true} onChange={(e) => set({ ...v, pdf_engine_enabled: e.target.checked })} />
        <span>{t('pmoExportSet.pdf_engine_enabled')}<span className="block text-xs font-normal text-mute">{t('pmoExportSet.pdf_engine_enabled_hint')}</span></span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoExportSet.pdf_chromium_path')}
        <input type="text" dir="ltr" className="input mt-1 w-96 max-w-full font-normal" disabled={!canEdit}
          data-testid="pmoExportSet-pdf_chromium_path" value={v.pdf_chromium_path} placeholder="/usr/bin/chromium" onChange={(e) => set({ ...v, pdf_chromium_path: e.target.value })} />
        <span className="block text-xs font-normal text-mute">{t('pmoExportSet.pdf_chromium_path_hint')}</span>
      </label>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" disabled={!canEdit} data-testid="pmoExportSet-pdf_no_sandbox" checked={v.pdf_no_sandbox === true} onChange={(e) => set({ ...v, pdf_no_sandbox: e.target.checked })} />
        <span>{t('pmoExportSet.pdf_no_sandbox')}<span className="block text-xs font-normal text-mute">{t('pmoExportSet.pdf_no_sandbox_hint')}</span></span>
      </label>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn" data-testid="pmoExportSet-pdf-test" disabled={testEngine.isPending}
            onClick={() => testEngine.mutate({ pdf_engine_enabled: v.pdf_engine_enabled, pdf_chromium_path: v.pdf_chromium_path || null, pdf_no_sandbox: v.pdf_no_sandbox })}>
            {t('pmoExportSet.pdf_test')}
          </button>
          <button type="button" className="btn" data-testid="pmoExportSet-pdf-clear" disabled={clearEngine.isPending} onClick={() => setClearOpen(true)}>
            {t('pmoExportSet.pdf_clear')}
          </button>
          {testEngine.data && (
            <span role="status" data-testid="pmoExportSet-pdf-test-result" className={testEngine.data.ok ? 'text-sm' : 'text-sm text-lateInk'}>
              {testEngine.data.ok ? t('pmoExportSet.pdf_test_ok', { bytes: testEngine.data.bytes ?? 0 }) : (testEngine.data.detail ?? t('pmoExportSet.pdf_test_failed'))}
            </span>
          )}
          {testEngine.isError && <span role="alert" className="text-sm text-lateInk">{errText(testEngine.error, t)}</span>}
        </div>
      )}
      {canEdit ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="pmoExportSet-save" disabled={!draft} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="pmoExportSet-discard" disabled={!draft} onClick={() => setDraft(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="pmoExportSet-readonly">{t('tstd.settings_read_only')}</p>}
      <UnsavedGuard scope="settings" dirty={draft !== null} needsReason label={t('ui.guard_settings')} onSave={(reason) => save.mutateAsync({ version: q.data.version ?? 0, body: { ...v, default_format: v.default_format as PmoExportFormat, pdf_orientation: v.pdf_orientation as 'portrait' | 'landscape', reason } }).then(() => { toast(t('settings.audited')); setDraft(null); return true; }).catch((err: unknown) => { console.warn('[pmo-export-save] failed:', err instanceof Error ? err.name : 'unknown'); return false; })} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="pmoExportSet-dialog" title={t('pmoExportSet.title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: q.data.version ?? 0, body: { ...v, default_format: v.default_format as PmoExportFormat, pdf_orientation: v.pdf_orientation as 'portrait' | 'landscape', reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />
      )}
      {clearOpen && (
        <FormDialog open onClose={() => setClearOpen(false)} testid="pmoExportSet-pdf-clear-dialog" title={t('pmoExportSet.pdf_clear')} busy={clearEngine.isPending}
          error={clearEngine.isError ? errText(clearEngine.error, t) : null}
          onSubmit={(reason) => clearEngine.mutate({ version: q.data.version ?? 0, reason }, { onSuccess: () => { toast(t('settings.audited')); setClearOpen(false); setDraft(null); } })}>
          <p className="text-sm">{t('pmoExportSet.pdf_clear_confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}

/**
 * Settings, PMO export: both sections live here — the export options of the PMO settings
 * document (contract 0.15.9643) and the PMO-10 export rules (migration 9630, setting
 * pmo_exports). Neither replaces the other.
 */
export function PmoExportSettings() {
  return (
    <div className="space-y-4">
      <PmoSettingsExportSection />
      <PmoExportRulesSection />
    </div>
  );
}
