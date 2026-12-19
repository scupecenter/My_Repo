import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { RegisterRecord } from '@/api/types';
import { EvidenceDot } from './EvidenceDot';
import { useStandardPaste, type StdPaste } from './useStandardPaste';
import { useVirtualRows } from './useVirtual';

export interface GridColumn { id: string; label: string }

/**
 * The Grid view of a register list (F16): the records the list already loaded, one row each, one column per shown field, in a table with a
 * sticky header and first column. It reads the same records as the Vertical list, so it adds no store and no request; a click or Enter opens
 * the record drawer like the list does. A cell that canEdit takes an inline editor on click (the save goes through the record update).
 */
export function RegisterGrid({ columns, rows, cell, onOpen, canEdit, editing, onStartEdit, renderEditor, text, paste, testid = 'register-grid' }: {
  columns: GridColumn[];
  rows: RegisterRecord[];
  cell: (columnId: string, r: RegisterRecord) => ReactNode;
  onOpen: (id: string) => void;
  /** Inline edit: true when the cell takes an editor (the record allows edit and the field is a simple type). */
  canEdit?: (columnId: string, r: RegisterRecord) => boolean;
  editing?: { id: string; col: string } | null;
  onStartEdit?: (id: string, col: string) => void;
  renderEditor?: (columnId: string, r: RegisterRecord) => ReactNode;
  /** R3-4: plain text of a cell (what a copied range and fill down read) */
  text?: (columnId: string, r: RegisterRecord) => string;
  /** R3-4: the column takes a pasted range and fill down (paste into an open cell editor, or Ctrl+D in it): the editor of that cell, or null when it cannot be edited, and how it is saved */
  paste?: (columnId: string, r: RegisterRecord) => StdPaste;
  testid?: string;
}) {
  const { t } = useTranslation();
  const sp = useStandardPaste<RegisterRecord>({
    testid, rows, rowId: (r) => r.id, rowLabel: (r) => r.site_code ?? r.id,
    cols: columns.map((c) => ({ id: c.id, label: c.label, text: (r: RegisterRecord) => text?.(c.id, r) ?? '', paste: paste ? (r: RegisterRecord) => paste(c.id, r) : undefined })),
  });
  const vr = useVirtualRows(rows.length);   // N-022: a long register renders only the rows near the viewport
  return (
    <div className="card relative max-h-[calc(100vh-18rem)] min-h-40 overflow-auto focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-accent" data-testid={testid} onScroll={vr.onScroll} role="region" tabIndex={0} aria-label={t('viewMode.grid')} onPaste={sp.onPaste} onKeyDown={sp.onKeyDown}>
      {sp.dialog}
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{t('viewMode.grid')}</caption>
        <thead className="sticky top-0 z-10 bg-card">
          <tr>
            <th scope="col" data-col="#" className="whitespace-nowrap border-b border-line px-2 py-2 text-end font-semibold">#</th>
            {columns.map((c, i) => (
              <th key={c.id} scope="col" data-col={c.id} className={`whitespace-nowrap border-b border-line px-2 py-2 text-start font-semibold ${i === 0 ? 'sticky start-0 bg-card' : ''}`}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {vr.padTop > 0 && <tr role="presentation" data-testid={`${testid}-pad-top`} style={{ height: vr.padTop }}><td colSpan={columns.length + 1} className="p-0" /></tr>}
          {rows.slice(vr.start, vr.end).map((r, i) => { const idx = vr.start + i; return (
            <tr key={r.id} style={vr.on ? { height: vr.rowH } : undefined} data-testid={`reg-grid-row-${r.id}`} data-rowid={r.id} data-state={r.state} tabIndex={0} className="cursor-pointer border-b border-line hover:bg-hover focus-visible:bg-hover"
              onClick={() => onOpen(r.id)}
              onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); onOpen(r.id); } }}>
              <td data-testid="reg-grid-no" className="px-2 py-2 text-end tabular-nums text-mute">{idx + 1}<EvidenceDot docs={r.docs} testid={`${testid}-dot-${r.id}`} /></td>
              {columns.map((c, i) => {
                const on = editing?.id === r.id && editing.col === c.id;
                const editable = !!onStartEdit && !on && !!canEdit?.(c.id, r);
                return (
                  <td key={c.id} data-col={c.id} data-editable={editable || undefined}
                    onClick={editable ? (e) => { e.stopPropagation(); onStartEdit?.(r.id, c.id); } : undefined}
                    className={`min-w-0 px-2 py-2 align-middle ${i === 0 ? 'sticky start-0 bg-card' : ''} ${editable ? 'cursor-text' : ''}`}>
                    {on && renderEditor ? renderEditor(c.id, r) : cell(c.id, r)}
                  </td>
                );
              })}
            </tr>
          ); })}
          {vr.padBottom > 0 && <tr role="presentation" data-testid={`${testid}-pad-bottom`} style={{ height: vr.padBottom }}><td colSpan={columns.length + 1} className="p-0" /></tr>}
        </tbody>
      </table>
    </div>
  );
}
