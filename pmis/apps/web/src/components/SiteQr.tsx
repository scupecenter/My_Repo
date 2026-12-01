import { useTranslation } from 'react-i18next';
import { QrLabelButton } from '@/components/QrLabel';

export interface SiteQrSite { id: string; site_code: string; name: string; name_ar?: string | null }

/** The address a scan opens: the site page. A signed-out phone is sent to sign-in first and comes back to this page (?next=). */
export const siteLink = (siteId: string, origin = window.location.origin) => `${origin}/sites/${siteId}`;

/**
 * QR code per site (printable). One icon button on the site header opens a sheet with the code, the site code and names in both languages
 * and the address in words, ready to print and stick on the site cabinet or gate. Nothing is stored or sent: the code is drawn in the browser
 * and the address is the ordinary site page, so scanning gives exactly the rights the person already has (no new door).
 */
export function SiteQrButton({ site }: { site: SiteQrSite }) {
  const { t } = useTranslation();
  return (
    <QrLabelButton prefix="site-qr" link={siteLink(site.id)} code={site.site_code} names={[{ text: site.name }, { text: site.name_ar ?? '', rtl: true }]}
      strings={{ title: t('siteqr.title', { code: site.site_code }), note: t('siteqr.note'), qrLabel: t('siteqr.qr_label', { code: site.site_code }), scan: t('siteqr.scan'), hint: t('siteqr.button_hint') }} />
  );
}
