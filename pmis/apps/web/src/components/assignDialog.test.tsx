import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { AssignDialog } from '@/components/AssignDialog';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';

/** Item 30.2: the team choices of the Assign dialog stay the TeamKind values the server validates, but cw/te read their labels from
 * the StatusUpdateTeam catalogue (B7); a renamed team shows its new name, and both/none keep their fixed labels. */
describe('AssignDialog team options (item 30.2)', () => {
  it('labels cw/te from the StatusUpdateTeam catalogue and keeps the four enum values', async () => {
    await signIn('pm');
    server.use(http.get('*/api/v1/list-catalogues/StatusUpdateTeam', () => HttpResponse.json({
      code: 'StatusUpdateTeam', label_en: 'Status update team', label_ar: null, values: [
        { code: 'cw', label_en: 'Civil Works', label_ar: null, is_active: true, sort_order: 1 },
        { code: 'te', label_en: 'Telecom', label_ar: null, is_active: true, sort_order: 2 },
      ],
    })));
    renderApp(<AssignDialog open onClose={() => undefined} />);
    const sel = await screen.findByTestId('assign-team');
    await waitFor(() => expect(within(sel).getByRole('option', { name: 'Civil Works' })).toBeInTheDocument());
    expect(within(sel).getByRole('option', { name: 'Telecom' })).toBeInTheDocument();
    expect(within(sel).getAllByRole('option').map((o) => (o as HTMLOptionElement).value)).toEqual(['cw', 'te', 'both', 'none']);
    expect(within(sel).getByRole('option', { name: 'CW + TE' })).toBeInTheDocument();
  });
});
