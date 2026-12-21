import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { SYSTEM_FOOTER_LINK_KEYS, useSystemFooterPublic, type ClientBrandingPublic, type SystemFooterLinkKey } from '@/api/clientSetup';
import { brandingOn, type BrandingSurface } from '@/lib/clientBranding';
import { defaultSystemFooter, footerLinkHref, safeFooterUrl, systemFooterNotice } from '@/lib/systemFooter';

type SystemFooterSurface = 'login' | 'settings' | 'reports';

/**
 * The one standard system footer (12230): © {current year} {internal code identifier}, the eight
 * legal/support links, and the system version. The identifier is read from its one code source
 * and the year is derived; settings only choose the responsible
 * entity, contact details, surfaces, link visibility, external https URLs, and page text.
 */
export function SystemFooter({ surface, compact = false }: { surface: SystemFooterSurface; compact?: boolean }) {
  const { t, i18n } = useTranslation();
  const q = useSystemFooterPublic();
  // No flash: nothing renders until the real footer settings arrive (a hidden surface or hidden link must
  // never appear for a moment); only a failed read falls back to the standard footer.
  if (!q.data && !q.isError) return <footer aria-hidden data-testid="system-footer-loading" className={compact ? 'min-h-4' : 'min-h-10'} />;
  const data = q.data ?? defaultSystemFooter();
  const ar = i18n.language === 'ar';
  const shown = surface === 'login' ? data.show_on_login : surface === 'settings' ? data.show_in_settings : data.show_in_reports;
  if (q.data && !shown) return null;
  const entity = (ar ? data.responsible_entity_ar || data.responsible_entity_en : data.responsible_entity_en || data.responsible_entity_ar).trim();
  const contactUrl = safeFooterUrl(data.contact_url);
  return (
    <footer style={{ paddingTop: 'env(safe-area-inset-top)', paddingLeft: 'env(safe-area-inset-left)', paddingRight: 'env(safe-area-inset-right)', paddingBottom: compact ? 'env(safe-area-inset-bottom)' : 'max(0.75rem, env(safe-area-inset-bottom))' }} className={compact ? 'text-xs text-faint' : 'space-y-2 border-t border-line pt-3 text-center text-xs text-faint'} data-testid="system-footer" data-surface={surface}>
      <nav aria-label={t('systemFooter.nav')} className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
        <span className="font-semibold text-mute" data-testid="system-footer-copyright">{systemFooterNotice()}</span>
        {SYSTEM_FOOTER_LINK_KEYS.map((key: SystemFooterLinkKey) => {
          const link = data.links[key];
          if (q.data && !link) return null;
          if (link && !link.visible) return null;
          const label = (ar ? link?.title_ar || link?.title_en : link?.title_en || link?.title_ar)?.trim() || t(`systemFooter.links.${key}`);
          const href = footerLinkHref(key, link);
          return href.startsWith('https://')
            ? <a key={key} data-testid={`system-footer-${key}`} href={href} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-6 items-center font-semibold text-link hover:underline">{label}</a>
            : <Link key={key} data-testid={`system-footer-${key}`} to={href} className="inline-flex min-h-6 items-center font-semibold text-link hover:underline">{label}</Link>;
        })}
        {data.system_version && <Link to="/legal/version" data-testid="system-footer-version" className="inline-flex min-h-6 items-center font-semibold text-link hover:underline">{t('systemFooter.version', { version: data.system_version })}</Link>}
      </nav>
      {(entity || data.contact_email || contactUrl) && (
        <p className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1" data-testid="system-footer-entity">
          {entity && <span>{entity}</span>}
          {data.contact_email && <a className="inline-flex min-h-6 items-center text-link hover:underline" href={`mailto:${data.contact_email}`}>{data.contact_email}</a>}
          {contactUrl && <a className="inline-flex min-h-6 items-center text-link hover:underline" href={contactUrl} target="_blank" rel="noopener noreferrer">{contactUrl}</a>}
        </p>
      )}
    </footer>
  );
}

/**
 * 10860: the client fingerprint line of one surface — short name, footer text, support email and website —
 * shown only while branding is on and that surface is switched on. The client name itself is the wordmark
 * (useProductNameText); this line carries the rest of the fingerprint beside the standard footer.
 */
export function ClientBrandingLine({ branding, surface, compact = false }: {
  branding: ClientBrandingPublic | null | undefined; surface: BrandingSurface; compact?: boolean;
}) {
  if (!brandingOn(branding, surface)) return null;
  const b = branding!;
  const website = b.website && /^https?:\/\/[^\s]+$/.test(b.website) ? b.website : '';
  const parts = [b.short_name, b.footer_text].map((x) => x?.trim()).filter(Boolean);
  if (!parts.length && !b.support_email && !website) return null;
  return (
    <p className={`flex flex-wrap items-center justify-center gap-x-3 gap-y-1 ${compact ? 'text-xs' : 'text-xs text-faint'}`}
      data-testid="client-branding-line" data-surface={surface}
      style={b.accent_color ? { borderTop: '2px solid var(--client-accent, currentColor)', paddingTop: 4 } : undefined}>
      {parts.map((x, i) => <span key={i} className="font-semibold">{x}</span>)}
      {b.support_email && <a className="inline-flex min-h-6 items-center font-semibold text-link hover:underline" href={`mailto:${b.support_email}`}>{b.support_email}</a>}
      {website && <a className="inline-flex min-h-6 items-center font-semibold text-link hover:underline" href={website} target="_blank" rel="noopener noreferrer">{website}</a>}
    </p>
  );
}
