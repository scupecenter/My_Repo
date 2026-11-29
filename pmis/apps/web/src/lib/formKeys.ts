import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

/**
 * E10 keyboard flow, in one place. Forms (dialogs and inline panels): Enter in a one-line field moves to the next field, Ctrl+Enter and Ctrl+S save.
 * Pages: Ctrl+S presses the page's own Save button. Esc with a confirm when something was typed is the unsaved guard (lib/unsavedGuard). Nothing here
 * saves by itself: every key only presses the button the person could press, so approvals, locks, reasons and rights apply exactly as for a click.
 */
const ONE_LINE = new Set(['text', 'number', 'date', 'email', 'tel', 'url', 'password', 'search', 'time', 'datetime-local', 'month']);
const FIELD = 'input:not([type=hidden]):not([disabled]):not([type=checkbox]):not([type=radio]), select:not([disabled]), textarea:not([disabled])';

/** The fields of a form in tab order, visible ones only. */
export function fieldsOf(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FIELD)].filter((el) => el.tabIndex >= 0 && !el.closest('[hidden]'));
}

/** The field after (dir 1) or before (dir -1) `el` inside `root`, or null at the end. */
export function neighbourField(root: HTMLElement, el: HTMLElement, dir: 1 | -1 = 1): HTMLElement | null {
  const list = fieldsOf(root);
  const i = list.indexOf(el);
  return i < 0 ? null : (list[i + dir] ?? null);
}

/** True for a plain Enter in a one-line field that is not a picker (a picker uses Enter to choose). */
export function isAdvanceKey(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing'>, target: EventTarget | null): boolean {
  if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing) return false;
  const el = target as HTMLInputElement | null;
  if (!el || el.tagName !== 'INPUT' || el.getAttribute('role') === 'combobox') return false;
  return ONE_LINE.has((el.type || 'text').toLowerCase());
}

/** Key handler for a form root. `submit` is the same function the Save button runs. Returns true when the key was used. */
export function formKeys(e: ReactKeyboardEvent<HTMLElement>, submit: () => void): boolean {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && (e.key === 'Enter' || e.key.toLowerCase() === 's')) { e.preventDefault(); e.stopPropagation(); submit(); return true; }
  if (isAdvanceKey(e.nativeEvent, e.target)) {
    const next = neighbourField(e.currentTarget, e.target as HTMLElement);
    if (next) { e.preventDefault(); next.focus(); return true; }
  }
  return false;
}

/** Ctrl+S on a page: press the page's Save button (the accent button whose test id ends in -save), unless it is disabled or sits in a dialog (the dialog has its own). */
export function pageSave(doc: Document = document): boolean {
  const open = doc.querySelector('[role=dialog][data-state=open]');
  if (open) return false;
  const btn = [...doc.querySelectorAll<HTMLButtonElement>('button.btn-accent[data-testid$="-save"]')].find((b) => !b.disabled && !b.closest('[hidden]'));
  if (!btn) return false;
  btn.click();
  return true;
}
