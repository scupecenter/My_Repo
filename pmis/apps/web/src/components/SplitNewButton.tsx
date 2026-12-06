import { Menu } from '@/components/ui';
import { ChevronDown, FilePlus2, Plus, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * The New button of a register page, split in two: the main part starts a blank record (as before); the arrow offers the second way in, importing rows
 * from the register's template. With no template for this register the second entry stays visible but off, and says why.
 */
export function SplitNewButton({ onNew, onImport, canImport, testid = 'register-new' }: { onNew: () => void; onImport: () => void; canImport: boolean; testid?: string }) {
  const { t } = useTranslation();
  return (
    <div className="inline-flex" data-testid={`${testid}-split`}>
      <button type="button" className="btn btn-primary rounded-e-none" data-testid={testid} onClick={onNew}><Plus size={16} />{t('registers.new')}</button>
      <Menu align="end" sideOffset={4} panelClass="card z-50 w-64 space-y-1 p-1" itemClass="flex w-full items-center gap-2 rounded px-2 py-2 text-start text-sm hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50" testid={`${testid}-menu`}
        trigger={<button type="button" className="btn btn-primary rounded-s-none border-s border-accentInk/30 px-2" data-testid={`${testid}-more`} aria-label={t('registers.new_more')}><ChevronDown size={16} aria-hidden /></button>}
        items={[
          { id: 'blank', testid: `${testid}-blank`, icon: <FilePlus2 size={16} aria-hidden />, label: t('registers.new_blank'), onSelect: onNew },
          { id: 'import', testid: `${testid}-import`, icon: <Upload size={16} aria-hidden />, label: t('registers.new_import'), disabled: !canImport, describedBy: canImport ? undefined : `${testid}-why`, onSelect: onImport },
          ...(canImport ? [] : [{ id: `${testid}-why`, testid: `${testid}-import-why`, text: t('registers.new_import_off'), textClass: 'px-2 pb-1 text-xs text-mute' }]),
        ]} />
    </div>
  );
}
