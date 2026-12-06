import { useEffect } from 'react';
import i18n from 'i18next';

/**
 * Hover hints everywhere (owner request 2026-11-26; DAY1-2: every button, not only icon-only ones). Native `title` is the system default for a hover hint.
 * A control (button, link, tab) whose `aria-label` names it beyond its visible text, or that has a state to report (on or off, open or closed, or not
 * available at the moment), gets a hint; a hint that would only repeat the visible label adds nothing and is skipped. It never replaces words someone
 * wrote: a control with its own `title`, or inside a `Tip` (marked `data-has-tip`), is left alone. Hints the component writes are marked
 * (`data-auto-hint`) so they are refreshed when the state, the label or the language changes; written titles are never touched. The hint is given when
 * the pointer or the keyboard reaches the control, and a light sweep follows page changes, on the added or changed nodes of the observer records only,
 * never the whole page again. Nothing is read from or written to the server.
 */
const MAX = 120;
const SELECTOR = 'button, a[href], [role="button"], [role="tab"]';
const MARK = 'data-auto-hint';
const WATCHED = ['aria-label', 'aria-pressed', 'aria-checked', 'aria-expanded', 'aria-disabled', 'disabled'];

/** The name of the control, then what it does now: switched on or off, open or closed, or not available at the moment. */
export function hintFor(el: Element): string {
  const label = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  const name = el.getAttribute('aria-label')?.trim();
  const state = (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true' ? i18n.t('hints.unavailable')
    : el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-checked') === 'true' ? i18n.t('hints.on')
    : el.getAttribute('aria-pressed') === 'false' || el.getAttribute('aria-checked') === 'false' ? i18n.t('hints.off')
    : el.getAttribute('aria-expanded') === 'true' ? i18n.t('hints.open')
    : el.getAttribute('aria-expanded') === 'false' ? i18n.t('hints.closed') : '';
  if (!state && (!name || name === label)) return '';   // a hint that only repeats the visible label adds nothing, unless a state is added
  const raw = name || label;
  const base = raw.length > MAX ? `${raw.slice(0, MAX - 1)}…` : raw;
  if (!base) return '';
  return state ? `${base} (${state})` : base;
}

function give(el: Element | null) {
  if (!el || el.hasAttribute('data-has-tip') || el.closest('[data-has-tip]')) return;
  const own = el.hasAttribute(MARK);
  if (el.hasAttribute('title') && !own) return;   // words someone wrote are left alone
  const h = hintFor(el);
  if (h) {
    if (el.getAttribute('title') !== h) el.setAttribute('title', h);
    if (!own) el.setAttribute(MARK, '');
  } else if (own) {                               // the state or the name that earned the hint is gone
    el.removeAttribute('title');
    el.removeAttribute(MARK);
  }
}

/** Gives the hint to the control the node is or sits in, and to every control inside it (an added subtree). */
function giveTree(node: Element) {
  give(node.closest(SELECTOR));
  node.querySelectorAll(SELECTOR).forEach(give);
}

export function AutoHints() {
  useEffect(() => {
    const on = (e: Event) => { if (e.target instanceof Element) give(e.target.closest(SELECTOR)); };
    const sweep = () => document.querySelectorAll(SELECTOR).forEach((el) => give(el));
    let raf = 0;
    const pending = new Set<Element>();
    const flush = () => { raf = 0; const nodes = [...pending]; pending.clear(); nodes.forEach(giveTree); };
    const later = (nodes: Element[]) => { nodes.forEach((n) => pending.add(n)); if (!raf) raf = requestAnimationFrame(() => { flush(); }); };
    // only the added or changed nodes of the records, never the whole page again; `title` and the marker are not watched, so writing a hint never loops
    const mo = new MutationObserver((records) => {
      const nodes: Element[] = [];
      for (const r of records) {
        if (r.type === 'attributes') nodes.push(r.target as Element);
        else r.addedNodes.forEach((n) => { if (n instanceof Element) nodes.push(n); });
      }
      if (nodes.length) later(nodes);
    });
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: WATCHED });
    sweep();
    i18n.on('languageChanged', sweep);
    document.addEventListener('pointerover', on, true);
    document.addEventListener('focusin', on, true);
    return () => {
      mo.disconnect();
      if (raf) cancelAnimationFrame(raf);
      i18n.off('languageChanged', sweep);
      document.removeEventListener('pointerover', on, true);
      document.removeEventListener('focusin', on, true);
    };
  }, []);
  return null;
}
