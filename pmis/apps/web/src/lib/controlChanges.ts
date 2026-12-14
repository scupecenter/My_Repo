import type { PendingChange } from '@/components/SaveBar';

/**
 * Records what a person changed in the controls of a Settings page (old and new value, with the name of the control) for the save bar's Review list.
 * It listens in the capture phase, so the old value is read just before the page's own handler changes it. It reads only the page's own controls, so
 * every page gets the list without being rewritten. Changes that are not a control (a row added, removed or moved) are not listed here; the bar then
 * names the page instead.
 */
type Entry = { label: string; base: string; read: () => string; el: Element };
const CONTROL = 'input:not([type=password]):not([type=file]):not([type=hidden]), select, textarea, [role=switch], [role=radiogroup]';

const textOf = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

export function labelOf(el: Element): string {
  const own = el.getAttribute('aria-label');
  if (own) return own;
  const by = el.getAttribute('aria-labelledby');
  if (by) { const t = by.split(' ').map((id) => textOf(el.ownerDocument.getElementById(id))).join(' ').trim(); if (t) return t; }
  const id = el.getAttribute('id');
  if (id) { const l = el.ownerDocument.querySelector(`label[for="${CSS.escape(id)}"]`); if (l) return textOf(l).slice(0, 60); }
  const wrap = el.closest('label');
  if (wrap) { const c = wrap.cloneNode(true) as Element; c.querySelectorAll('input,select,textarea,button').forEach((x) => x.remove()); const t = textOf(c); if (t) return t.slice(0, 60); }
  const fs = el.closest('fieldset')?.querySelector('legend');
  if (fs) return textOf(fs).slice(0, 60);
  const row = el.parentElement; const t = textOf(row);
  return (t || el.getAttribute('data-testid') || el.getAttribute('placeholder') || '').slice(0, 60);
}

function reader(el: Element, onOff: [string, string]): () => string {
  if (el.matches('[role=switch]')) return () => (el.getAttribute('aria-checked') === 'true' ? onOff[0] : onOff[1]);
  if (el.matches('[role=radiogroup]')) return () => textOf(el.querySelector('[aria-checked=true]')) || '-';
  if (el instanceof HTMLInputElement && el.type === 'checkbox') return () => (el.checked ? onOff[0] : onOff[1]);
  if (el instanceof HTMLSelectElement) return () => textOf(el.selectedOptions[0]) || el.value;
  const v = el as HTMLInputElement | HTMLTextAreaElement;
  return () => (v.value === '' ? '-' : v.value.length > 60 ? `${v.value.slice(0, 57)}...` : v.value);
}

export function createRecorder(root: HTMLElement, onOff: [string, string], onChange: () => void) {
  const seen = new Map<Element, Entry>();
  let stopped = false;
  let scheduled = false;
  // The old value is noted synchronously in the capture phase, but the owner is told only after the event has
  // finished: telling it during capture re-renders the panel before the page's own handler reads the control,
  // which resets a controlled field (the save bar's reason) back to its previous value and the typed text is lost.
  const notify = () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => { scheduled = false; if (!stopped) onChange(); });
  };
  const note = (t: EventTarget | null) => {
    const hit = (t as Element | null)?.closest?.(CONTROL);
    if (!hit || !root.contains(hit) || hit.closest('[data-sui-skip]')) return;
    const target = hit.closest('[role=radiogroup]') ?? hit;
    if (!seen.has(target)) { const read = reader(target, onOff); seen.set(target, { label: labelOf(target), base: read(), read, el: target }); }
    notify();
  };
  const evs = ['focusin', 'pointerdown', 'keydown'] as const;
  const h = (e: Event) => note(e.target);
  evs.forEach((n) => root.addEventListener(n, h, true));
  // Controls marked data-sui-skip (the save bar itself, whose reason is not a setting change) never notify either.
  const after = (e: Event) => { if (!(e.target as Element | null)?.closest?.('[data-sui-skip]')) notify(); };
  root.addEventListener('input', after, true); root.addEventListener('change', after, true); root.addEventListener('click', after, true);
  return {
    list(): PendingChange[] {
      const out: PendingChange[] = [];
      let i = 0;
      seen.forEach((e) => { if (e.el.isConnected) { const now = e.read(); if (now !== e.base) out.push({ id: `c${i++}`, label: e.label, from: e.base, to: now }); } });
      return out;
    },
    clear() { seen.clear(); },
    stop() { stopped = true; evs.forEach((n) => root.removeEventListener(n, h, true)); root.removeEventListener('input', after, true); root.removeEventListener('change', after, true); root.removeEventListener('click', after, true); },
  };
}
