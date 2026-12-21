import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { printCard } from './CardTools';

describe('printing one card with the filter (DB-P15)', () => {
  it('writes the filter above the card for the print and removes it afterwards', () => {
    window.print = vi.fn();
    render(<section data-testid="dash-x"><p>body</p></section>);
    const card = screen.getByTestId('dash-x');
    printCard(card, null, 'Dashboard: PMO · Region: North');
    expect(card.querySelector('[data-print-filter]')?.textContent).toBe('Dashboard: PMO · Region: North');
    window.dispatchEvent(new Event('afterprint'));
    expect(card.querySelector('[data-print-filter]')).toBeNull();
  });
  it('writes no filter line when none is given', () => {
    window.print = vi.fn();
    render(<section data-testid="dash-y">body</section>);
    const card = screen.getByTestId('dash-y');
    printCard(card, null);
    expect(card.querySelector('[data-print-filter]')).toBeNull();
    window.dispatchEvent(new Event('afterprint'));
  });
});
