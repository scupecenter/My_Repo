import { Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * The one "no access" line (dashboard decision DB-N, display only). A card or panel the person may keep in their layout but has no right to read shows this
 * line instead of hiding or saying "unavailable". It never grants or checks a right: the server decides, this only shows the answer. Callers pass their own
 * test id so older tests keep finding the place.
 */
export function NoAccess({ testid, inline = false, reason }: { testid?: string; inline?: boolean; reason?: string }) {
  const { t } = useTranslation();
  const Tag = inline ? 'span' : 'p';
  return (
    <Tag className="inline-flex items-center gap-1 text-mute" title={reason} data-testid={testid} data-no-access="" role="note">
      <Lock size={14} aria-hidden />
      {t('noAccess.line')}
    </Tag>
  );
}
