import { useTranslation } from 'react-i18next';

/** DOM-05: render any API value as labelled text - never raw JSON and never
 *  a snake_case column name. Labels come from i18n field keys when present,
 *  otherwise the words are spaced; option values are translated the same way. */
export function humanLabel(key: string, t: (k: string, o?: Record<string, unknown>) => string): string {
  const fromField = t(`pmoCore.field_${key}`, { defaultValue: '' });
  if (fromField) return fromField;
  const fromTail = t(`pmoTail.field_${key}`, { defaultValue: '' });
  if (fromTail) return fromTail;
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
export function humanValue(v: unknown, t: (k: string, o?: Record<string, unknown>) => string, lang = 'en'): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? t('pmoCore.yes', { defaultValue: 'Yes' }) : t('pmoCore.no', { defaultValue: 'No' });
  if (typeof v === 'number') return v.toLocaleString(lang);
  if (Array.isArray(v)) return v.map((x) => humanValue(x, t, lang)).join(', ') || '—';
  if (typeof v === 'object') {
    return Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== null && x !== undefined && x !== '')
      .map(([k, x]) => `${humanLabel(k, t)}: ${humanValue(x, t, lang)}`).join(' · ') || '—';
  }
  const s = String(v);
  const opt = t(`pmoCore.option_${s}`, { defaultValue: '' });
  if (opt) return opt;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return s.replace(/_/g, ' ');
}
export function StructuredValue({ value, testid }: { value: unknown; testid?: string }) {
  const { t, i18n } = useTranslation();
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, x]) => x !== null && x !== undefined && x !== '');
    return (
      <dl className="grid gap-1 text-sm sm:grid-cols-2" data-testid={testid}>
        {entries.map(([k, x]) => (
          <div key={k} className="flex gap-2">
            <dt className="font-semibold text-mute">{humanLabel(k, t)}</dt>
            <dd>{humanValue(x, t, i18n.language)}</dd>
          </div>))}
      </dl>
    );
  }
  if (Array.isArray(value)) {
    return (
      <ul className="space-y-1 text-sm" data-testid={testid}>
        {value.map((x, i) => <li key={i}><StructuredValue value={x} /></li>)}
      </ul>
    );
  }
  return <span data-testid={testid}>{humanValue(value, t, i18n.language)}</span>;
}
