import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { DEMO_PASSWORDS } from '@/mocks/db';
import { uid } from '@/mocks/ids';
import { renderApp } from '@/test/utils';
import { Profiles } from './Profiles';
import { UserDetailPage } from './UserDetail';

/** N-040 and N-045: read-only access views. */
describe('Access views', () => {
  beforeEach(async () => { await api.post('/auth/local/login', { body: { identifier: '1001', password: DEMO_PASSWORDS.pm } }); });

  it('N-040: a user page shows the final access table, read only', async () => {
    renderApp(<Routes><Route path="/admin/users/:userId" element={<UserDetailPage />} /></Routes>, { route: `/admin/users/${uid('1204')}` });
    const card = await screen.findByTestId('effective-access');
    expect(await screen.findByTestId('effective-row-sites')).toHaveTextContent('view, edit');
    expect(card.querySelector('[data-testid=effective-table-body] button')).toBeNull();
  });

  it('N-045: the profiles page warns about a module nobody can open, with no grant button', async () => {
    renderApp(<Routes><Route path="/admin/profiles" element={<Profiles />} /></Routes>, { route: '/admin/profiles' });
    const note = await screen.findByTestId('unopenable-modules');
    expect(note).toHaveAttribute('data-count', '1');
    expect(screen.getByTestId('unopenable-invoices')).toBeInTheDocument();
    expect(note.querySelector('button')).toBeNull();
  });
});
