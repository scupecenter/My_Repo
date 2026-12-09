import { useEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { getExtra } from '@/lib/uiExtras';

const KEY = 'sham.scroll.page.';
const read = (k: string): number => { try { return Number(sessionStorage.getItem(KEY + k) ?? 0) || 0; } catch { return 0; } };
const write = (k: string, y: number): void => { try { sessionStorage.setItem(KEY + k, String(Math.round(y))); } catch { /* ignore */ } };

/**
 * N-114: remembers how far the page was scrolled, per address (path and query), for the session. When the person goes back (the browser Back button or a Back control that
 * uses the history) from a record, a drawer or a site page to a long list, the list comes back where it was. It waits for the content to be tall enough (lists load after the
 * page opens) and gives up after two seconds, so it never fights the person's own scrolling. Only a Back move restores; a new page opens at its own position as before.
 * Switch: Settings > Screens > Interface (remember_scroll, admin default plus "On this device"). Draws nothing; stores only a number in this tab's session storage.
 */
export function ScrollMemory() {
  const loc = useLocation();
  const nav = useNavigationType();
  const key = loc.pathname + loc.search;
  const cur = useRef(key);
  useEffect(() => { cur.current = key; }, [key]);
  useEffect(() => {
    let t = 0;
    const on = () => { window.clearTimeout(t); t = window.setTimeout(() => { if (getExtra('remember_scroll')) write(cur.current, window.scrollY); }, 120); };
    window.addEventListener('scroll', on, { passive: true });
    return () => { window.removeEventListener('scroll', on); window.clearTimeout(t); };
  }, []);
  useEffect(() => {
    if (nav !== 'POP' || loc.hash || !getExtra('remember_scroll')) return;
    const y = read(key);
    if (!y) return;
    let stop = false, moved = false;
    const started = Date.now();
    const onUser = () => { moved = true; };
    window.addEventListener('wheel', onUser, { passive: true, once: true });
    window.addEventListener('touchstart', onUser, { passive: true, once: true });
    const tick = () => {
      if (stop || moved) return;
      const room = document.documentElement.scrollHeight - window.innerHeight;
      if (room >= y || Date.now() - started > 2000) { window.scrollTo(0, Math.min(y, Math.max(room, 0))); if (room >= y) return; }
      if (Date.now() - started <= 2000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return () => { stop = true; window.removeEventListener('wheel', onUser); window.removeEventListener('touchstart', onUser); };
  }, [key, nav, loc.hash]);
  return null;
}
