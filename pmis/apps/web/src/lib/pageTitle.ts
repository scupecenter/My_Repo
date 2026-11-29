/** The product name shown until the setting is read (and the migration 0920 default). */
export const DEFAULT_PRODUCT_NAME = 'Telecom Site Delivery Workspace';

/** The browser tab title: "<page> | <product name>", or the product name alone when the page has no name. */
export function buildTitle(page: string | null | undefined, product: string): string {
  const p = (page ?? '').replace(/\s+/g, ' ').trim();
  const n = product.trim() || DEFAULT_PRODUCT_NAME;
  return p && p !== n ? `${p} | ${n}` : n;
}

/** The name of the page on screen: the first heading of the main area (h1, else h2), as the person reads it. */
export function pageNameOf(root: ParentNode): string {
  const area = root.querySelector('#main-content') ?? root.querySelector('main') ?? root;
  const h = area.querySelector('h1') ?? area.querySelector('h2');
  return (h?.textContent ?? '').replace(/\s+/g, ' ').trim();
}
