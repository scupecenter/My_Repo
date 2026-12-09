import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { ChooserSelect } from './ChooserSelect';

function Demo({ none }: { none?: boolean }) {
  const [v, setV] = useState('');
  return <ChooserSelect testid="demo" label="Pick a thing" value={v} onChange={setV} placeholder="All things" noneLabel={none ? 'All things' : undefined}
    options={[{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }, { id: 'c', label: 'Gamma' }]} />;
}

describe('ChooserSelect', () => {
  it('filters by typing and reports the picked id', async () => {
    const u = userEvent.setup();
    renderApp(<Demo />);
    const input = screen.getByTestId('demo');
    await u.click(input);
    await u.type(input, 'bet');
    await u.click(await screen.findByTestId('demo-opt-b'));
    expect(screen.queryByTestId('demo-opt-b')).not.toBeInTheDocument();
    expect(input).toHaveAttribute('placeholder', 'Beta');
  });
  it('passes id, aria-invalid and aria-describedby to its input (field validation wiring survives the swap)', () => {
    renderApp(<ChooserSelect testid="val" label="Validated" value="" onChange={() => {}} placeholder="Pick" inputId="val-input" invalid describedBy="val-error"
      options={[{ id: 'a', label: 'Alpha' }]} />);
    const input = screen.getByTestId('val');
    expect(input).toHaveAttribute('id', 'val-input');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', 'val-error');
  });
  it('omits the validation attributes when they are not set', () => {
    renderApp(<Demo />);
    const input = screen.getByTestId('demo');
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(input).not.toHaveAttribute('aria-describedby');
  });
  it('offers the none choice when allowed', async () => {
    const u = userEvent.setup();
    renderApp(<Demo none />);
    await u.click(screen.getByTestId('demo'));
    expect(await screen.findByTestId('demo-opt-')).toBeInTheDocument();
  });
});
