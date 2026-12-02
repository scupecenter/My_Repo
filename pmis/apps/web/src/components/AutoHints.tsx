import { useEffect } from 'react';

/**
 * Hover hints everywhere (owner request 2026-11-26; DAY1-2: every button, not only icon-only ones). Native `title` is the system default for a hover hint.
 * A control (button, link, tab) with no hint of its own gets one: its `aria-label` if it has one, else its visible text (so a short or cut-off label is
 * shown in full). It never replaces words someone wrote: a control with its own `title`, or inside a `Tip` (marked `data-has-tip`), is left alone.
 * The hint is given when the pointer or the keyboard reaches the control, and by a light sweep of the page when it changes, so a disabled button
 * (which gets no pointer events) has its hint too. Nothing is read from or written to the server.
 */
const MAX = 120;
const SELECTOR = 'button, a[href], [role="button"], [role="tab"]';

export function hintFor(el: Element): string {
  const name = el.getAttribute('aria-label')?.trim();
  if (name) return name;
  const txt = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  return txt.length > MAX ? `${txt.slice(0, MAX - 1)}…` : txt;
}

function give(el: Element | null) {
  if (!el || el.hasAttribute('title') || el.hasAttribute('data-has-tip') || el.closest('[data-has-tip]')) return;
  const h = hintFor(el);
  if (h) el.setAttribute('title', h);
}

export function AutoHints() {
  useEffect(() => {
    const on = (e: Event) => { if (e.target instanceof Element) give(e.target.closest(SELECTOR)); };
    const sweep = () => document.querySelectorAll(SELECTOR).forEach((el) => give(el));
    let raf = 0;
    const later = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; sweep(); }); };
    const mo = new MutationObserver(later);
    mo.observe(document.body, { childList: true, subtree: true });
    sweep();
    document.addEventListener('pointerover', on, true);
    document.addEventListener('focusin', on, true);
    return () => { mo.disconnect(); if (raf) cancelAnimationFrame(raf); document.removeEventListener('pointerover', on, true); document.removeEventListener('focusin', on, true); };
  }, []);
  return null;
}
