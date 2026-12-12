import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '@/api/client';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

interface Values {
  default_format: string;
  pdf_orientation: string;
  site_row_cap: number;
  bulk_max_sites: number;
  include_cover: boolean;
  notify_on_done: boolean;
}
interface Doc { version?: number; can_edit?: boolean; settings?: Record<string, unknown>; [k: string]: unknown }

/**
 * Complete settings screen (full-settings rule): every option is clear, simple and bilingual,
 * switches are off by default, and an admin only chooses, activates and adds data — no coding.
 * Saved through the carrier's own guarded door with a reason, If-Match version and audit.
 */
export function PmoExportSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['pmoExportSet-settings'], queryFn: () => api.get<Doc>('/settings/pmo-exports') });
  const save = useMutation<Doc, ApiError, { version: number; reason: string; v: Values }>({
    mutationFn: ({ version, reason, v }) => api.put('/settings/pmo-exports', { version, body: { ...v, reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['pmoExportSet-settings'] }),
  });
  const [draft, setDraft] = useState<Values | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="pmoExportSet-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="pmoExportSet-loading" />;
  const src = q.data as unknown as Record<string, unknown>;
  const loaded: Values = { default_format: (src.default_format as never) ?? 'pdf', pdf_orientation: (src.pdf_orientation as never) ?? 'portrait', site_row_cap: (src.site_row_cap as never) ?? 1500, bulk_max_sites: (src.bulk_max_sites as never) ?? 50, include_cover: (src.include_cover as never) ?? false, notify_on_done: (src.notify_on_done as never) ?? false };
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
        <select className="input mt-1 w-56 font-normal" disabled={!canEdit} data-testid="pmoExportSet-default_format" value={v.default_format} onChange={(e) => set({ ...v, default_format: e.target.value })}><option value="pdf">{t('pmoExportSet.default_format_pdf')}</option><option value="xlsx">{t('pmoExportSet.default_format_xlsx')}</option><option value="docx">{t('pmoExportSet.default_format_docx')}</option><option value="png">{t('pmoExportSet.default_format_png')}</option></select>
        <span className="block text-xs font-normal text-mute">{t('pmoExportSet.default_format_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoExportSet.pdf_orientation')}
        <select className="input mt-1 w-56 font-normal" disabled={!canEdit} data-testid="pmoExportSet-pdf_orientation" value={v.pdf_orientation} onChange={(e) => set({ ...v, pdf_orientation: e.target.value })}><option value="portrait">{t('pmoExportSet.pdf_orientation_portrait')}</option><option value="landscape">{t('pmoExportSet.pdf_orientation_landscape')}</option></select>
        <span className="block text-xs font-normal text-mute">{t('pmoExportSet.pdf_orientation_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoExportSet.site_row_cap')}
        <input type="number" min={100} max={20000} className="input mt-1 w-32 font-normal" disabled={!canEdit}
          data-testid="pmoExportSet-site_row_cap" value={v.site_row_cap} onChange={(e) => set({ ...v, site_row_cap: Number(e.target.value) })} />
        <span className="block text-xs font-normal text-mute">{t('pmoExportSet.site_row_cap_hint')}</span>
      </label>
      <label className="block text-sm font-semibold">{t('pmoExportSet.bulk_max_sites')}
        <input type="number" min={1} max={500} className="input mt-1 w-32 font-normal" disabled={!canEdit}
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
      {canEdit ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="pmoExportSet-save" disabled={!draft} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="pmoExportSet-discard" disabled={!draft} onClick={() => setDraft(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="pmoExportSet-readonly">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="pmoExportSet-dialog" title={t('pmoExportSet.title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: q.data.version ?? 0, reason, v }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
