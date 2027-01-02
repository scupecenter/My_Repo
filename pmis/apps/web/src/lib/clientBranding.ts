import type { ClientBrandingPublic } from '@/api/clientSetup';

export type BrandingSurface = 'login' | 'app' | 'reports';

/** Whether the client fingerprint may show on one surface (branding on and that surface switched on). */
export function brandingOn(b: ClientBrandingPublic | null | undefined, surface: BrandingSurface): boolean {
  if (!b?.enabled) return false;
  return surface === 'login' ? b.show_on_login === true : surface === 'app' ? b.show_in_app === true : b.show_in_reports === true;
}

/**
 * Client branding (Settings > Client Setup, migration 10860): the client fingerprint on the display layer only.
 * While branding is on for this surface, the client colours ride as CSS variables consumed by the shell and
 * sign-in brand marks/panel; a surface switched off (or branding off) removes every trace, so the built-in
 * look and the product name apply exactly as before.
 */
export function applyClientBranding(b: ClientBrandingPublic | null | undefined, surface: BrandingSurface = 'app'): void {
  const root = document.documentElement;
  if (!brandingOn(b, surface)) {
    root.removeAttribute('data-client-branding');
    root.style.removeProperty('--client-primary');
    root.style.removeProperty('--client-accent');
    return;
  }
  root.setAttribute('data-client-branding', 'on');
  if (b!.primary_color) root.style.setProperty('--client-primary', b!.primary_color);
  else root.style.removeProperty('--client-primary');
  if (b!.accent_color) root.style.setProperty('--client-accent', b!.accent_color);
  else root.style.removeProperty('--client-accent');
}

/** The name a surface shows: the client name while branding is on and that surface is switched on, else the product name. */
export function brandedName(b: ClientBrandingPublic | null | undefined, surface: BrandingSurface, productName: string): string {
  if (!b?.client_name || !brandingOn(b, surface)) return productName;
  return b.client_name;
}
