import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import '@/i18n';
import { NavGadgets } from './NavGadgets';
import { NAV_GADGETS_DEFAULT, isFocusMode, saveNavGadgets, setFocusMode } from '@/lib/navGadgets';

afterEach(() => { localStorage.clear(); setFocusMode(false); document.body.innerHTML = ''; });

describe('NavGadgets', () => {
  it('shows only the focus button by default and enters and leaves focus mode', () => {
    render(<NavGadgets />);
    expect(screen.queryByTestId('nav-top')).toBeNull();
    fireEvent.click(screen.getByTestId('nav-focus'));
    expect(isFocusMode()).toBe(true);
    expect(screen.getByTestId('nav-quick-bar')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(isFocusMode()).toBe(false);
  });
  it('the bar collapses and expands the sections of the page', () => {
    saveNavGadgets({ ...NAV_GADGETS_DEFAULT, quick_bar: true });
    const m = document.createElement('main'); m.innerHTML = '<details open></details><details open></details>'; document.body.appendChild(m);
    render(<NavGadgets />, { container: document.body.appendChild(document.createElement('div')) });
    fireEvent.click(screen.getByTestId('nav-collapse-all'));
    expect([...m.querySelectorAll('details')].every((d) => !d.open)).toBe(true);
    fireEvent.click(screen.getByTestId('nav-expand-all'));
    expect([...m.querySelectorAll('details')].every((d) => d.open)).toBe(true);
  });
  it('shows nothing when every gadget is off', () => {
    saveNavGadgets({ back_to_top: false, focus_mode: false, quick_bar: false, collapse_all: false });
    render(<NavGadgets />);
    expect(screen.queryByTestId('nav-gadgets')).toBeNull();
  });
});
