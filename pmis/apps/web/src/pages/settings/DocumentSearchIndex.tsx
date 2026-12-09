import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocumentSearchIndex, useSaveDocumentSearchOcrOptions, useSetDocumentSearchOcr, type DocumentSearchOcrOptions } from '@/api/documentSearchIndex';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const KEYS = ['indexed', 'pending', 'empty', 'unsupported', 'too_large', 'failed'] as const;

/**
 * Settings > Documents > Search index (item 12, contract 0.15.104). System Admin: how many files have searchable text. The text is
 * extracted in the background from clean-scan PDF and DOCX files. The OCR switch (0.15.892, off by default) also reads scanned
 * image files with OCR; turning it on or off is an audited change with a reason.
 */
export function DocumentSearchIndex() {
  const { t, i18n } = useTranslation();
  const q = useDocumentSearchIndex();
  if (!q.data) return <QueryFallback queries={[q]} />;
  const d = q.data;
  return (
    <div className="space-y-4" data-testid="settings-document-search-index">
      <div><h2 className="font-bold">{t('dsi.title')}</h2><p className="text-sm text-mute">{t('dsi.note')}</p></div>
      <dl className="grid max-w-xl grid-cols-2 gap-2">
        {KEYS.map((k) => (
          <div key={k} className="card p-3" data-testid={`dsi-${k}`}>
            <dt className="text-sm text-mute">{t(`dsi.${k}`)}</dt>
            <dd className="text-xl font-bold">{d[k]}</dd>
          </div>))}
      </dl>
      <p className="text-sm text-mute" data-testid="dsi-last">{d.last_extracted_at ? t('dsi.last', { at: new Date(d.last_extracted_at).toLocaleString(i18n.language) }) : t('dsi.never')}</p>
      <OcrCard enabled={d.ocr_enabled} version={d.ocr_version} done={d.ocr_done} pending={d.ocr_pending} options={d.ocr_options} />
    </div>
  );
}

/** 0.15.892: the OCR switch and its counts (off by default; the change is audited with a reason). */
function OcrCard({ enabled, version, done, pending, options }: { enabled: boolean; version: number; done: number; pending: number; options?: DocumentSearchOcrOptions }) {
  const { t } = useTranslation();
  const toast = useToast();
  const set = useSetDocumentSearchOcr();
  const save = useSaveDocumentSearchOcrOptions();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [langs, setLangs] = useState(options?.langs ?? 'eng+ara');
  const [pages, setPages] = useState(String(options?.max_pages ?? 20));
  const [mb, setMb] = useState(String(options?.max_mb ?? 15));
  const [batch, setBatch] = useState(String(options?.batch ?? 20));
  return (
    <section className="card max-w-xl space-y-2 p-4" data-testid="dsi-ocr-card">
      <h3 className="font-bold">{t('dsi.ocr_title')}</h3>
      <p className="text-sm text-mute">{t('dsi.ocr_note')}</p>
      <p className="text-sm" data-testid="dsi-ocr-state">{enabled ? t('dsi.ocr_on') : t('dsi.ocr_off')}</p>
      <dl className="grid grid-cols-2 gap-2">
        <div className="card p-3" data-testid="dsi-ocr-done">
          <dt className="text-sm text-mute">{t('dsi.ocr_done')}</dt>
          <dd className="text-xl font-bold">{done}</dd>
        </div>
        <div className="card p-3" data-testid="dsi-ocr-pending">
          <dt className="text-sm text-mute">{t('dsi.ocr_pending')}</dt>
          <dd className="text-xl font-bold">{pending}</dd>
        </div>
      </dl>
      <button className="btn" data-testid="dsi-ocr-change" onClick={() => setOpen(true)}>
        {enabled ? t('dsi.ocr_turn_off') : t('dsi.ocr_turn_on')}
      </button>
      {options && <p className="text-sm text-mute" data-testid="dsi-ocr-limits">{t('dsi.ocr_limits', { langs: options.langs, pages: options.max_pages, mb: options.max_mb, batch: options.batch })}</p>}
      <button className="btn" data-testid="dsi-ocr-edit" onClick={() => setEditing(true)}>{t('dsi.ocr_edit')}</button>
      {editing && (
        <FormDialog
          open
          onClose={() => setEditing(false)}
          testid="dsi-ocr-edit-dialog"
          title={t('dsi.ocr_edit')}
          busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) =>
            save.mutate(
              { version, body: { langs: langs.trim(), max_pages: Number(pages), max_mb: Number(mb), batch: Number(batch), reason } },
              { onSuccess: () => { toast(t('settings.audited')); setEditing(false); } },
            )
          }
        >
          <label className="block text-sm">{t('dsi.ocr_langs')}<input className="input" dir="ltr" data-testid="dsi-ocr-langs" value={langs} onChange={(e) => setLangs(e.target.value)} /></label>
          <label className="block text-sm">{t('dsi.ocr_pages')}<input className="input" type="number" min={1} max={100} data-testid="dsi-ocr-pages" value={pages} onChange={(e) => setPages(e.target.value)} /></label>
          <label className="block text-sm">{t('dsi.ocr_mb')}<input className="input" type="number" min={1} max={100} data-testid="dsi-ocr-mb" value={mb} onChange={(e) => setMb(e.target.value)} /></label>
          <label className="block text-sm">{t('dsi.ocr_batch')}<input className="input" type="number" min={1} max={20} data-testid="dsi-ocr-batch" value={batch} onChange={(e) => setBatch(e.target.value)} /></label>
        </FormDialog>
      )}
      {open && (
        <FormDialog
          open
          onClose={() => setOpen(false)}
          testid="dsi-ocr-dialog"
          title={t('dsi.ocr_title')}
          busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) =>
            set.mutate(
              { version, body: { enabled: !enabled, reason } },
              {
                onSuccess: () => {
                  toast(t('settings.audited'));
                  setOpen(false);
                },
              },
            )
          }
        />
      )}
    </section>
  );
}
