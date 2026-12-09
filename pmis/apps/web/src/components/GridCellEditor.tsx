import { useEffect, useRef, useState } from 'react';
import type { ListCatalogue, RegisterField } from '@/api/types';
import { FieldInput } from './RegisterFields';

/** The field types a grid cell edits inline (F16). Other types (people, sites, files) open the record drawer. */
export const INLINE_TYPES: RegisterField['type'][] = ['text', 'number', 'date', 'list'];

/**
 * The editor of one grid cell (F16): the drawer's own FieldInput. It saves on blur or Enter, reverts on Escape, and never saves the same
 * value twice. The server still decides: the caller only shows it when the record allows edit.
 */
export function GridCellEditor({ field, value, onSave, onClose }: { field: RegisterField; value: unknown; onSave: (next: unknown) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<unknown>(value);
  const done = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLElement>('input, select')?.focus(); }, []);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save && draft !== value) onSave(draft);
    onClose();
  };
  return (
    <div ref={box} className="min-w-0" data-testid={`grid-edit-${field.code}`} onClick={(e) => e.stopPropagation()} onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); finish(false); }
        else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) { e.preventDefault(); finish(true); }
      }}>
      <FieldInput field={field} value={draft} onChange={setDraft} />
    </div>
  );
}

/**
 * F17 follow-up: the cascade of a dependent list in the grid's inline editor. A list field whose catalogue has a parent
 * catalogue offers only the values of that parent (the value of the parent list's field in the same record), plus the values
 * that name no parent, matching the Site Master cascade (0.15.50) and the server rule (0.15.51: an empty parent accepts any
 * child, and a value with no parent is never refused). The record's own current value stays selectable even when it no
 * longer matches, so an inherited mismatch stays visible and fixable instead of rendering blank. No server change.
 */
export function dependentGridField(field: RegisterField, fields: RegisterField[], catalogues: ListCatalogue[] | undefined, rowData: Record<string, unknown>): RegisterField {
  const code = field.list?.code;
  if (!code || (field.type !== 'list' && field.type !== 'multi_list')) return field;
  const cat = catalogues?.find((c) => c.code === code);
  if (!cat?.parent_catalogue) return field;
  const parentField = fields.find((f) => f.list?.code === cat.parent_catalogue);
  if (!parentField) return field;
  const parentValue = rowData[parentField.code];
  if (parentValue === null || parentValue === undefined || parentValue === '') return field;
  const allowed = new Set(cat.values.filter((v) => v.parent_code == null || v.parent_code === parentValue).map((v) => v.code));
  // the record's own value stays selectable: a scalar for `list`, an array for `multi_list`
  const cur = rowData[field.code];
  const keep = new Set<unknown>(Array.isArray(cur) ? cur : [cur]);
  const options = (field.options ?? []).filter((o) => allowed.has(o.value) || keep.has(o.value));
  return options.length === (field.options ?? []).length ? field : { ...field, options };
}
