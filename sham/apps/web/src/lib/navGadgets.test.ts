import { afterEach, describe, expect, it } from 'vitest';
import { NAV_GADGETS_DEFAULT, NAV_GADGETS_KEY, loadNavGadgets, sanitizeNavGadgets, saveNavGadgets, setAllSections, setFocusMode, isFocusMode } from './navGadgets';

afterEach(() => { localStorage.clear(); setFocusMode(false); });

describe('navigation gadgets', () => {
  it('starts with the defaults and ignores bad data', () => {
    expect(loadNavGadgets()).toEqual(NAV_GADGETS_DEFAULT);
    expect(sanitizeNavGadgets({ back_to_top: 'yes', quick_bar: true, other: true })).toEqual({ ...NAV_GADGETS_DEFAULT, quick_bar: true });
    expect(sanitizeNavGadgets([1])).toEqual(NAV_GADGETS_DEFAULT);
  });
  it('saves the choice in this browser', () => {
    saveNavGadgets({ ...NAV_GADGETS_DEFAULT, back_to_top: false });
    expect(JSON.parse(localStorage.getItem(NAV_GADGETS_KEY) ?? '{}').back_to_top).toBe(false);
    expect(loadNavGadgets().back_to_top).toBe(false);
  });
  it('focus mode sets and clears the page flag', () => {
    setFocusMode(true); expect(isFocusMode()).toBe(true);
    setFocusMode(false); expect(isFocusMode()).toBe(false);
  });
  it('collapses and expands every section and counts the changes', () => {
    document.body.innerHTML = '<details open></details><details></details><details open></details>';
    expect(setAllSections(document, false)).toBe(2);
    expect(setAllSections(document, true)).toBe(3);
    expect(setAllSections(document, true)).toBe(0);
  });
});
