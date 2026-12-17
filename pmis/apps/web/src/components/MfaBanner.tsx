import { ShieldAlert, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

const key = (userId: string) => `pmis.mfa-banner.dismissed.${userId}`;
const read = (userId: string) => { try { return localStorage.getItem(key(userId)) === '1'; } catch { return false; } };

/**
 * First-login nudge for an admin whose two-factor is still off. Shown only while it is off; the X hides it in this browser.
 * It turns itself off once two-factor is on. There is no setting for it.
 */
export function MfaBanner({ userId, admin, twoFactorOn }: { userId: string | undefined; admin: boolean; twoFactorOn: boolean | undefined }) {
  const { t } = useTranslation();
  const [gone, setGone] = useState(false);
  if (!userId || !admin || twoFactorOn !== false || gone || read(userId)) return null;
  const close = () => { try { localStorage.setItem(key(userId), '1'); } catch { /* private mode: hide for this page view only */ } setGone(true); };
  return (
    <div role="status" aria-live="polite" data-testid="mfa-banner" className="flex items-center gap-3 border-b border-line bg-waitBg px-4 py-2 text-sm text-waitInk">
      <ShieldAlert size={16} aria-hidden />
      <span className="flex-1"><strong>{t('mfaBanner.title')}</strong> {t('mfaBanner.body')}</span>
      <Link className="btn" data-testid="mfa-banner-enable" to="/profile">{t('mfaBanner.cta')}</Link>
      <button className="btn" data-testid="mfa-banner-dismiss" aria-label={t('mfaBanner.dismiss')} onClick={close}><X size={14} aria-hidden /></button>
    </div>
  );
}
