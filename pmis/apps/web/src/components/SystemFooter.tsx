import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { SYSTEM_FOOTER_LINK_KEYS, useSystemFooterPublic, type SystemFooterLinkKey } from '@/api/clientSetup';
import { defaultSystemFooter, footerLinkHref, safeFooterUrl, systemFooterNotice } from '@/lib/systemFooter';

export type SystemFooterSurface = 'login' | 'settings' | 'reports';

/**
 * The one standard system footer (12226): © {current year} Sham, the eight legal/support links,
 * and the system version. Sham and the year are fixed in code; settings only choose the responsible
 * entity, contact details, surfaces, link visibility, external https URLs, and page text.
 */
export function SystemFooter({ surface, compact = false }: { surface: SystemFooterSurface; compact?: boolean }) {
  const { t, i18n } = useTranslation();
  const q = useSystemFooterPublic();
  const data = q.data ?? defaultSystemFooter();
  const ar = i18n.language === 'ar';
  const shown = surface === 'login' ? data.show_on_login : surface === 'settings' ? data.show_in_settings : data.show_in_reports;
  if (q.data && !shown) return null;
  const entity = (ar ? data.responsible_entity_ar || data.responsible_entity_en : data.responsible_entity_en || data.responsible_entity_ar).trim();
  const contactUrl = safeFooterUrl(data.contact_url);
  return (
    <footer className={compact ? 'text-xs text-faint' : 'space-y-2 border-t border-line pt-3 text-center text-xs text-faint'} data-testid="system-footer" data-surface={surface}>
      <nav aria-label={t('systemFooter.nav')} className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
        <span className="font-semibold text-mute" data-testid="system-footer-copyright">{systemFooterNotice()}</span>
        {SYSTEM_FOOTER_LINK_KEYS.map((key: SystemFooterLinkKey) => {
          const link = data.links[key];
          if (q.data && !link) return null;
          if (link && !link.visible) return null;
          const label = (ar ? link?.title_ar || link?.title_en : link?.title_en || link?.title_ar)?.trim() || t(`systemFooter.links.${key}`);
          const href = footerLinkHref(key, link);
          return href.startsWith('https://')
            ? <a key={key} data-testid={`system-footer-${key}`} href={href} target="_blank" rel="noopener noreferrer" className="font-semibold text-link hover:underline">{label}</a>
            : <Link key={key} data-testid={`system-footer-${key}`} to={href} className="font-semibold text-link hover:underline">{label}</Link>;
        })}
        {data.system_version && <Link to="/legal/version" data-testid="system-footer-version" className="font-semibold text-link hover:underline">{t('systemFooter.version', { version: data.system_version })}</Link>}
      </nav>
      {(entity || data.contact_email || contactUrl) && (
        <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1" data-testid="system-footer-entity">
          {entity && <span>{entity}</span>}
          {data.contact_email && <a className="text-link hover:underline" href={`mailto:${data.contact_email}`}>{data.contact_email}</a>}
          {contactUrl && <a className="text-link hover:underline" href={contactUrl} target="_blank" rel="noopener noreferrer">{contactUrl}</a>}
        </p>
      )}
    </footer>
  );
}
