import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { API_BASE } from '@/api/client';
import { useUiProductName } from '@/api/settings';
import { buildTitle, DEFAULT_PRODUCT_NAME, pageNameOf } from '@/lib/pageTitle';

/**
 * The browser tab title on every page: "<page name> | <product name>". The page name is the heading of the page on screen (so it follows the
 * language and every route without a second list of names); the product name is the one in Settings > Identity (public read, so the sign-in
 * pages carry it too). The installed-app manifest is pointed at the API manifest that carries the same name.
 */
export function DocumentTitle() {
  const loc = useLocation();
  const q = useUiProductName();
  const product = q.data?.name ?? DEFAULT_PRODUCT_NAME;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const apply = () => { document.title = buildTitle(pageNameOf(document), product); };
    const soon = () => { clearTimeout(timer); timer = setTimeout(apply, 60); };
    apply();
    // a page draws its heading after its data arrives, and a language change redraws it: follow the body (the title element is in the head)
    const mo = new MutationObserver(soon);
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => { mo.disconnect(); clearTimeout(timer); };
  }, [loc.pathname, product]);
  useEffect(() => {
    if (!q.data) return;
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (link) link.href = `${API_BASE}/ui/public/manifest?v=${q.data.version}`;
  }, [q.data]);
  return null;
}
