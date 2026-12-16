import { useUiProductName } from '@/api/settings';
import { useClientBrandingPublic, useClientSetup } from '@/api/clientSetup';
import { brandedName } from '@/lib/clientBranding';

/** The fallback product name until Settings > Identity is read (the migration 0920 default). */
export const DEFAULT_PRODUCT_NAME = 'Telecom Site Delivery Workspace';

/**
 * The name a surface shows: the client name while client branding (Settings > Client Setup, migration 10860) is on and
 * that surface is switched on, else the product name (Settings > Identity) for the wordmarks: the sidebar, the sign-in
 * pages and the print header. The default until it is read.
 */
export function useProductNameText(surface: 'login' | 'app' | 'reports' = 'app'): string {
  const q = useUiProductName();
  // The login surface reads the public door (gated on show_on_login server-side); signed-in surfaces read the
  // branding from the signed-in Client Setup state, so hiding it from login never hides it inside the app.
  const pub = useClientBrandingPublic(surface === 'login');
  const signedIn = useClientSetup(surface !== 'login');
  const b = surface === 'login' ? pub.data : signedIn.data?.branding;
  return brandedName(b, surface, q.data?.name ?? DEFAULT_PRODUCT_NAME);
}
