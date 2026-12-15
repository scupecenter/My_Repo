import { useTranslation } from 'react-i18next';
import { WHATS_NEW } from '@/content/whatsNew';
import { loadPref } from '@/lib/localPref';

export const WHATS_NEW_SEEN_KEY = 'sham.whatsnew.seen';
/** True when the newest note is newer than the one this browser last opened (a view preference kept locally, no data and no setting). */
export const hasUnseenWhatsNew = () => WHATS_NEW.length > 0 && loadPref<string>(WHATS_NEW_SEEN_KEY, '') < WHATS_NEW[0]!.date;

/** The small dot in the user menu while there are notes this browser has not opened (read when the menu opens). */
export function WhatsNewDot() {
  const { t } = useTranslation();
  return hasUnseenWhatsNew() ? <span className="ms-auto h-2 w-2 rounded-full bg-accent" data-testid="whats-new-dot" aria-label={t('top.whats_new_unseen')} /> : null;
}
