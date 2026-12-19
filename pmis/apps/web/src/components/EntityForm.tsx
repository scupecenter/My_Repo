import { useTranslation } from 'react-i18next';
import type { RegisterField } from '@/api/types';
import type { FieldIssue } from '@/lib/registerForms';
import { FieldInput, fieldLabel, issueText } from './RegisterFields';
import type { FieldCtx } from './RegisterFieldTypes';
import { RequiredMark } from './RequiredMark';

/**
 * E1: the entity form renderer. It draws any list of fields (a register's, a site's, a company's) from their contract definitions with the one field-type
 * library: label, required mark, the input of the type, and the plain sentence of the field's problem. The caller owns the values and the checks.
 */
export function EntityForm({ fields, data, onChange, issues, ctx, readOnly, testid }: {
  fields: RegisterField[]; data: Record<string, unknown>; onChange: (code: string, v: unknown) => void;
  issues?: Record<string, FieldIssue>; ctx?: FieldCtx; readOnly?: boolean; testid?: string;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const label = (code: string) => { const f = fields.find((x) => x.code === code); return f ? fieldLabel(f, lang) : code; };
  return (
    <div className="grid gap-3 sm:grid-cols-2" data-carbon="form" data-testid={testid ?? 'entity-form'}>
      {fields.map((f) => {
        const issue = issues?.[f.code];
        return (
          <div key={f.code} data-testid={`entity-field-${f.code}`}>
            <label htmlFor={`reg-field-${f.code}`} className="text-sm text-mute">{fieldLabel(f, lang)}{f.required && <RequiredMark />}</label>
            <FieldInput field={f} value={data[f.code]} onChange={(v) => onChange(f.code, v)} disabled={readOnly} invalid={!!issue} ctx={ctx} />
            {issue && <p id={`reg-field-${f.code}-error`} role="alert" data-testid={`entity-error-${f.code}`} className="text-sm text-lateInk">{issueText(t, fieldLabel(f, lang), issue, label)}</p>}
          </div>
        );
      })}
    </div>
  );
}
