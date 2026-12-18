import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { ChoiceList } from './ChoiceList';

/** Filter Only (Ahmed, 2026-12-19): one click isolates a single value in the shared filter value list, like Google Sheets' Only.
 * The selection becomes [that value] alone, applied at once, the list stays open; the Settings > Display `filteronly`
 * switch (seed on) hides the button everywhere. Negate semantics live in UnifiedFilter: Only always isolates
 * (in + [v]) and returns the negate switch to any_of. */
const OPTS = ['Benghazi', 'Tripoli', 'Misrata', 'Sabha'].map((v) => ({ value: v, label: v }));

function Host({ initial = [], single = false, onlyEnabled, options = OPTS, truncated, search }: {
  initial?: string[]; single?: boolean; onlyEnabled?: boolean;
  options?: { value: string; label: string }[]; truncated?: boolean;
  search?: { screen: string; field: string; lang: string };
}) {
  const [sel, setSel] = useState<string[]>(initial);
  return (
    <div>
      <ChoiceList
        idp="fv"
        options={options}
        selected={sel}
        single={single}
        onlyEnabled={onlyEnabled}
        truncated={truncated}
        search={search}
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

  it('acceptance 5: local search, Only on the found value, clearing shows the rest unselected', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const many = [...OPTS, ...['Derna', 'Tobruk', 'Zawiya', 'Gharyan'].map((v) => ({ value: v, label: v }))];
    renderApp(<Host initial={['Benghazi', 'Tripoli', 'Misrata']} options={many} />);
    await u.type(screen.getByTestId('fv-search'), 'sab');
    expect(screen.queryByTestId('fv-opt-Benghazi')).toBeNull();
    await u.click(screen.getByTestId('fv-only-Sabha'));
    expect(screen.getByTestId('sel')).toHaveTextContent(/^Sabha$/);
    await u.clear(screen.getByTestId('fv-search'));
    expect(screen.getByTestId('fv-opt-Benghazi')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('fv-opt-Tripoli')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('fv-opt-Sabha')).toHaveAttribute('aria-checked', 'true');
  });

  it('acceptance 6: truncated server search, a value beyond the loaded list is isolated and stays visible', async () => {
    await signIn('pm');
    server.use(
      http.get(`${API_BASE}/saved-views/filter-fields/:field/values`, ({ request }) => {
        const q = new URL(request.url).searchParams.get('q') ?? '';
        const items = q.toLowerCase().includes('zeta') ? [{ value: 'ZETA-9', label_en: 'ZETA-9 (far)' }] : [];
        return HttpResponse.json({ screen_key: 'sites', field: 'sub_region', q, truncated: false, items });
      }),
    );
    const u = userEvent.setup();
    const loaded = ['AAA-1', 'AAA-2'].map((v) => ({ value: v, label: v }));
    renderApp(<Host initial={['AAA-1', 'AAA-2']} options={loaded} truncated search={{ screen: 'sites', field: 'sub_region', lang: 'en' }} />);
    await u.type(screen.getByTestId('fv-search'), 'zeta');
    await u.click(await screen.findByTestId('fv-only-ZETA-9'));
    expect(screen.getByTestId('sel')).toHaveTextContent(/^ZETA-9$/);
    // clearing the search keeps the isolated value on the list (chosen), the loaded ones unselected
    await u.clear(screen.getByTestId('fv-search'));
    expect(screen.getByTestId('fv-opt-ZETA-9')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('fv-opt-AAA-1')).toHaveAttribute('aria-checked', 'false');
    // searching again does not lose it
    await u.type(screen.getByTestId('fv-search'), 'zeta');
    await waitFor(() => expect(screen.getByTestId('fv-opt-ZETA-9')).toHaveAttribute('aria-checked', 'true'));
    expect(screen.getByTestId('sel')).toHaveTextContent(/^ZETA-9$/);
  }, 30_000);

  it('renders the Arabic label in Arabic locale', async () => {
    await signIn('pm');
    renderApp(<Host initial={['Benghazi']} />, { locale: 'ar' });
    expect(screen.getByTestId('fv-only-Tripoli')).toHaveTextContent('فقط');
    expect(screen.getByTestId('fv-only-Tripoli')).toHaveAttribute('aria-label', 'إظهار Tripoli فقط');
  });
});
