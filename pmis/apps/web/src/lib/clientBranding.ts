import type { ClientBrandingPublic } from '@/api/clientSetup';

/**
 * Client branding (Settings > Client Setup, migration 10860): the client fingerprint on the display layer only.
 * While branding is on, the client colours ride as CSS variables and the client name replaces the product name on the
 * surfaces the admin switched on. Off (the default) removes every trace, so the built-in look applies exactly as before.
 */
export function applyClientBranding(b: ClientBrandingPublic | null | undefined): void {
  const root = document.documentElement;
  if (!b?.enabled) {
    root.removeAttribute('data-client-branding');
    root.style.removeProperty('--client-primary');
    root.style.removeProperty('--client-accent');
    return;
  }
  root.setAttribute('data-client-branding', 'on');
  if (b.primary_color) root.style.setProperty('--client-primary', b.primary_color);
  else root.style.removeProperty('--client-primary');
  if (b.accent_color) root.style.setProperty('--client-accent', b.accent_color);
  else root.style.removeProperty('--client-accent');
}

/** The name a surface shows: the client name while branding is on and that surface is switched on, else the product name. */
export function brandedName(b: ClientBrandingPublic | null | undefined, surface: 'login' | 'app' | 'reports', productName: string): string {
  if (!b?.enabled || !b.client_name) return productName;
  const on = surface === 'login' ? b.show_on_login : surface === 'app' ? b.show_in_app : b.show_in_reports;
  return on ? b.client_name : productName;
}
