import { useEffect } from 'react';
import { isTyping } from './shortcuts';
import { motionReduced } from './motion';

/** DB-P14 (migration 1075): the cards of the dashboard in reading order (sections with a label, in the page). */
export const dashCards = (root: ParentNode = document): HTMLElement[] =>
  Array.from(root.querySelectorAll<HTMLElement>('[data-testid="page-dashboard"] section.card[aria-label]')).filter((el) => !el.closest('[hidden]') && getComputedStyle(el).display !== 'none');

/** The index of the card to move to from the current one (-1 when none has focus yet). Pure, so it can be tested. */
export function nextCard(current: number, count: number, dir: 1 | -1): number {
  if (count === 0) return -1;
  if (current < 0) return dir === 1 ? 0 : count - 1;
  return Math.max(0, Math.min(count - 1, current + dir));
}

/** J / K move the focus to the next / previous card and bring it into view (no smooth scrolling when motion is reduced). */
export function useDashCardKeys(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      const k = e.key.toLowerCase();
      if (k !== 'j' && k !== 'k') return;
      const cards = dashCards();
      const active = document.activeElement as HTMLElement | null;
      const cur = cards.findIndex((c) => c === active || (!!active && c.contains(active)));
      const i = nextCard(cur, cards.length, k === 'j' ? 1 : -1);
      if (i < 0) return;
      e.preventDefault();
      const el = cards[i];
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'start', behavior: motionReduced() ? 'auto' : 'smooth' });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [on]);
}

/** A still dashboard: while the page is open the existing reduced-motion rule (html[data-motion="reduced"]) is on; the person's own choice is left as it was. */
export function useDashStill(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    if (root.getAttribute('data-motion') === 'reduced') return;
    root.setAttribute('data-motion', 'reduced');
    return () => { if (root.getAttribute('data-motion') === 'reduced') root.removeAttribute('data-motion'); };
  }, [on]);
}
