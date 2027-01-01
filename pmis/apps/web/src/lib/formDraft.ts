import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { ApiError } from '@/api/client';
import { discardDraft, getDraft, saveDraft } from '@/api/views';

/** How long after the last change a draft is saved on the server. Owned here, in lib, so lib never imports from components. */
export const AUTOSAVE_MS = 1500;

/**
 * E6 (R3-6): what a person typed in a form is kept on the server for this user (the drafts store of P10, owner answer Q115; nothing in the
 * browser) and offered back if the form is closed or the page is refreshed. Text-like fields only (never password, file or hidden fields),
 * removed as soon as the form is saved or the person discards it. Restoring only fills the fields; saving still goes through the form's own path.
 */
type Fields = Record<string, string>;

const fieldId = (el: HTMLElement): string | null => el.getAttribute('data-testid') || el.getAttribute('name') || el.id || null;
const fields = (root: HTMLElement) => [...root.querySelectorAll<HTMLInputElement>('input, select, textarea')].filter((el) => {
  const type = (el.getAttribute('type') ?? 'text').toLowerCase();
  return !['password', 'file', 'hidden', 'checkbox', 'radio', 'button', 'submit'].includes(type) && fieldId(el) !== null && !el.disabled;
});

/** The text-like field values of a form, by test id. */
export function collectDraft(root: HTMLElement): Fields {
  const out: Fields = {};
  for (const el of fields(root)) { const id = fieldId(el)!; if (el.value !== '') out[id] = el.value; }
  return out;
}

/** Draft key of a form on the server: kind `form` of the drafts API (P10, Q115), one per user and form. */
export const formDraftKey = (id: string): string => `form.${id.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 200)}`;

/**
 * Server-side draft of a form built from the DOM (P10, owner answer Q115: nothing in localStorage). While the form is open, what was typed is
 * saved on the server for this user a moment after typing stops; the form offers it back (Restore or Discard) when it opens again. `touch` is
 * called on every input, `clear` after a real save or a discard. Same store, retention and size limits as the task and register drawers.
 */
export function useFormDraft(id: string, root: RefObject<HTMLElement | null>, enabled: boolean) {
  const key = formDraftKey(id);
  const [offerOf, setOfferOf] = useState<{ k: string; v: Fields; at: string } | null>(null);
  const [savedOf, setSavedOf] = useState<{ k: string; at: string } | null>(null);
  const [failedOf, setFailedOf] = useState<string | null>(null);
  const base = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    base.current = null;
    if (!enabled) return;
    let live = true;
    getDraft(key).then((d) => {
      const v = d?.payload as Fields | undefined;
      if (live && d && v && Object.keys(v).length > 0) { base.current = d.version; setOfferOf({ k: key, v, at: d.saved_at }); }
    }, () => { /* no offer when the server cannot answer */ });
    return () => { live = false; if (timer.current) clearTimeout(timer.current); };
  }, [key, enabled]);
  const touch = useCallback(() => {
    if (!enabled) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const el = root.current; if (!el) return;
      const v = collectDraft(el);
      if (Object.keys(v).length === 0) { base.current = null; void discardDraft(key).catch((err: unknown) => { console.warn('[draft-discard] failed:', err instanceof Error ? err.name : 'unknown'); return undefined; }); return; }
      saveDraft(key, v, base.current).then((d) => { base.current = d.version; setOfferOf(null); setSavedOf({ k: key, at: d.saved_at }); setFailedOf(null); }, (e: unknown) => {
        setFailedOf(key);
        if (e instanceof ApiError && e.status === 412) getDraft(key).then((d) => { base.current = d?.version ?? null; }, () => undefined);
      });
    }, AUTOSAVE_MS);
  }, [enabled, key, root]);
  const clear = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    setOfferOf(null); setSavedOf(null); setFailedOf(null); base.current = null;
    if (enabled) void discardDraft(key).catch((err: unknown) => { console.warn('[draft-discard] failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
  }, [enabled, key]);
  const offer = offerOf && offerOf.k === key ? offerOf.v : null;
  const offerAt = offerOf && offerOf.k === key ? offerOf.at : null;
  const savedAt = savedOf && savedOf.k === key ? savedOf.at : null;
  return { offer, offerAt, savedAt, error: failedOf === key, touch, clear, dismiss: () => setOfferOf(null) };
}

/** Fills the fields the way typing does (so a controlled form sees the change). Returns how many fields were filled. */
export function restoreDraft(root: HTMLElement, v: Fields): number {
  let n = 0;
  for (const el of fields(root)) {
    const val = v[fieldId(el)!];
    if (val === undefined || el.value === val) continue;
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, val);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    n++;
  }
  return n;
}
