import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocumentSearchIndex, useSaveDocumentOcr, type DocumentOcrSettings } from '@/api/documentSearchIndex';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const KEYS = ['indexed', 'pending', 'empty', 'unsupported', 'too_large', 'failed'] as const;
const OCR_KEYS = ['ocr', 'ocr_pending', 'ocr_none'] as const;

/** Settings > Documents > Search index > OCR (migration 5068, the union of ENG-14 and N-090): the switch and the limits of the OCR of scanned documents. Off by default. */
function OcrCard({ s }: { s: DocumentOcrSettings }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveDocumentOcr();
  const [open, setOpen] = useState<'toggle' | 'limits' | null>(null);
  const [langs, setLangs] = useState(s.langs);
  const [pages, setPages] = useState(String(s.max_pages));
  const [mb, setMb] = useState(String(s.max_mb));
  const [batch, setBatch] = useState(String(s.batch));
  const done = { onSuccess: () => { toast(t('settings.audited')); setOpen(null); } };
  return (
    <section className="card space-y-2 p-4" data-testid="ocr-card">
      <h3 className="font-bold">{t('dsi.ocr_title')}</h3>
      <p className="text-sm text-mute">{t('dsi.ocr_note')}</p>
      <p className="text-sm" data-testid="ocr-state">{s.enabled ? t('dsi.ocr_on') : t('dsi.ocr_off')}</p>
      <p className="text-sm text-mute" data-testid="ocr-limits">{t('dsi.ocr_limits', { langs: s.langs, pages: s.max_pages, mb: s.max_mb, batch: s.batch })}</p>
      <div className="flex gap-2">
        <button className="btn" data-testid="ocr-toggle" onClick={() => setOpen('toggle')}>{s.enabled ? t('dsi.ocr_turn_off') : t('dsi.ocr_turn_on')}</button>
        <button className="btn" data-testid="ocr-edit" onClick={() => setOpen('limits')}>{t('dsi.ocr_edit')}</button>
      </div>
      {open === 'toggle' && (
        <FormDialog open onClose={() => setOpen(null)} testid="ocr-toggle-dialog" title={t('dsi.ocr_title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { enabled: !s.enabled, reason } }, done)} />
      )}
      {open === 'limits' && (
        <FormDialog open onClose={() => setOpen(null)} testid="ocr-edit-dialog" title={t('dsi.ocr_edit')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, body: { langs, max_pages: Number(pages), max_mb: Number(mb), batch: Number(batch), reason } }, done)}>
          <label className="block text-sm">{t('dsi.ocr_langs')}<input className="input" dir="ltr" data-testid="ocr-langs" value={langs} onChange={(e) => setLangs(e.target.value)} /></label>
          <label className="block text-sm">{t('dsi.ocr_pages')}<input className="input" type="number" min={1} max={100} data-testid="ocr-pages" value={pages} onChange={(e) => setPages(e.target.value)} /></label>
          <label className="block text-sm">{t('dsi.ocr_mb')}<input className="input" type="number" min={1} max={100} data-testid="ocr-mb" value={mb} onChange={(e) => setMb(e.target.value)} /></label>
          <label className="block text-sm">{t('dsi.ocr_batch')}<input className="input" type="number" min={1} max={20} data-testid="ocr-batch" value={batch} onChange={(e) => setBatch(e.target.value)} /></label>
        </FormDialog>
      )}
    </section>
  );
}

/**
 * Settings > Documents > Search index (item 12, contract 0.15.104). System Admin: how many files have searchable text. The text is
 * extracted in the background from clean-scan PDF and DOCX files; nothing here changes a file. Migration 5068 (the union of ENG-14
 * and N-090) adds the OCR counts and the OCR settings below: off by default, and every change is audited with a reason.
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
        {OCR_KEYS.map((k) => (
          <div key={k} className="card p-3" data-testid={`dsi-${k}`}>
            <dt className="text-sm text-mute">{t(`dsi.${k}`)}</dt>
            <dd className="text-xl font-bold">{d[k]}</dd>
          </div>))}
      </dl>
      <p className="text-sm text-mute" data-testid="dsi-last">{d.last_extracted_at ? t('dsi.last', { at: new Date(d.last_extracted_at).toLocaleString(i18n.language) }) : t('dsi.never')}</p>
      <OcrCard key={d.ocr_settings.version} s={d.ocr_settings} />
    </div>
  );
}
