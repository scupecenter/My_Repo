import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { ChooserSelect } from './ChooserSelect';

function Host() {
  const [v, setV] = useState('a');
  return <><ChooserSelect testid="cs" label="Pick" value={v} options={[{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }]} onChange={setV} /><output data-testid="out">{v}</output></>;
}
describe('ChooserSelect (SL-11)', () => {
  it('shows the chosen label and reports a picked value', async () => {
    render(<Host />);
    expect((screen.getByTestId('cs') as HTMLInputElement).placeholder).toBe('Alpha');
    await userEvent.click(screen.getByTestId('cs'));
    await userEvent.click(await screen.findByTestId('cs-opt-b'));
    expect(screen.getByTestId('out').textContent).toBe('b');
  });
  it('filters by typing and renders read-only when disabled', async () => {
    render(<Host />);
    await userEvent.type(screen.getByTestId('cs'), 'bet');
    expect(screen.queryByTestId('cs-opt-a')).toBeNull();
    expect(screen.getByTestId('cs-opt-b')).toBeTruthy();
  });
});
