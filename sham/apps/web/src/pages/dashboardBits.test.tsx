import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import '@/i18n';
import { setDashFormat } from '@/lib/dashFormat';
import { Kpi, num } from './dashboardBits';

describe('Kpi with a figure that is not available (DB-P13)', () => {
  afterEach(() => setDashFormat({ grouping: true, arabicDigits: false }));
  it('is a plain dash with no hint while the option is off', () => {
    render(<MemoryRouter><Kpi title="Done" value={num(null)} testid="k" /></MemoryRouter>);
    expect(screen.getByTestId('k').querySelector('[data-na]')).toBeNull();
  });
  it('says n/a with a hint when the option is on, and 0 stays 0', () => {
    setDashFormat({ grouping: true, arabicDigits: false, na: 'n/a' });
    render(<MemoryRouter><Kpi title="Done" value={num(null)} testid="k" /><Kpi title="Zero" value={num(0)} testid="z" /></MemoryRouter>);
    expect(screen.getByTestId('k').querySelector('[data-na="true"]')).not.toBeNull();
    expect(screen.getByTestId('k').textContent).toContain('n/a');
    expect(screen.getByTestId('z').textContent).toContain('0');
    expect(screen.getByTestId('z').querySelector('[data-na]')).toBeNull();
  });
});
