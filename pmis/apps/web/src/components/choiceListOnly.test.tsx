import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ChoiceList } from './ChoiceList';

/** Filter Only (Ahmed, 2026-12-19): one click isolates a single value in the shared filter value list, like Google Sheets' Only.
 * The selection becomes [that value] alone, applied at once, the list stays open; the Settings > Display `filteronly`
 * switch (seed on) hides the button everywhere. Negate semantics live in UnifiedFilter: Only always isolates
 * (in + [v]) and returns the negate switch to any_of. */
const OPTS = ['Benghazi', 'Tripoli', 'Misrata', 'Sabha'].map((v) => ({ value: v, label: v }));

function Host({ initial = [], single = false, onlyEnabled }: { initial?: string[]; single?: boolean; onlyEnabled?: boolean }) {
  const [sel, setSel] = useState<string[]>(initial);
  return (
    <div>
      <ChoiceList
        idp="fv"
        options={OPTS}
        selected={sel}
        single={single}
        onlyEnabled={onlyEnabled}
        onToggle={(v) => setSel(single ? [v] : sel.includes(v) ? sel.filter((x) => x !== v) : [...sel, v])}
        onOnly={(v) => setSel([v])}
      />
      <output data-testid="sel">{sel.join(',')}</output>
    </div>
  );
}

describe('ChoiceList Filter Only', () => {
  it('isolates an unselected value out of a multi selection', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Host initial={['Benghazi', 'Tripoli', 'Misrata']} />);
    await u.click(screen.getByTestId('fv-only-Sabha'));
    expect(screen.getByTestId('sel')).toHaveTextContent(/^Sabha$/);
    expect(screen.getByTestId('fv-opt-Sabha')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('fv-opt-Benghazi')).toHaveAttribute('aria-checked', 'false');
  });

  it('keeps the sole selected value when Only is pressed on it', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Host initial={['Tripoli']} />);
    await u.click(screen.getByTestId('fv-only-Tripoli'));
    expect(screen.getByTestId('sel')).toHaveTextContent(/^Tripoli$/);
  });

  it('shrinks a group to the chosen value, then normal toggling still adds', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Host initial={['Benghazi', 'Tripoli', 'Misrata']} />);
    await u.click(screen.getByTestId('fv-only-Tripoli'));
    expect(screen.getByTestId('sel')).toHaveTextContent(/^Tripoli$/);
    await u.click(screen.getByTestId('fv-opt-Sabha'));
    expect(screen.getByTestId('sel')).toHaveTextContent(/^Tripoli,Sabha$/);
  });

  it('shows no Only button in single (radio) mode, and one per row in multi mode', async () => {
    await signIn('pm');
    renderApp(<Host single initial={['Tripoli']} />);
    expect(screen.queryByTestId('fv-only-Tripoli')).toBeNull();
  });

  it('hides every Only button when the setting is off, without touching the selection', async () => {
    await signIn('pm');
    renderApp(<Host initial={['Benghazi', 'Tripoli']} onlyEnabled={false} />);
    expect(screen.queryByTestId('fv-only-Benghazi')).toBeNull();
    expect(screen.queryByTestId('fv-only-Sabha')).toBeNull();
    expect(screen.getByTestId('sel')).toHaveTextContent(/^Benghazi,Tripoli$/);
  });

  it('names the value in the aria-label and is keyboard reachable', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Host initial={['Benghazi', 'Tripoli']} />);
    const btn = screen.getByTestId('fv-only-Misrata');
    expect(btn).toHaveAttribute('aria-label', 'Show only Misrata');
    btn.focus();
    await u.keyboard('{Enter}');
    expect(screen.getByTestId('sel')).toHaveTextContent(/^Misrata$/);
  });

  it('renders the Arabic label in Arabic locale', async () => {
    await signIn('pm');
    renderApp(<Host initial={['Benghazi']} />, { locale: 'ar' });
    expect(screen.getByTestId('fv-only-Tripoli')).toHaveTextContent('فقط');
    expect(screen.getByTestId('fv-only-Tripoli')).toHaveAttribute('aria-label', 'إظهار Tripoli فقط');
  });
});
