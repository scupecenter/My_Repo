import { useUiProductName } from '@/api/settings';
import { DEFAULT_PRODUCT_NAME } from '@/lib/pageTitle';

/** The product name (Settings > Identity) for the wordmarks: the sidebar, the sign-in pages and the print header. The default until it is read. */
export function useProductNameText(): string {
  const q = useUiProductName();
  return q.data?.name ?? DEFAULT_PRODUCT_NAME;
}
