import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { RegisterRecord } from '@/api/types';
import { EvidenceDot } from './EvidenceDot';
import { StandardTable } from './StandardTable';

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
  const rowsIdx = new Map(rows.map((r, i) => [r.id, i + 1]));
  return (
    <StandardTable<RegisterRecord> screen="register-grid" testid={testid} ariaLabel={t('viewMode.grid')} search={false} export={false} exportName="register-grid" noun="items"
      cols={[
        { id: 'rowno', label: '#', w: 70, text: (r) => String(rowsIdx.get(r.id) ?? ''), cell: (r) => (
          <span data-testid="reg-grid-no" className="tabular-nums text-mute">{rowsIdx.get(r.id)}<EvidenceDot docs={r.docs} testid={`${testid}-dot-${r.id}`} /></span>
        ) },
        ...columns.map((c, i) => ({ id: c.id, label: c.label, w: 150, pinned: i === 0, multi: true, text: (r: RegisterRecord) => { const v = cell(c.id, r); return typeof v === 'string' || typeof v === 'number' ? String(v) : ''; }, cell: (r: RegisterRecord) => {
          const on = editing?.id === r.id && editing.col === c.id;
          const editable = !!onStartEdit && !on && !!canEdit?.(c.id, r);
          if (!editable) return on && renderEditor ? renderEditor(c.id, r) : cell(c.id, r);
          return <div data-editable="true" className="cursor-text" onClick={(e) => { e.stopPropagation(); onStartEdit?.(r.id, c.id); }}>{cell(c.id, r)}</div>;
        } })),
      ]}
      rows={rows} rowId={(r) => r.id} rowTestId={(r) => `reg-grid-row-${r.id}`} rowAttrs={(r) => ({ 'data-state': r.state })} onOpen={(r) => onOpen(r.id)} />
  );
}
