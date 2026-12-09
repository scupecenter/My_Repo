import { Download } from 'lucide-react';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { ExportViewButton, SitePackButton } from '@/components/ExportDialog';
import { HistoryDialog } from '@/components/HistoryDialog';
import { RecordDocuments } from '@/components/RecordDocuments';
import { SiteDocuments } from '@/components/SiteDocuments';
import { SiteLinkedRecords } from '@/components/SiteLinkedRecords';
import { ExportCsvButton } from '@/components/TableStandard';
import type { RegisterRecord } from '@/api/types';

/**
 * FINAL-U3: the one shared record tools set — one Export button and options, one History panel, one Documents panel and one
 * Linked-records panel — rendered by every page with its own target, so the wording, options and behavior are identical everywhere.
 * Each piece delegates to the existing mechanism (the exports service, the audit history, the document slots, the site-linked read);
 * nothing here is a parallel implementation. Batch 1 wires the site page, the sites list, the register record drawer and the two
 * history dialogs; later batches extend the targets (record-level linked records once FR-2's read lands) and the remaining pages.
 */

type ViewOption = ComponentProps<typeof ExportViewButton>;
type CsvOption = ComponentProps<typeof ExportCsvButton>;
type PackOption = ComponentProps<typeof SitePackButton>;

/** A page-specific export that is not a view export, a CSV or a site pack (for example the security-log download). */
export type ExportExtraItem = { testid: string; label: string; onSelect: () => void; pending?: boolean; disabled?: boolean };

/** The one Export button. A single applicable option renders that option's button unchanged; more than one opens this one menu. */
export function ExportMenu({ testid, view, csv, sitePack, extra }: { testid: string; view?: ViewOption; csv?: CsvOption; sitePack?: PackOption; extra?: ExportExtraItem[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const many = [view, csv, sitePack, sitePack, ...(extra ?? [])].filter(Boolean).length > 1;
  const cls = many ? 'btn w-full justify-start' : 'btn';
  const options = [
    view ? <ExportViewButton key="view" {...view} className={cls} /> : null,
    csv ? <ExportCsvButton key="csv" {...csv} className={cls} label={many ? t('tstd.export_view') : csv.label} /> : null,
    sitePack ? <SitePackButton key="pack" {...sitePack} className={cls} /> : null,
    sitePack ? <SitePackButton key="pack-pdf" {...sitePack} testid={`${sitePack.testid}-pdf`} format="pdf" className={cls} /> : null,
    ...(extra ?? []).map((x) => (
      <button key={x.testid} type="button" className={cls} data-testid={x.testid} disabled={x.disabled || x.pending} onClick={x.onSelect}><Download size={16} />{x.label}</button>
    )),
  ].filter(Boolean);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  if (options.length === 1) return options[0];
  return (
    <div className="relative" ref={ref}>
      <button type="button" className="btn" data-testid={testid} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Download size={16} />{t('export.open')}
      </button>
      {open && (
        <div role="menu" data-testid={`${testid}-menu`} className="card absolute end-0 z-40 mt-1 flex min-w-56 flex-col gap-1 p-2" onClick={() => setOpen(false)}>
          {options}
        </div>
      )}
    </div>
  );
}

/** The one History panel: who changed which field from what to what, newest first, with Restore going through the normal writer. */
export const HistoryPanel = HistoryDialog;

export type DocumentsTarget = { kind: 'record'; record: RegisterRecord } | { kind: 'site'; siteId: string; stages: ComponentProps<typeof SiteDocuments>['stages'] };

/** The one Documents panel: the target's own slots with the same upload, versions, withdraw, download and audit everywhere. */
export function DocumentsPanel({ target, highlightId }: { target: DocumentsTarget; highlightId?: string | null }) {
  if (target.kind === 'record') return <RecordDocuments record={target.record} />;
  return <SiteDocuments siteId={target.siteId} stages={target.stages} highlightId={highlightId} />;
}

export type LinkedRecordsTarget = { kind: 'site'; siteId: string };

/** The one Linked-records panel: the records at the target and the records they point to through the declared links, read only. */
export function LinkedRecordsPanel({ target }: { target: LinkedRecordsTarget }) {
  if (target.kind === 'site') return <SiteLinkedRecords siteId={target.siteId} />;
  return null;
}
