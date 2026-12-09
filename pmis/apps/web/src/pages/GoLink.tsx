import { Navigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { deepLinkTarget } from '@/lib/deepLink';

/** L-A4: `/go/<kind>/<ids...>` sends to the screen of that record; an address this app does not know shows a plain message. */
export function GoLink() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const [, , kind = '', ...parts] = pathname.split('/').map((s) => decodeURIComponent(s));
  const to = deepLinkTarget(kind, parts);
  if (to) return <Navigate to={to} replace />;
  return <p role="alert" className="p-6 text-center text-mute" data-testid="go-unknown">{t('deeplink.unknown')}</p>;
}
