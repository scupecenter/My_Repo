import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import {
  useDeleteCalculatedField, usePreviewFormula, useSaveCalculatedField, useValidateFormula,
  type CalculatedField, type FormulaColumnInput,
} from '@/api/calculatedFields';
import { parseFormula, validateFormulaAst } from '@/reports/formula';

/**
 * C1-3 (migration 10262): free calculated fields in reports. A field is a small safe formula over
 * the report's own columns ([column_code], maths, dates, text and conditions — no SQL, no access
 * outside the report's data) with a name, a code (calc:<slug>), an output type and a position.
 * The formula is checked before saving (columns exist, types fit, no cycles) and evaluated by the
 * server at run time; a value that does not fit yields an empty cell, never an error. Fields belong
 * to a saved report, so the editor is only live once the report is saved; a field is added to the
 * report's columns with the toggle, and exported as an ordinary column.
 */
export function CalculatedFields({ reportId, columns, fields, cols, onToggleColumn }: {
  reportId: string | null;
  /** The report's columns, with the labels the builder shows and their types when known. */
  columns: { code: string; label: string; type?: FormulaColumnInput['type'] }[];
  fields: CalculatedField[];
  /** The builder's selected column codes (calc codes included). */
  cols: string[];
  onToggleColumn: (code: string) => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<CalculatedField | null>(null);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [formula, setFormula] = useState('');
  const [outputType, setOutputType] = useState<'number' | 'text' | 'date' | 'boolean'>('number');
  const [format, setFormat] = useState('');
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState<{ valid: boolean; errors: string[] } | null>(null);
  const [preview, setPreview] = useState<unknown>(undefined);
  const saveField = useSaveCalculatedField();
  const deleteField = useDeleteCalculatedField();
  const validate = useValidateFormula();
  const previewCall = usePreviewFormula();

  const columnInputs: FormulaColumnInput[] = useMemo(
    () => columns.map((c) => ({ code: c.code, ...(c.type ? { type: c.type } : {}) })),
    [columns],
  );
  const fieldSlugs = fields.map((f) => f.slug);
  const why = () => reason.trim() || t('reports.calculated_fields.reason_default');
  const fail = (e: unknown) => setErr(errText(e, t));
  const reset = () => {
    setEditing(null); setName(''); setSlug(''); setFormula(''); setOutputType('number');
    setFormat(''); setChecked(null); setPreview(undefined);
  };
  const edit = (f: CalculatedField) => {
    setEditing(f); setName(f.name); setSlug(f.slug); setFormula(f.formula);
    setOutputType(f.output_type); setFormat(f.format ?? ''); setChecked(null); setPreview(undefined); setErr(null);
  };
  const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^[^a-z]+/, '').slice(0, 60);

  /** One sample row from the column list, so the preview shows the formula's shape at once. */
  const sampleRow = useMemo(() => {
    const row: Record<string, unknown> = {};
    for (const c of columns) row[c.code] = c.type === 'number' ? 10 : c.type === 'date' ? '2026-12-01' : c.type === 'boolean' ? true : 'Example';
    return row;
  }, [columns]);

  const check = () => {
    setErr(null); setNotice(null); setPreview(undefined);
    const parsed = parseFormula(formula);
    if (!parsed.ast) { setChecked({ valid: false, errors: parsed.errors }); return; }
    const local = validateFormulaAst(parsed.ast, columnInputs, fieldSlugs, editing?.slug ?? slug || undefined);
    if (!local.valid) { setChecked(local); return; }
    if (!reportId) return;
    validate.mutate(
      { report_id: reportId, formula, self_slug: editing?.slug ?? slug || undefined, columns: columnInputs },
      { onSuccess: (r) => setChecked(r), onError: fail },
    );
  };

  const doPreview = () => {
    setErr(null); setNotice(null);
    if (!reportId) return;
    previewCall.mutate(
      { report_id: reportId, formula, self_slug: editing?.slug ?? slug || undefined, columns: columnInputs, rows: [sampleRow] },
      {
        onSuccess: (r) => {
          setChecked({ valid: r.valid, errors: r.errors });
          setPreview(r.valid ? r.values[0] : undefined);
        },
        onError: fail,
      },
    );
  };

  const save = () => {
    setErr(null); setNotice(null);
    const cleanSlug = slugOf(slug);
    if (!name.trim()) { setErr(t('reports.calculated_fields.name_required')); return; }
    if (!cleanSlug) { setErr(t('reports.calculated_fields.slug_required')); return; }
    if (!reportId) return;
    saveField.mutate(
      {
        ...(editing ? { id: editing.id, row_version: editing.row_version } : {}),
        report_id: reportId, name: name.trim(), slug: cleanSlug, formula: formula.trim(),
        output_type: outputType, ...(format.trim() ? { format: format.trim() } : {}),
        position: editing ? editing.position : fields.length, reason: why(), columns: columnInputs,
      },
      {
        onSuccess: () => { reset(); setNotice(t('reports.calculated_fields.saved')); toast(t('reports.calculated_fields.saved')); },
        onError: fail,
      },
    );
  };

  const remove = (f: CalculatedField) => {
    setErr(null);
    deleteField.mutate({ id: f.id, reason: why() }, {
      onSuccess: () => { if (editing?.id === f.id) reset(); toast(t('reports.calculated_fields.deleted')); },
      onError: fail,
    });
  };

  const insertRef = (code: string) => setFormula((f) => `${f}[${code}]`);

  return (
    <div className="space-y-3 border-t border-line pt-3" data-testid="reports-calculated-fields">
      <h2 className="text-sm font-bold">{t('reports.calculated_fields.title')}</h2>
      {!reportId && <p className="text-sm text-mute" data-testid="reports-calculated-fields-save-first">{t('reports.calculated_fields.save_first')}</p>}
      {fields.length > 0 && (
        <ul className="space-y-1 text-sm" data-testid="reports-calculated-fields-list">
          {fields.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2 rounded border border-line px-2 py-1">
              <span className="min-w-0 flex-1 truncate"><strong>{f.name}</strong> <span className="text-mute">({f.code})</span> <span className="text-mute">{f.formula}</span></span>
              <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={cols.includes(f.code)} onChange={() => onToggleColumn(f.code)} data-testid={`reports-calc-in-${f.slug}`} />{t('reports.calculated_fields.in_report')}</label>
              <button type="button" className="btn px-2" onClick={() => edit(f)} data-testid={`reports-calc-edit-${f.slug}`}>{t('reports.calculated_fields.edit')}</button>
              <button type="button" className="btn px-2" disabled={deleteField.isPending} onClick={() => remove(f)} data-testid={`reports-calc-delete-${f.slug}`}>{t('reports.calculated_fields.delete')}</button>
            </li>
          ))}
        </ul>
      )}
      {reportId && (
        <div className="space-y-2">
          <div className="grid gap-2 md:grid-cols-2">
            <label className="block text-sm">{t('reports.calculated_fields.name')}
              <input className="input mt-1 w-full" maxLength={80} value={name} onChange={(e) => { setName(e.target.value); if (!editing) setSlug(slugOf(e.target.value)); }} placeholder={t('reports.calculated_fields.name_hint')} data-testid="reports-calc-name" />
            </label>
            <label className="block text-sm">{t('reports.calculated_fields.slug')}
              <input className="input mt-1 w-full" maxLength={60} value={slug} onChange={(e) => setSlug(slugOf(e.target.value))} placeholder="total_with_tax" data-testid="reports-calc-slug" />
            </label>
          </div>
          <label className="block text-sm">{t('reports.calculated_fields.formula')}
            <input className="input mt-1 w-full font-mono" value={formula} onChange={(e) => { setFormula(e.target.value); setChecked(null); setPreview(undefined); }} placeholder="[amount] * [qty]" data-testid="reports-calc-formula" />
          </label>
          <p className="text-xs text-mute">{t('reports.calculated_fields.formula_help')}</p>
          <div className="flex flex-wrap gap-1" data-testid="reports-calc-refs">
            {columns.map((c) => (
              <button key={c.code} type="button" className="btn px-2 py-0.5 text-xs" onClick={() => insertRef(c.code)} data-testid={`reports-calc-ref-${c.code}`}>[{c.code}]</button>
            ))}
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            <label className="block text-sm">{t('reports.calculated_fields.output_type')}
              <select className="input mt-1 w-full" value={outputType} onChange={(e) => setOutputType(e.target.value as typeof outputType)} data-testid="reports-calc-output">
                <option value="number">{t('reports.calculated_fields.type_number')}</option>
                <option value="text">{t('reports.calculated_fields.type_text')}</option>
                <option value="date">{t('reports.calculated_fields.type_date')}</option>
                <option value="boolean">{t('reports.calculated_fields.type_boolean')}</option>
              </select>
            </label>
            <label className="block text-sm">{t('reports.calculated_fields.format')}
              <input className="input mt-1 w-full" maxLength={40} value={format} onChange={(e) => setFormat(e.target.value)} placeholder={t('reports.calculated_fields.format_hint')} data-testid="reports-calc-format" />
            </label>
          </div>
          <label className="block text-sm">{t('reports.calculated_fields.reason')}
            <input className="input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('reports.calculated_fields.reason_default')} data-testid="reports-calc-reason" />
          </label>
          {checked && (
            <p className={`text-sm ${checked.valid ? 'text-ok' : 'text-bad'}`} role="alert" data-testid="reports-calc-check">
              {checked.valid ? t('reports.calculated_fields.valid') : checked.errors.join(' ')}
            </p>
          )}
          {preview !== undefined && (
            <p className="text-sm" data-testid="reports-calc-preview">{t('reports.calculated_fields.preview')}: <strong>{preview === null ? t('reports.calculated_fields.empty') : String(preview)}</strong></p>
          )}
          {err && <p className="text-sm text-bad" role="alert" data-testid="reports-calc-error">{err}</p>}
          {notice && <p className="text-sm text-ok" data-testid="reports-calc-notice">{notice}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" disabled={!formula.trim() || validate.isPending} onClick={check} data-testid="reports-calc-validate">{t('reports.calculated_fields.validate')}</button>
            <button type="button" className="btn" disabled={!formula.trim() || previewCall.isPending} onClick={doPreview} data-testid="reports-calc-preview-btn">{t('reports.calculated_fields.preview_btn')}</button>
            <button type="button" className="btn" disabled={!name.trim() || !formula.trim() || saveField.isPending} onClick={save} data-testid="reports-calc-save">{editing ? t('reports.calculated_fields.save_changes') : t('reports.calculated_fields.save')}</button>
            {editing && <button type="button" className="btn" onClick={reset} data-testid="reports-calc-cancel">{t('reports.calculated_fields.cancel')}</button>}
          </div>
          <p className="text-xs text-mute">{t('reports.calculated_fields.definition_note')}</p>
        </div>
      )}
    </div>
  );
}
