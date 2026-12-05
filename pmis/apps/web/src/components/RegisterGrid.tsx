import type { MouseEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { RegisterRecord } from '@/api/types';
import { EvidenceDot } from './EvidenceDot';
import { DataTable } from '@/components/DataTable';

export interface GridColumn { id: string; label: string }

/**
 * The Grid view of a register list (F16): the records the list already loaded, one row each, one column per shown field, in a table with a
 * sticky header and first column. It reads the same records as the Vertical list, so it adds no store and no request; a click or Enter opens
 * the record drawer like the list does. A cell that canEdit takes an inline editor on click (the save goes through the record update).
 */
export function RegisterGrid({ columns, rows, cell, onOpen, canEdit, editing, onStartEdit, renderEditor, testid = 'register-grid' }: {
  columns: GridColumn[];
  rows: RegisterRecord[];
  cell: (columnId: string, r: RegisterRecord) => ReactNode;
  onOpen: (id: string) => void;
  /** Inline edit: true when the cell takes an editor (the record allows edit and the field is a simple type). */
  canEdit?: (columnId: string, r: RegisterRecord) => boolean;
  editing?: { id: string; col: string } | null;
  onStartEdit?: (id: string, col: string) => void;
  renderEditor?: (columnId: string, r: RegisterRecord) => ReactNode;
  testid?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="card relative max-h-[calc(100vh-18rem)] min-h-40 overflow-auto" data-testid={testid}>
      <DataTable<{ r: RegisterRecord; idx: number }> className="w-full border-collapse text-sm" caption={t('viewMode.grid')} headClass="sticky top-0 z-10 bg-card" thClass="whitespace-nowrap border-b border-line px-2 py-2 font-semibold" tdClass=""
        rows={rows.map((r, idx) => ({ r, idx }))} rowKey={({ r }) => r.id} rowClass="cursor-pointer border-b border-line hover:bg-hover focus-visible:bg-hover" rowTestId={({ r }) => `reg-grid-row-${r.id}`} rowAttrs={({ r }) => ({ 'data-state': r.state })}
        rowProps={({ r }) => ({ tabIndex: 0, onKeyDown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onOpen(r.id); } } })} onRowClick={({ r }) => onOpen(r.id)}
        cols={[
          { id: '#', head: '#', th: 'text-end', thAttrs: { 'data-col': '#' }, td: 'px-2 py-2 text-end tabular-nums text-mute', tdAttrs: () => ({ 'data-testid': 'reg-grid-no' }), cell: ({ r, idx }) => <>{idx + 1}<EvidenceDot docs={r.docs} testid={`${testid}-dot-${r.id}`} /></> },
          ...columns.map((c, i) => ({
            id: c.id, head: c.label, th: `text-start ${i === 0 ? 'sticky start-0 bg-card' : ''}`, thAttrs: { 'data-col': c.id },
            td: ({ r }: { r: RegisterRecord; idx: number }) => { const on = editing?.id === r.id && editing.col === c.id; const editable = !!onStartEdit && !on && !!canEdit?.(c.id, r); return `min-w-0 px-2 py-2 align-middle ${i === 0 ? 'sticky start-0 bg-card' : ''} ${editable ? 'cursor-text' : ''}`; },
            tdAttrs: ({ r }: { r: RegisterRecord; idx: number }) => { const on = editing?.id === r.id && editing.col === c.id; const editable = !!onStartEdit && !on && !!canEdit?.(c.id, r); return { 'data-col': c.id, 'data-editable': editable ? 'true' : undefined, onClick: editable ? (e: MouseEvent<HTMLTableCellElement>) => { e.stopPropagation(); onStartEdit?.(r.id, c.id); } : undefined }; },
            cell: ({ r }: { r: RegisterRecord; idx: number }) => { const on = editing?.id === r.id && editing.col === c.id; return on && renderEditor ? renderEditor(c.id, r) : cell(c.id, r); },
          })),
        ]} />
    </div>
  );
}
