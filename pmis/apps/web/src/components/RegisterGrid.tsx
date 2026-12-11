import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { RegisterRecord } from '@/api/types';
import { EvidenceDot } from './EvidenceDot';
import { StandardTable, type StdCol, type StdGroup } from './StandardTable';

/**
 * The Grid view of a register list (F16): the records the list already loaded, one row each, one column per shown field, in a table with a
 * sticky header and first column. It reads the same records as the Vertical list, so it adds no store and no request; a click or Enter opens
 * the record drawer like the list does. A cell that canEdit takes an inline editor on click (the save goes through the record update).
 *
 * K-1: the grid is unified on StandardTable — this component is an adapter over it, with the same props, the same test ids and the same
 * behaviour (virtual rows, row numbers with the evidence dot, inline edit, click to open). The grid view gains the standard toolbar
 * (search over the loaded rows, count, column menu, export of the view) and the standard per-user column prefs; the list keeps its
 * server sort, and the totals row, the grouping and the range select arrive through the same options when their data lands
 * (server totals, the records/groups endpoint, G3-3) instead of a second grid.
 */
export interface GridColumn { id: string; label: string }

export function RegisterGrid({ columns, rows, cell, onOpen, canEdit, editing, onStartEdit, renderEditor, testid = 'register-grid', screen, exportName, totals, groupBy, range }: {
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
  /** the table-prefs screen (one per register, so each register keeps its own columns) */
  screen?: string;
  /** the file name of the CSV export of the view */
  exportName?: string;
  /** the totals footer (server totals over the filtered scope, when the screen has them) */
  totals?: boolean;
  /** client-side grouping over the loaded rows (the server groups land here when records/groups does) */
  groupBy?: StdGroup<RegisterRecord>;
  /** shift-click selects a rectangle of cells; Ctrl/Cmd+C copies it as TSV */
  range?: boolean;
}) {
  const { t } = useTranslation();
  const cols: StdCol<RegisterRecord>[] = columns.map((c) => ({
    id: c.id, label: c.label, w: 150, min: 70, max: 320,
    cell: (r) => cell(c.id, r),
    // the grid has no plain-text source of a cell: the search is the toolbar search over the loaded rows, which reads this text
    text: (r) => { const v = cell(c.id, r); return typeof v === 'string' || typeof v === 'number' ? String(v) : ''; },
  }));
  return (
    <StandardTable<RegisterRecord>
      screen={screen ?? 'register-grid'}
      testid={testid}
      cols={cols}
      rows={rows}
      rowId={(r) => r.id}
      rowTestId={(r) => `reg-grid-row-${r.id}`}
      rowAttrs={(r) => ({ 'data-state': r.state })}
      noun="records"
      onOpen={(r) => onOpen(r.id)}
      exportName={exportName ?? 'register-grid'}
      rowNumber
      rowNoCell={(r, n) => (<span className="flex items-center justify-end gap-1"><span data-testid="reg-grid-no" className="tabular-nums text-mute">{n}</span><EvidenceDot docs={r.docs} testid={`${testid}-dot-${r.id}`} /></span>)}
      virtual
      range={range}
      totals={totals}
      groupBy={groupBy}
      canEdit={canEdit}
      editing={editing}
      onStartEdit={onStartEdit}
      renderEditor={renderEditor}
      empty={t('tstd.empty')}
    />
  );
}
