import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { StandardTable } from '@/components/StandardTable';

/** FR-12 slice 2 batch 21: the kit takes sortable headers (aria-sort on the column header, the screen owns the sort) and hides its search box when the screen owns search. */
describe('Shared table, batch 21', () => {
  it('sets aria-sort from the screen sort state and hides the search box when the screen owns search', async () => {
    await signIn('pm');
    renderApp(
      <StandardTable screen="t21-sort" testid="t21" search={false} noun="items" exportName="t21" rows={[{ id: 'a' }]} rowId={(r) => r.id}
        ariaSort={(id) => (id === 'code' ? 'descending' : 'none')}
        cols={[
          { id: 'code', label: 'Code', w: 120, pinned: true, text: (r) => r.id, head: <button type="button" data-testid="t21-sort-code">Code</button>, cell: (r) => r.id },
          { id: 'n', label: 'Name', w: 120, text: () => '', cell: () => 'x' },
        ]} />,
    );
    expect(await screen.findByTestId('t21-sort-code')).toBeInTheDocument();
    expect(screen.getByTestId('t21-sort-code').closest('[role="columnheader"]')).toHaveAttribute('aria-sort', 'descending');
    expect(screen.queryByTestId('t21-search')).not.toBeInTheDocument();
    expect(screen.getByTestId('t21-toolbar')).toBeInTheDocument();
  });
});
