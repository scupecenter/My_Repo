/**
 * E6: what a person typed in a form is kept in this browser while the form is open and offered back if the form is closed or the page is refreshed.
 * Local only (nothing is sent anywhere), one draft per form (its test id), dropped after DRAFT_TTL_MS, never for password or file fields, and
 * removed as soon as the form is saved or the person discards it. Restoring only fills the fields; saving still goes through the form's own path.
 */
export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const KEY = (id: string) => `gsdn.draft.${id}`;
type Fields = Record<string, string>;
interface Stored { at: number; v: Fields }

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

export function saveDraft(id: string, root: HTMLElement, now = Date.now()): void {
  try {
    const v = collectDraft(root);
    if (Object.keys(v).length === 0) localStorage.removeItem(KEY(id));
    else localStorage.setItem(KEY(id), JSON.stringify({ at: now, v } satisfies Stored));
  } catch { /* storage may be blocked; drafts are optional */ }
}

export function loadDraft(id: string, now = Date.now()): Fields | null {
  try {
    const raw = localStorage.getItem(KEY(id));
    if (!raw) return null;
    const s = JSON.parse(raw) as Stored;
    if (!s || typeof s.at !== 'number' || now - s.at > DRAFT_TTL_MS || !s.v || Object.keys(s.v).length === 0) { localStorage.removeItem(KEY(id)); return null; }
    return s.v;
  } catch { return null; }
}

export function clearDraft(id: string): void { try { localStorage.removeItem(KEY(id)); } catch { /* nothing to clear */ } }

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
