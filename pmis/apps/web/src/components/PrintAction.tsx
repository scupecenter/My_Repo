import { Printer } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useUiFeatures } from '@/api/uiFeatures';
import { useDownloadGate } from '@/lib/downloadGate';
import { printPage } from '@/lib/printPage';
import { MoreMenu, type MoreItem } from './PageHeader';
import { Tip } from './Tip';

/**
 * Print or save as PDF (review backlog E15). One hook for every screen: `view(title, filters)` is a More-menu item that prints the live list view, `run` prints now.
 * The orientation, the printed-by line and the foot note come from Settings > Screens > Interface > Print. The browser builds the file, so the admin "disable export"
 * lock disables it with the reason, like every other file built on screen.
 */
export function usePrintAction() {
  const { t, i18n } = useTranslation();
  const cfg = useUiFeatures().print;
  const gate = useDownloadGate();
  const me = useMe(true).data?.user;
  const ar = i18n.language === 'ar';
  const base = () => ({
    product: t('app.name'),
    filtersLabel: t('print.filters'),
    footer: (ar ? cfg.footer_note_ar : cfg.footer_note_en) || undefined,
    printedBy: cfg.show_printed_by ? t('print.printed_by', { name: me?.display_name ?? '', when: new Date().toLocaleString(ar ? 'ar' : 'en-GB') }) : null,
  });
  const run = (title: string, filters?: string[]) => printPage({ ...base(), title, filters, orientation: cfg.orientation_views as 'landscape' | 'portrait' });
  const record = (title: string, el: HTMLElement | null) => { if (el) printPage({ ...base(), title, record: el, orientation: cfg.orientation_records as 'landscape' | 'portrait' }); };
  const view = (title: string, filters?: string[]): MoreItem => ({
    id: 'print-view', label: t('print.menu_view'), icon: <Printer size={16} aria-hidden />, testid: 'print-view', disabled: gate.exportLocked, onSelect: () => run(title, filters),
  });
  return { run, record, view, locked: gate.exportLocked, note: gate.note(gate.exportLocked) };
}

/** The icon button of one record: prints the record inside `children` alone. Tip and aria-label name it; disabled with the reason while export is locked. */
export function PrintRecord({ title, children, testid = 'print-record' }: { title: string; children: ReactNode; testid?: string }) {
  const { t } = useTranslation();
  const p = usePrintAction();
  const ref = useRef<HTMLDivElement>(null);
  const label = t('print.menu_record');
  return (
    <div>
      <div className="mb-2 flex justify-end print:hidden">
        <Tip text={p.locked ? p.note : t('print.hint')}>
          <button type="button" className="btn min-h-8 min-w-8 px-2" data-testid={testid} aria-label={label} disabled={p.locked} onClick={() => p.record(title, ref.current)}><Printer size={16} aria-hidden /></button>
        </Tip>
      </div>
      <div ref={ref} data-print-record="1">{children}</div>
    </div>
  );
}

/** R3-15: the More menu with the one Print / Save as PDF item, for a list page that has no PageHeader (its own heading or a tab of a bigger page). */
export function PrintViewButton({ title, filters }: { title: string; filters?: string[] }) {
  const p = usePrintAction();
  return <div className="mb-2 flex justify-end print:hidden"><MoreMenu items={[p.view(title, filters)]} /></div>;
}
