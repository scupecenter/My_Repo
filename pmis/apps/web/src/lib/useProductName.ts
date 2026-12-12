import { useUiProductName } from '@/api/settings';
import { useClientBrandingPublic } from '@/api/clientSetup';
import { brandedName } from '@/lib/clientBranding';

/** The fallback product name until Settings > Identity is read (the migration 0920 default). */
export const DEFAULT_PRODUCT_NAME = 'Sham PMIS';

/**
 * The name a surface shows: the client name while client branding (Settings > Client Setup, migration 10860) is on and
 * that surface is switched on, else the product name (Settings > Identity) for the wordmarks: the sidebar, the sign-in
 * pages and the print header. The default until it is read.
 */
export function useProductNameText(surface: 'login' | 'app' | 'reports' = 'app'): string {
  const q = useUiProductName();
  const b = useClientBrandingPublic();
  return brandedName(b.data, surface, q.data?.name ?? DEFAULT_PRODUCT_NAME);
}
