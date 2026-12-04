import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { StandardTable } from '@/components/StandardTable';

/** FR-12 slice 2 corrective: a converted screen that never had an export keeps exactly that capability - export={false} removes the
 *  exporter from the toolbar so no browser-built CSV can be produced through the converted UI. The default (the published standard) is unchanged. */
describe('Shared table, export suppression', () => {
  const cols = [
    { id: 'code', label: 'Code', w: 120, pinned: true, text: (r: { id: string }) => r.id, cell: (r: { id: string }) => r.id },
    { id: 'n', label: 'Name', w: 120, text: () => '', cell: () => 'x' },
  ];
  it('renders the standard exporter by default', async () => {
    await signIn('pm');
    renderApp(<StandardTable screen="txp-on" testid="txp-on" noun="items" exportName="txp-on" rows={[{ id: 'a' }]} rowId={(r) => r.id} cols={cols} />);
    const btn = await screen.findByTestId('txp-on-export');
    expect(btn).toBeEnabled(); // the org disable_export lock is off in the mock default, so the established gate leaves it usable
    expect(screen.getByTestId('txp-on-toolbar')).toHaveAttribute('data-has-export', '');
  });
  it('export={false} removes the exporter entirely (no browser CSV through the converted UI)', async () => {
    await signIn('pm');
    renderApp(<StandardTable screen="txp-off" testid="txp-off" export={false} noun="items" exportName="txp-off" rows={[{ id: 'a' }]} rowId={(r) => r.id} cols={cols} />);
    expect(await screen.findByTestId('txp-off-body')).toBeInTheDocument();
    expect(screen.queryByTestId('txp-off-export')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /export/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('txp-off-toolbar')).not.toHaveAttribute('data-has-export');
  });
});
