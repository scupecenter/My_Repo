import { Copy, MessageCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useUiFeatures } from '@/api/uiFeatures';
import type { SiteDetail } from '@/api/types';
import { siteSummaryText, whatsappUrl } from '@/lib/siteShare';
import { useToast } from './Toast';

/** N-073: Copy summary (and, when the setting allows, a WhatsApp link) in the site header. Off by default (Settings > Notifications > Outbound). The person sends the text themselves. */
export function SiteShareButton({ site, region }: { site: SiteDetail; region?: string }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const share = useUiFeatures().share;
  if (!share.site_summary) return null;
  const done = (site.pipeline ?? []).filter((n) => n.state === 'done').length;
  const total = (site.pipeline ?? []).length;
  const text = siteSummaryText({
    code: site.site_code, name: site.name, nameAr: i18n.language === 'ar' ? site.name_ar : null, region,
    scenario: site.delivery_scenario ? t(`scenario.${site.delivery_scenario}`) : undefined, status: t(`status.${site.overall_status}`),
    url: `${window.location.origin}/sites/${site.id}`,
  }, total ? t('siteShare.progress', { done, total }) : undefined);
  const copy = () => { void navigator.clipboard?.writeText(text).then(() => toast(t('siteShare.copied')), () => toast(t('siteShare.copy_failed'), 'err')); };
  return (
    <>
      <button type="button" className="btn px-2" data-testid="site-share-copy" aria-label={t('siteShare.copy')} title={t('siteShare.copy')} onClick={copy}><Copy size={14} aria-hidden /></button>
      {share.whatsapp && <a className="btn px-2" data-testid="site-share-whatsapp" aria-label={t('siteShare.whatsapp')} title={t('siteShare.whatsapp')} href={whatsappUrl(text)} target="_blank" rel="noopener noreferrer"><MessageCircle size={14} aria-hidden /></a>}
    </>
  );
}
