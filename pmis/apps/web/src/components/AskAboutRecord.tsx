import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import type { AiRecordKind } from '@/api/ai';
import { openAsk, useAskGate } from './AskPanel';

/**
 * "Ask about this record" (contract 0.15.9588, unified 0.15.9940): one button
 * on every record page (register record, task, document, company, warehouse
 * item). It opens the ONE Ask panel with this record as the visible context
 * envelope (entity + surface + screen), so the question runs through the
 * same POST /ask path with context and history as every other Ask surface —
 * no parallel answer door and no second panel. Shown only behind the same
 * single Ask gate (ask.features on, Ask module available, `ai` view role in
 * membership scope, visibility show/excluded surfaces, records surface on);
 * the server still applies the caller's rights, row security and masked
 * fields, and cites only records actually read.
 */
export function AskAboutRecordButton({ kind, id, testid }: { kind: AiRecordKind; id: string; testid?: string }) {
  const { t } = useTranslation();
  const loc = useLocation();
  const { visible, experience } = useAskGate();
  const tid = testid ?? `ai-ask-${kind}`;
  if (!visible || !experience.records) return null;
  return (
    <div className="card space-y-2 p-3" data-testid={tid}>
      <button
        type="button"
        className="btn min-h-11"
        data-testid={`${tid}-open`}
        aria-label={t('ai.ask.button')}
        onClick={() => openAsk({
          surface: 'records', screen: loc.pathname,
          entity: { kind, id },
          selection: [{ kind, id }],
        })}
      >
        {t('ai.ask.button')}
      </button>
    </div>
  );
}
