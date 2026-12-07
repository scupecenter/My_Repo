import { useUiProductName } from '@/api/settings';

/** The fallback product name until Settings > Identity is read (the migration 0920 default). */
export const DEFAULT_PRODUCT_NAME = 'Telecom Site Delivery Workspace';

/** The product name (Settings > Identity) for the wordmarks: the sidebar, the sign-in pages and the print header. The default until it is read. */
export function useProductNameText(): string {
  const q = useUiProductName();
  return q.data?.name ?? DEFAULT_PRODUCT_NAME;
}
