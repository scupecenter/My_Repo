/**
 * WH-21 part 4: the one source of the document columns shared by the site Documents list (SiteDocuments) and the Library Archive. The id, the label
 * key and the default width come from here; a view may override the width, never the id or the label, so the two tables can never drift apart on what
 * a document column is called. Columns only one view has (row numbers, regions, marks, pick boxes, previews) stay in that view.
 */
export interface DocColumnDef {
  id: string;
  labelKey: string;
  w: number;
  min: number;
}

export const DOC_COLUMNS = {
  site: { id: 'site', labelKey: 'docs.col.site', w: 120, min: 90 },
  site_name: { id: 'site_name', labelKey: 'docs.col.site_name', w: 200, min: 120 },
  task: { id: 'task', labelKey: 'docs.col.task', w: 200, min: 120 },
  doc_type: { id: 'doc_type', labelKey: 'docs.col.doc_type', w: 220, min: 120 },
  version: { id: 'version', labelKey: 'docs.col.version', w: 80, min: 60 },
  status: { id: 'status', labelKey: 'docs.col.status', w: 160, min: 110 },
  uploaded_by: { id: 'uploaded_by', labelKey: 'docs.col.uploaded_by', w: 170, min: 110 },
  uploaded_at: { id: 'uploaded_at', labelKey: 'docs.col.uploaded_at', w: 120, min: 100 },
  approved_by: { id: 'approved_by', labelKey: 'docs.col.approved_by', w: 170, min: 110 },
  approved_at: { id: 'approved_at', labelKey: 'docs.col.approved_at', w: 120, min: 100 },
} as const satisfies Record<string, DocColumnDef>;

export type DocColumnId = keyof typeof DOC_COLUMNS;

/** The header label of a shared document column, or null when the id is a view's own column. */
export function docColumnLabelKey(id: string): string | null {
  return id in DOC_COLUMNS ? DOC_COLUMNS[id as DocColumnId].labelKey : null;
}
