import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { findCustomLink, useCustomLinkLabel, type LinkRef } from '@/api/customLinks';

/** Read-only link custom field value: the target's label as a link; the bare id when the target is gone or the caller may not read it. */
export function CustomLinkValue({ link, value, testid }: { link?: LinkRef; value: unknown; testid?: string }) {
  const { t } = useTranslation();
  const id = typeof value === 'string' ? value : null;
  const q = useCustomLinkLabel(link, id);
  if (!id) return <>—</>;
  if (q.data) return <Link className="underline" to={q.data.href} title={t('customLink.open')} data-testid={testid}>{q.data.label}</Link>;
  return <span className="mono" title={q.isLoading ? undefined : t('customLink.gone')} data-testid={testid}>{id}</span>;
}

const hintKey = (l?: LinkRef) => (l?.target === 'task' ? 'customLink.hint_task' : l?.target === 'record' ? (l.number_field ? 'customLink.hint_record_number' : 'customLink.hint_record') : 'customLink.hint_site');

/** Edit a link custom field: type a Site ID, SITE:TASK or record number (or paste an id); it is looked up and stored as the id. */
export function CustomLinkInput({ id, link, value, onChange, disabled }: { id: string; link?: LinkRef; value: unknown; onChange: (v: unknown) => void; disabled?: boolean }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [bad, setBad] = useState(false);
  const cur = typeof value === 'string' && value ? value : null;
  const find = async () => {
    const x = text.trim();
    if (!x || !link) return;
    const hit = await findCustomLink(link, x).catch((err) => { console.warn('CustomLinkField.tsx: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return null; });
    if (hit) { onChange(hit.id); setText(''); setBad(false); } else setBad(true);
  };
  return (
    <div className="space-y-1" data-testid={id}>
      {cur && (
        <span className="flex items-center gap-2" data-testid={`${id}-chosen`}>
          <span className="chip bg-openBg text-openInk"><CustomLinkValue link={link} value={cur} /></span>
          {!disabled && <button type="button" className="btn px-2 py-0.5 text-xs" onClick={() => onChange(null)}>{t('common.clear')}</button>}
        </span>
      )}
      {!disabled && (
        <input className="input" aria-label={t('customLink.find')} placeholder={t(hintKey(link))} title={t(hintKey(link))} value={text} aria-invalid={bad || undefined} data-testid={`${id}-find`}
          onChange={(e) => { setText(e.target.value); setBad(false); }} onBlur={() => void find()} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void find(); } }} />
      )}
      {bad && <p className="text-sm text-warn" data-testid={`${id}-notfound`}>{t('customLink.not_found')}</p>}
    </div>
  );
}
