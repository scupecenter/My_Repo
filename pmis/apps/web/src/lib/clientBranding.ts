import type { ClientBrandingPublic, ClientDefaultTheme, ClientFontFamily } from '@/api/clientSetup';

export type BrandingSurface = 'login' | 'app' | 'reports';

/** Whether the client fingerprint may show on one surface (branding on and that surface switched on). */
export function brandingOn(b: ClientBrandingPublic | null | undefined, surface: BrandingSurface): boolean {
  if (!b?.enabled) return false;
  return surface === 'login' ? b.show_on_login === true : surface === 'app' ? b.show_in_app === true : b.show_in_reports === true;
}

/**
 * The client fonts of Settings > Client Setup (migration 12612): curated stacks shipped with the product,
 * so activation needs no code and no external font is ever fetched. `default` is the built-in --font token
 * (styles/tokens.css) and carries no override, so the built-in look applies exactly as before.
 */
export const CLIENT_FONT_STACKS: Record<Exclude<ClientFontFamily, 'default'>, string> = {
  arabic_first: '"IBM Plex Sans Arabic","IBM Plex Sans","Segoe UI",system-ui,sans-serif',
  system: 'system-ui,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif',
  serif: 'Georgia,"Times New Roman","Noto Naskh Arabic",serif',
};
export const CLIENT_FONT_FAMILIES: readonly ClientFontFamily[] = ['default', 'arabic_first', 'system', 'serif'];
export const CLIENT_DEFAULT_THEMES: readonly ClientDefaultTheme[] = ['user', 'light', 'dark', 'system'];

/** The built-in branding: what "reset to default" saves (through the same audited save, with a reason). */
export const CLIENT_BRANDING_DEFAULTS = {
  enabled: false, client_name: '', short_name: '', primary_color: '', accent_color: '',
  font_family: 'default', default_theme: 'user',
  show_on_login: true, show_in_app: true, show_in_reports: true, show_in_emails: true,
  footer_text: '', support_email: '', website: '',
} as const;

/** Readable ink on the client primary colour: white on a dark primary, near-black on a light one. */
export function clientPrimaryInk(hex: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return '#ffffff';
  const n = Number.parseInt(m[1]!, 16);
  const lin = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return lum > 0.35 ? '#161616' : '#ffffff';
}

const SEMANTIC_VARS = ['--accent', '--accentHover', '--accentInk', '--accentSoft', '--accentText', '--primary', '--primaryHover', '--primaryInk', '--sideMark'] as const;

function paintTheme(t: 'light' | 'dark'): void {
  if (t === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
  else document.documentElement.removeAttribute('data-theme');
}

/**
 * The client default theme (12612): the theme a person with no choice of their own starts in. An explicit
 * personal choice (this browser's sham.theme or the follow-device switch) always wins, so this paints only
 * while no personal choice exists, never stores anything as the person's choice, and removing the branding
 * repaints the personal/built-in theme.
 */
function applyClientDefaultTheme(theme: ClientDefaultTheme | undefined): void {
  const root = document.documentElement;
  let personal: string | null = null;
  let followsDevice = false;
  try { personal = localStorage.getItem('workspace.theme'); followsDevice = localStorage.getItem('workspace.theme.system') === '1'; } catch { /* storage blocked: treat as no personal choice */ }
  if (!theme || theme === 'user' || personal !== null || followsDevice) {
    if (root.getAttribute('data-client-theme') !== null) {
      root.removeAttribute('data-client-theme');
      paintTheme(personal === 'dark' ? 'dark' : 'light');
    }
    return;
  }
  const t = theme === 'system'
    ? (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : theme;
  root.setAttribute('data-client-theme', t);
  paintTheme(t);
}

/**
 * Client branding (Settings > Client Setup, migrations 10860 + 12612): the client fingerprint on the
 * display layer only. While branding is on for this surface, the client primary colour rides the semantic
 * accent tokens (one token set for every surface; the status colours never change), the accent colour and
 * the client font ride their variables, and the client default theme paints for people with no own choice.
 * A surface switched off (or branding off, or a reset to the defaults) removes every trace, so the built-in
 * look and the product name apply exactly as before.
 */
export function applyClientBranding(b: ClientBrandingPublic | null | undefined, surface: BrandingSurface = 'app'): void {
  const root = document.documentElement;
  if (!brandingOn(b, surface)) {
    root.removeAttribute('data-client-branding');
    root.removeAttribute('data-client-font');
    for (const v of ['--client-primary', '--client-accent', '--font', ...SEMANTIC_VARS]) root.style.removeProperty(v);
    applyClientDefaultTheme(undefined);
    return;
  }
  root.setAttribute('data-client-branding', 'on');
  if (b!.primary_color) {
    root.style.setProperty('--client-primary', b!.primary_color);
    // The primary colour is the semantic accent of the owned design system: buttons, links and marks
    // follow the client, with soft/text shades mixed from the live card/ink tokens so dark stays readable.
    root.style.setProperty('--accent', b!.primary_color);
    root.style.setProperty('--accentHover', b!.primary_color);
    root.style.setProperty('--accentInk', clientPrimaryInk(b!.primary_color));
    root.style.setProperty('--accentSoft', `color-mix(in oklch, ${b!.primary_color} 14%, var(--card))`);
    root.style.setProperty('--accentText', `color-mix(in oklch, ${b!.primary_color} 62%, var(--ink))`);
    root.style.setProperty('--primary', b!.primary_color);
    root.style.setProperty('--primaryHover', b!.primary_color);
    root.style.setProperty('--primaryInk', clientPrimaryInk(b!.primary_color));
    root.style.setProperty('--sideMark', b!.primary_color);
  } else {
    root.style.removeProperty('--client-primary');
    for (const v of SEMANTIC_VARS) root.style.removeProperty(v);
  }
  if (b!.accent_color) root.style.setProperty('--client-accent', b!.accent_color);
  else root.style.removeProperty('--client-accent');
  const font = b!.font_family;
  if (font && font !== 'default' && font in CLIENT_FONT_STACKS) {
    root.setAttribute('data-client-font', font);
    root.style.setProperty('--font', CLIENT_FONT_STACKS[font]);
  } else {
    root.removeAttribute('data-client-font');
    root.style.removeProperty('--font');
  }
  applyClientDefaultTheme(b!.default_theme);
}

/** The name a surface shows: the client name while branding is on and that surface is switched on, else the product name. */
export function brandedName(b: ClientBrandingPublic | null | undefined, surface: BrandingSurface, productName: string): string {
  if (!b?.client_name || !brandingOn(b, surface)) return productName;
  return b.client_name;
}
