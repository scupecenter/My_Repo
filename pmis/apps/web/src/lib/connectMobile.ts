/**
 * Connect Mobile (contract 0.15.9732): while the mobile.features switch is on and the location is inside Connect,
 * the page points its manifest link at the Connect Mobile manifest so the store wrappers and the browser install
 * prompt see the Connect identity (name, icons, shortcuts) instead of the field-mode one. Off, or outside Connect,
 * the original manifest link of index.html is restored untouched. Only the first manifest link of the page counts,
 * so the original one is parked (rel "alternate manifest") while the Connect one is linked, and restored after.
 * Nothing is fetched here; the caller passes the state.
 */
const LINK_ID = 'cm-manifest-link';
const BASE_ID = 'cm-base-manifest';

function baseLink(): HTMLLinkElement | null {
  if (typeof document === 'undefined') return null;
  const known = document.querySelector<HTMLLinkElement>(`link#${BASE_ID}`);
  if (known) return known;
  const base = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (base) base.id = BASE_ID;
  return base;
}

export function applyConnectManifest(active: boolean): void {
  const base = baseLink();
  if (typeof document === 'undefined') return;
  let link = document.querySelector<HTMLLinkElement>(`link#${LINK_ID}`);
  if (active) {
    if (base && base.rel === 'manifest') base.rel = 'alternate manifest';
    if (!link) {
      link = document.createElement('link');
      link.id = LINK_ID;
      link.rel = 'manifest';
      link.href = '/connect-mobile.webmanifest';
      document.head.insertBefore(link, base?.nextSibling ?? null);
    }
  } else {
    if (link) link.remove();
    if (base && base.rel !== 'manifest') base.rel = 'manifest';
  }
}

/** True for every path of the Connect module (/connect and what is under it). */
export function isConnectPath(pathname: string): boolean {
  return pathname === '/connect' || pathname.startsWith('/connect/');
}
