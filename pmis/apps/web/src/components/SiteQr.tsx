import { useTranslation } from 'react-i18next';
import { QrCode } from '@/components/TwoFactor';
import { QrLabelButton } from '@/components/QrLabelButton';
import { useQrLabelsView } from '@/api/qrLabels';
import { Tip } from '@/components/Tip';
import { QrLabelButton } from '@/components/EntityQr';

interface SiteQrSite { id: string; site_code: string; name: string; name_ar?: string | null }

/** The address a scan opens: the site page. A signed-out phone is sent to sign-in first and comes back to this page (?next=). */
const siteLink = (siteId: string, origin = window.location.origin) => `${origin}/sites/${siteId}`;

/**
 * QR code per site (printable). One icon button on the site header opens a sheet with the code, the site code and names in both languages
 * and the address in words, ready to print and stick on the site cabinet or gate. Nothing is stored or sent: the code is drawn in the browser
 * and the address is the ordinary site page, so scanning gives exactly the rights the person already has (no new door).
 */
export function SiteQrButton({ site }: { site: SiteQrSite }) {
  const { t } = useTranslation();
  const qr = useQrLabelsView();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  // 999685: with QR labels on, the site label is the opaque-token label (rotate/revoke,
  // scan log); off, the legacy sheet below is unchanged.
  if (qr.data?.enabled && qr.data.entities.includes('site')) {
    return <QrLabelButton entityType="site" entityId={site.id} code={site.site_code} />;
  }
  const url = siteLink(site.id);
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); setFailed(false); } catch { setFailed(true); }
  };
  return (
    <QrLabelButton prefix="site-qr" labels={[{ url: siteLink(site.id), code: site.site_code, name: site.name, name_ar: site.name_ar }]}
      strings={{ title: t('siteqr.title', { code: site.site_code }), note: t('siteqr.note'), button_hint: t('siteqr.button_hint'), scan: t('siteqr.scan'), qr_label: (code) => t('siteqr.qr_label', { code }) }} />
  );
}
