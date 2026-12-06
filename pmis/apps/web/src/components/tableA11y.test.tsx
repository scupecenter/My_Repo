import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { StandardTable } from '@/components/StandardTable';

/** a11y audit (TA-1 rollout #2377): the wide scroll region of a shared table must be keyboard-focusable so a
 *  keyboard-only user can scroll it, with its accessible name on the region (the converted WarehouseFlow had
 *  tabIndex={0} on its own scroll container before the conversion). */
describe('Shared table, scroll region a11y', () => {
  const cols = [
    { id: 'code', label: 'Code', w: 120, text: (r: { id: string }) => r.id, cell: (r: { id: string }) => r.id },
  ];
  it('the table region is tabbable and named', async () => {
    await signIn('pm');
    renderApp(<StandardTable screen="tax" testid="tax" noun="items" exportName="tax" ariaLabel="Flow" rows={[{ id: 'a' }]} rowId={(r) => r.id} cols={cols} />);
    const tbl = await screen.findByRole('table', { name: 'Flow' });
    expect(tbl).toHaveAttribute('tabindex', '0');
  });
});
