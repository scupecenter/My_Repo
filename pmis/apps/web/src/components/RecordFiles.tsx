import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FormDialog } from '@/components/FormDialog';
import { Download } from 'lucide-react';
import { downloadRecordFile, useRecordFiles, type FileOwnerKind, type RecordFile } from '@/api/recordFiles';
import type { ApiError } from '@/api/client';
import { useToast } from '@/components/Toast';
import { useDownloadGate } from '@/lib/downloadGate';
import { fmtDateTime } from '@/lib/time';

const size = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);

function Rows({ items, hidden, ownerId }: { items: RecordFile[]; hidden: number; ownerId: string }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const gate = useDownloadGate();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  return (
    <>
      <ul className="space-y-1">
        {items.map((f) => (
          <li key={`${f.source}-${f.id}`} className="flex flex-wrap items-center gap-x-3" data-testid={`record-file-${f.id}`}>
            <span className="font-semibold">{f.name}</span>
            <span className="text-mute">{t(`recordfiles.source_${f.source}`, { defaultValue: f.source })}</span>
            <span className="text-mute" dir="ltr">{size(f.size_bytes)}</span>
            <span className="text-mute">{fmtDateTime(f.uploaded_at, lang)}</span>
            <span className={`chip ${f.scan_status === 'infected' ? 'bg-state-locked-bg text-state-locked-fg' : ''}`} data-testid={`record-file-scan-${f.id}`}>{t(`recordfiles.scan_${f.scan_status}`)}</span>
            {f.scan_status !== 'infected' && (
              <button type="button" className="btn px-2 py-1" aria-label={t('recordfiles.download')} data-testid={`record-file-download-${f.id}`} disabled={gate.filesLocked} title={gate.note(gate.filesLocked)}
                onClick={() => void downloadRecordFile(f, ownerId).catch((e) => toast((e as ApiError).message, 'err'))}><Download size={14} /></button>
            )}
          </li>
        ))}
      </ul>
      {hidden > 0 && <p className="mt-1 text-mute" data-testid="record-files-hidden">{t('recordfiles.hidden', { count: hidden })}</p>}
    </>
  );
}

/** FR-5 step 2: the stored files of a record in one place, read from the file sources catalogue (FR-4). Read only: names, source, size, date and scan state. It
 *  opens and replaces nothing; each screen keeps its own download until the one pipeline lands (steps 3 and 4). Shown only when there is something to show. */
export function RecordFiles({ kind, id }: { kind: FileOwnerKind; id: string }) {
  const { t } = useTranslation();
  const q = useRecordFiles(kind, id);
  const items = q.data?.items ?? [];
  if (q.isError || (items.length === 0 && !(q.data?.hidden))) return null;
  return (
    <section aria-label={t('recordfiles.title')} data-testid={`record-files-${kind}`} className="my-3 space-y-2 text-sm">
      <h3 className="font-semibold">{t('recordfiles.title')}</h3>
      <Rows items={items} hidden={q.data?.hidden ?? 0} ownerId={id} />
    </section>
  );
}

function Body({ kind, id }: { kind: FileOwnerKind; id: string }) {
  const { t } = useTranslation();
  const q = useRecordFiles(kind, id);
  if (q.isLoading) return <p className="text-mute">{t('common.loading')}</p>;
  if (q.isError) return <p className="text-mute" data-testid="record-files-error">{t('recordfiles.error')}</p>;
  if (!q.data?.items.length && !q.data?.hidden) return <p className="text-mute" data-testid="record-files-empty">{t('recordfiles.empty')}</p>;
  return <div className="text-sm"><Rows items={q.data.items} hidden={q.data.hidden} ownerId={id} /></div>;
}

/** A "Files" button for a row of a list (snag, document): read only when opened, so a list does not fire one call per row. */
export function RecordFilesButton({ kind, id, testid }: { kind: FileOwnerKind; id: string; testid: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn" data-testid={testid} onClick={() => setOpen(true)}>{t('recordfiles.open')}</button>
      {open && (
        <FormDialog open wide withReason={false} title={t('recordfiles.title')} testid={`${testid}-dialog`} onClose={() => setOpen(false)} onSubmit={() => setOpen(false)} submitLabel={t('common.close')}>
          <Body kind={kind} id={id} />
        </FormDialog>
      )}
    </>
  );
}
