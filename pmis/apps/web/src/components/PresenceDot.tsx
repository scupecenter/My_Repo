import { useTranslation } from 'react-i18next';

export const PRESENCE_DOT: Record<string, string> = { available: 'bg-ok', busy: 'bg-warn', away: 'bg-mute', dnd: 'bg-late' };

/** The availability status (M7) as a small dot beside a name; the title carries the word and the person's own message. */
export function PresenceDot({ status, message }: { status?: string; message?: string | null }) {
  const { t } = useTranslation();
  const st = status && PRESENCE_DOT[status] ? status : 'available';
  const label = t(`presence.${st}`);
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${PRESENCE_DOT[st]}`} title={message ? `${label}: ${message}` : label} data-testid="presence-dot" data-status={st} role="img" aria-label={label} />;
}
