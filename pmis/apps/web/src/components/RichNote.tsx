import { useRef } from 'react';
import { Bold, Italic, List } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { applyFormat } from '@/lib/richText';

/** The note field of a register form with a small formatting bar (N-084). The value stays plain text. */
export function RichNote({ id, value, onChange, disabled, invalid }: { id: string; value: string; onChange: (v: string) => void; disabled?: boolean; invalid?: boolean }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLTextAreaElement>(null);
  const fmt = (kind: 'bold' | 'italic' | 'bullet') => {
    const el = ref.current;
    if (!el) return;
    const r = applyFormat(value, el.selectionStart, el.selectionEnd, kind);
    onChange(r.text);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(r.start, r.end); });
  };
  return (
    <div className="space-y-1">
      {!disabled && (
        <div className="flex gap-1" role="toolbar" aria-label={t('richNote.bar')} data-testid={`${id}-bar`}>
          <button type="button" className="btn btn-ghost p-1" title={t('richNote.bold')} aria-label={t('richNote.bold')} data-testid={`${id}-bold`} onClick={() => fmt('bold')}><Bold size={14} /></button>
          <button type="button" className="btn btn-ghost p-1" title={t('richNote.italic')} aria-label={t('richNote.italic')} data-testid={`${id}-italic`} onClick={() => fmt('italic')}><Italic size={14} /></button>
          <button type="button" className="btn btn-ghost p-1" title={t('richNote.bullet')} aria-label={t('richNote.bullet')} data-testid={`${id}-bullet`} onClick={() => fmt('bullet')}><List size={14} /></button>
        </div>
      )}
      <textarea ref={ref} id={id} data-testid={id} className="input min-h-24" disabled={disabled} aria-invalid={invalid || undefined} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export const RICH_CODES = ['remark', 'remarks', 'note', 'notes'];
