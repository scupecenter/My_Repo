import { useEffect } from 'react';
import type { NavigateFunction } from 'react-router-dom';

/**
 * C2-4 (item: Ctrl+S to save from any settings page + shortcut to open settings).
 *
 * Two shortcuts, web only (there is no keyboard on mobile, so the visible Save button keeps its
 * behaviour there, and this is documented in the list):
 * - Ctrl/Cmd+S saves the current settings page.
 * - Ctrl/Cmd+, opens the Settings home page.
 *
 * Saving goes through the page's own Save button, never around it: the button opens the reason
 * dialog (FormDialog) exactly as a mouse click does, so the save writes the same audit row, with
 * the same reason rule and the same step-up, as any other save. A page marks its primary save
 * button with `data-settings-save`; any other enabled save button whose testid ends in `-save`
 * is the fallback. Buttons inside an open dialog are never triggered: when a reason dialog is
 * already open, its own Save button is the one the user is about to press. The shortcut works
 * only where the user may edit (a view-only page has no enabled save button, so nothing happens)
 * and opens Settings only where the user may view it (the Settings routes guard that).
 *
 * A page that saves without a button can listen for `settings:save-request` instead, or use
 * `useSettingsSaveShortcut` to register an explicit handler.
 */

export const SETTINGS_HOME_PATH = '/admin/settings/all';
export const SETTINGS_SAVE_EVENT = 'settings:save-request';

/** Ctrl/Cmd+S (not a repeat): the browser's save-page dialog must never appear on a Settings page. */
export function matchesSaveShortcut(e: KeyboardEvent): boolean {
  return (e.ctrlKey || e.metaKey) && !e.repeat && e.key.toLowerCase() === 's';
}

/** Ctrl/Cmd+, (VS Code style): opens the Settings home page. */
export function matchesOpenSettingsShortcut(e: KeyboardEvent): boolean {
  return (e.ctrlKey || e.metaKey) && !e.repeat && e.key === ',';
}

function insideDialog(el: Element): boolean {
  return !!el.closest('[role="dialog"], [aria-modal="true"]');
}

/**
 * The page's primary save button: an explicitly marked one first, then any enabled save button
 * (`data-testid` ending in `-save`) outside an open dialog, in document order.
 */
export function findSettingsSaveButton(root: ParentNode = document): HTMLButtonElement | null {
  const candidates = [...root.querySelectorAll<HTMLButtonElement>(
    'button[data-settings-save]:not([disabled]), button[data-testid$="-save"]:not([disabled])',
  )];
  return candidates.find((b) => !insideDialog(b)) ?? null;
}

/** Lets a page without a save button answer Ctrl+S itself. */
export function requestSettingsSave(): void {
  window.dispatchEvent(new CustomEvent(SETTINGS_SAVE_EVENT));
}

/** Runs the save for the current settings page: the save button, or the event for button-less pages. */
export function saveCurrentSettingsPage(): boolean {
  const button = findSettingsSaveButton();
  if (button) { button.click(); return true; }
  requestSettingsSave();
  return false;
}

/**
 * The keyboard shortcuts of every Settings page. Mount once in the Settings layout, so the
 * shortcuts work from any settings page and nowhere else.
 */
export function useSettingsShortcuts(navigate: NavigateFunction): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (matchesSaveShortcut(e)) {
        e.preventDefault();
        saveCurrentSettingsPage();
      } else if (matchesOpenSettingsShortcut(e)) {
        e.preventDefault();
        navigate(SETTINGS_HOME_PATH);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate]);
}

/** A page that saves without a button registers its own Ctrl+S handler here. */
export function useSettingsSaveShortcut(onSave: () => void, enabled = true): void {
  useEffect(() => {
    if (!enabled) return undefined;
    const onRequest = () => onSave();
    window.addEventListener(SETTINGS_SAVE_EVENT, onRequest);
    return () => window.removeEventListener(SETTINGS_SAVE_EVENT, onRequest);
  }, [enabled, onSave]);
}
