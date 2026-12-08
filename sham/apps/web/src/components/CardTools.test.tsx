import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { CardToolsHost, printCard } from './CardTools';
import { getNote, setNote } from '@/lib/cardNotes';

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe('Dashboard card tools', () => {
  it('keeps a note per user and card, trims it, and removes it when empty', () => {
    expect(getNote('u1', 'dash-kpi-sites')).toBeNull();
    setNote('u1', 'dash-kpi-sites', '  check with PMO  ');
    expect(getNote('u1', 'dash-kpi-sites')?.text).toBe('check with PMO');
    expect(getNote('u2', 'dash-kpi-sites')).toBeNull();
    setNote('u1', 'dash-kpi-sites', '   ');
    expect(getNote('u1', 'dash-kpi-sites')).toBeNull();
  });
  it('printing marks only that card, adds its note, and cleans up after the dialog', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const c = document.createElement('section'); document.body.appendChild(c);
    printCard(c, 'seen on 29 Nov');
    expect(print).toHaveBeenCalled();
    expect(c).toHaveAttribute('data-print-card'); expect(c.querySelector('[data-print-note]')?.textContent).toBe('seen on 29 Nov');
    window.dispatchEvent(new Event('afterprint'));
    expect(c).not.toHaveAttribute('data-print-card'); expect(c.querySelector('[data-print-note]')).toBeNull();
    expect(document.documentElement).not.toHaveAttribute('data-printing-card');
  });
  it('shows the tools on a hovered card, saves a note and prints with it', () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    document.body.innerHTML = '<div data-testid="page-dashboard"><section class="card" data-testid="dash-kpi-sites"><span id="in">x</span></section></div>';
    render(<CardToolsHost userId="u1" />, { container: document.body.appendChild(document.createElement('div')) });
    fireEvent.pointerOver(document.getElementById('in')!);
    expect(screen.getByTestId('card-tools')).toHaveAttribute('data-card', 'dash-kpi-sites');
    fireEvent.click(screen.getByTestId('card-note-btn'));
    fireEvent.change(screen.getByTestId('card-note-text'), { target: { value: 'ask Ops' } });
    fireEvent.click(screen.getByTestId('card-note-save'));
    expect(getNote('u1', 'dash-kpi-sites')?.text).toBe('ask Ops');
    fireEvent.click(screen.getByTestId('card-pdf-btn'));
    expect(print).toHaveBeenCalled();
    expect(document.querySelector('[data-print-note]')?.textContent).toBe('ask Ops');
  });
});
