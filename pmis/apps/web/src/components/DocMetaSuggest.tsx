import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

/** REG-PROP-7: the answer of GET /files/{id}/ocr-suggestion. A suggestion only: the person copies a value into the column or types over it. */
type Candidate = { value: string; score: number; source: 'labelled' | 'guessed' };
type Col = { code: string; label_en: string; label_ar: string | null };
type Suggestion = {
  file_id: string;
  text_status: string | null;
  suggestion: { number: Candidate[]; date: Candidate[] } | null;
  fields: { number_fields: Col[]; date_fields: Col[] } | null;
};

/**
 * "Suggest number and date" for one stored document file: reads the indexed or OCR text on the server and lists up to three candidates for each, a labelled
 * match first. Nothing is stored or filled; each value is a button that copies it so the person pastes it into the scan or date column of the record.
 */
export function DocMetaSuggest({ fileId }: { fileId: string }) {
  const { t, i18n } = useTranslation();
  const [res, setRes] = useState<Suggestion | null>(null);
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const [copied, setCopied] = useState<string | null>(null);
  const load = async () => {
    setState('busy');
    try { setRes(await api.get<Suggestion>(`/files/${fileId}/ocr-suggestion`)); setState('idle'); } catch { setState('error'); }
  };
  const copy = (v: string) => { void navigator.clipboard?.writeText(v).catch((err) => { console.warn('DocMetaSuggest.tsx: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; }); setCopied(v); };
  const colNames = (cols: Col[] | undefined) => (cols ?? []).map((c) => (i18n.language.startsWith('ar') && c.label_ar ? c.label_ar : c.label_en)).join(', ');
  const chip = (c: Candidate, kind: string) => (
    <button key={`${kind}-${c.value}`} type="button" className="btn px-1 py-0.5 text-xs" data-testid={`docmeta-${kind}-${c.value}`}
      title={c.source === 'labelled' ? t('docMeta.labelled') : t('docMeta.guessed')} onClick={() => copy(c.value)}>
      <span className="mono">{c.value}</span>{copied === c.value ? ` · ${t('docMeta.copied')}` : ''}
    </button>
  );
  return (
    <span className="inline-flex flex-wrap items-center gap-1" data-testid={`docmeta-${fileId}`}>
      <button type="button" className="btn px-1 py-0.5 text-xs" data-testid={`docmeta-btn-${fileId}`} title={t('docMeta.hint')} disabled={state === 'busy'} onClick={() => void load()}>
        <Sparkles size={12} className="me-1 inline" aria-hidden />{t('docMeta.button')}
      </button>
      {state === 'error' && <span role="alert" className="text-xs text-lateInk" data-testid="docmeta-error">{t('docMeta.error')}</span>}
      {res && !res.suggestion && <span className="text-xs text-mute" data-testid="docmeta-none">{t('docMeta.none')}</span>}
      {res?.suggestion && (
        <span className="flex flex-wrap items-center gap-1 text-xs" data-testid="docmeta-result">
          {res.suggestion.number.length > 0 && <span>{t('docMeta.number')}{res.fields?.number_fields.length ? ` (${colNames(res.fields.number_fields)})` : ''}:</span>}
          {res.suggestion.number.map((c) => chip(c, 'number'))}
          {res.suggestion.date.length > 0 && <span>{t('docMeta.date')}{res.fields?.date_fields.length ? ` (${colNames(res.fields.date_fields)})` : ''}:</span>}
          {res.suggestion.date.map((c) => chip(c, 'date'))}
          {res.suggestion.number.length + res.suggestion.date.length === 0 && <span className="text-mute" data-testid="docmeta-empty">{t('docMeta.nothing')}</span>}
        </span>
      )}
    </span>
  );
}
