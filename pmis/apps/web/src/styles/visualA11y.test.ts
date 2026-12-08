import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Report 1 visual findings V1, V5, V8 and V9: the guards live in src/styles/index.css. */
const css = () => readFileSync('src/styles/index.css', 'utf8');

describe('visual review remediations', () => {
  it('V1: every pointer target is at least 24px, checkboxes and radios included', () => {
    expect(css()).toMatch(/input\[type='checkbox'\], input\[type='radio'\][^\n]*min-height: 24px; min-width: 24px/);
  });
  it('V5: dialogs and fieldsets can not overflow a narrow or Arabic mobile viewport', () => {
    expect(css()).toMatch(/dialog, \[role='dialog'\], fieldset \{ max-width: 100vw/);
  });
  it('V8: a native date field is legible in the dark theme', () => {
    expect(css()).toMatch(/\[data-theme='dark'\] input\[type='date'\] \{ color-scheme: dark/);
    expect(css()).toMatch(/::-webkit-calendar-picker-indicator \{ filter: invert\(0\.85\)/);
  });
  it('V9: a link inside prose is underlined, never told by colour alone', () => {
    expect(css()).toMatch(/p a\[href\], td a\[href\], dd a\[href\] \{ text-decoration: underline/);
  });
});
