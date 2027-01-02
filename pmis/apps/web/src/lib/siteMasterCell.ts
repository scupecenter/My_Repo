import type { EvidenceDotData } from './evidenceDot';

/** The task behind a task-backed Site Master cell: the save goes to PATCH /tasks/{task_id} with the version (If-Match). Owned here, in lib, so lib (bulk edit) and components (the grid) both read it without lib ever importing from components. */
export interface SiteMasterCellTarget {
  task_id: string;
  version: number;
  editable: boolean;
  field?: "planned_date" | "actual_date" | "actual_start";
  values?: string;
  /** 0.15.48: the kind of editor and, for a list, its options (a mock or an older answer may omit them: the editor then falls back to a date or text). */
  input_type?: "date" | "number" | "list" | "text" | "boolean";
  options?: { value: string; label_en: string; label_ar: string | null; parent?: string | null }[];
  /** 0.15.50: for a list of a dependent catalogue, the column of the cell of the same site that holds the parent value; an option is offered when its `parent` equals that value. */
  parent_ord?: number;
  /** 0.15.83: the evidence of the task (read only), drawn as a tiny dot beside the value. */
  docs?: EvidenceDotData;
}
