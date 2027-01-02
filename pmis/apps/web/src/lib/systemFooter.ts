import { SYSTEM_FOOTER_LINK_KEYS, type SystemFooter, type SystemFooterLink, type SystemFooterLinkKey } from '@/api/clientSetup';
import { SYSTEM_IDENTIFIER } from './engines';

/** Footer identity (12230, 12309): the internal code identifier from its one source; never read from settings, branding, or the API response. */
export const systemFooterYear = (now = new Date()): number => now.getFullYear();
export const systemFooterNotice = (now = new Date()): string => `© ${systemFooterYear(now)} ${SYSTEM_IDENTIFIER}`;

export const emptySystemFooterLink = (): SystemFooterLink => ({ visible: true, url: '', title_en: '', title_ar: '', body_en: '', body_ar: '' });

export const defaultSystemFooter = (): SystemFooter => ({
  identifier: SYSTEM_IDENTIFIER,
  year: systemFooterYear(),
  system_version: '',
  responsible_entity_en: '', responsible_entity_ar: '', contact_email: '', contact_url: '',
  jurisdiction_en: '', jurisdiction_ar: '', effective_date: '',
  show_on_login: true, show_in_settings: true, show_in_reports: true,
  links: Object.fromEntries(SYSTEM_FOOTER_LINK_KEYS.map((k) => [k, emptySystemFooterLink()])),
  version: 0,
});

/** Contact-email shape check, linear time: one @, no whitespace, and a dot
 *  inside the domain with a character on both sides. (The equivalent single
 *  regex backtracks super-linearly on long dotted domains.) */
export const isFooterContactEmail = (value: string): boolean => {
  if (/\s/.test(value)) return false;
  const at = value.indexOf('@');
  if (at <= 0 || at !== value.lastIndexOf('@')) return false;
  const domain = value.slice(at + 1);
  const dot = domain.indexOf('.', 1);
  return dot > 0 && dot < domain.length - 1;
};

/** Only https external links are honoured; anything else falls back to the built-in page. */
export const safeFooterUrl = (url: string | undefined): string => {
  const v = (url ?? '').trim();
  return /^https:\/\/[^\s]+$/i.test(v) ? v : '';
};

export const footerLinkHref = (key: SystemFooterLinkKey, link: SystemFooterLink | undefined): string =>
  safeFooterUrl(link?.url) || `/legal/${key.replaceAll('_', '-')}`;

export const footerKeyFromRoute = (route: string | undefined): SystemFooterLinkKey | null => {
  const key = (route ?? '').replaceAll('-', '_');
  return (SYSTEM_FOOTER_LINK_KEYS as readonly string[]).includes(key) ? key as SystemFooterLinkKey : null;
};
