import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { Inbox } from './Inbox';

const inbox = (route = '/inbox') => renderApp(<Routes><Route path="/inbox" element={<Inbox />} /></Routes>, { route, locale: 'en' });

describe('UX-2 inbox triage', () => {
  it('Done marks the notice read, the D key does the same, and the bulk bar acts on the selection', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    inbox();
    await screen.findByTestId('inbox-list');
    const unread = screen.getAllByTestId(/^inbox-item-/).filter((e) => e.getAttribute('data-read') === 'false');
    expect(unread.length).toBeGreaterThan(1);
    const first = unread[0]!.getAttribute('data-testid')!.replace('inbox-item-', '');
    await u.click(screen.getByTestId(`inbox-done-${first}`));
    await waitFor(() => expect(screen.getByTestId(`inbox-item-${first}`)).toHaveAttribute('data-read', 'true'));
    const second = unread[1]!.getAttribute('data-testid')!.replace('inbox-item-', '');
    fireEvent.keyDown(screen.getByTestId(`inbox-item-${second}`), { key: 'd' });
    await waitFor(() => expect(screen.getByTestId(`inbox-item-${second}`)).toHaveAttribute('data-read', 'true'));
    expect(screen.queryByTestId('inbox-bulk-bar')).toBeNull();
    await u.click(screen.getByTestId('inbox-select-all'));
    expect(screen.getByTestId('inbox-bulk-bar')).toBeInTheDocument();
    await u.click(screen.getByTestId('inbox-bulk-unread'));
    await waitFor(() => expect(screen.getByTestId(`inbox-item-${first}`)).toHaveAttribute('data-read', 'false'));
  });
  it('group by kind adds a header per kind', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    inbox('/inbox?group=kind');
    await screen.findByTestId('inbox-list');
    expect(screen.getByTestId('inbox-group')).toHaveValue('kind');
    expect(screen.getAllByTestId(/^inbox-group-k:/).length).toBeGreaterThan(0);
    await pickSelect(u, screen.getByTestId('inbox-group'), 'none');
    expect(screen.queryAllByTestId(/^inbox-group-k:/)).toHaveLength(0);
  });
});
