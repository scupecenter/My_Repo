import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocumentSearchIndex, useSetDocumentSearchOcr } from '@/api/documentSearchIndex';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { fmtDateTime } from '@/lib/time';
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
      <p className="text-sm text-mute" data-testid="dsi-last">{d.last_extracted_at ? t('dsi.last', { at: fmtDateTime(d.last_extracted_at, i18n.language) }) : t('dsi.never')}</p>
      <p className="text-sm text-mute" data-testid="dsi-last">{d.last_extracted_at ? t('dsi.last', { at: new Date(d.last_extracted_at).toLocaleString(i18n.language) }) : t('dsi.never')}</p>
      <OcrCard enabled={d.ocr_enabled} version={d.ocr_version} done={d.ocr_done} pending={d.ocr_pending} />
    </div>
  );
}

/** 0.15.892: the OCR switch and its counts (off by default; the change is audited with a reason). */
function OcrCard({ enabled, version, done, pending }: { enabled: boolean; version: number; done: number; pending: number }) {
  const { t } = useTranslation();
  const toast = useToast();
  const set = useSetDocumentSearchOcr();
  const [open, setOpen] = useState(false);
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
