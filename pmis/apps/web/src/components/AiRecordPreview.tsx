import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAiRecord, useAiState, type AiRecordField, type AiRecordKind, type AiRecordView } from '@/api/ai';

/**
 * "What AI may read" preview (contract 0.15.9586): shows this record exactly as the AI record reader returns it
 * to the caller - behind the ai right and the kind's ai_read scope (9592), masked field codes omitted, a hidden
 * record absent. Shown only while AI is on; the server still applies rights, row security and masking.
 */
export function AiRecordPreview({ kind, id }: { kind: AiRecordKind; id: string }) {
  const { t } = useTranslation();
  const state = useAiState();
  const [open, setOpen] = useState(false);
  const rec = useAiRecord(open ? kind : null, open ? id : null);
  if (!state.data?.enabled) return null;
  const view: AiRecordView | undefined = rec.data;
  const fields: AiRecordField[] = view?.fields ?? [];
  return (
    <div className="card space-y-2 p-3" data-testid={`ai-record-preview-${kind}`}>
      {!open && (
        <button type="button" className="btn" data-testid="ai-record-preview-open" onClick={() => setOpen(true)}>{t('ai.record.button')}</button>
      )}
      {open && (
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-bold">{t('ai.record.title')}</span>
            <button type="button" className="btn" data-testid="ai-record-preview-close" onClick={() => setOpen(false)}>{t('ai.record.close')}</button>
          </div>
          {rec.isPending && <p className="text-sm text-mute">{t('ai.record.loading')}</p>}
          {rec.isError && <p className="text-sm text-mute" data-testid="ai-record-preview-denied">{t('ai.record.denied')}</p>}
          {view && (
            <div className="space-y-1" data-testid="ai-record-preview-body">
              <p className="text-sm">{view.display}</p>
              {fields.map((f) => (
                <p key={f.code} className="text-xs text-mute"><span className="mono">{f.code}</span>: {f.value === null ? '—' : String(f.value)}</p>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
