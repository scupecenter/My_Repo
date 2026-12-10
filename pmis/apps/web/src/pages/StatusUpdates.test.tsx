import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { StatusUpdates } from './StatusUpdates';

/** A1-18 (0.15.5130, migration 5130): the weekly status update carries its site, task and issue links, shown as chips that open the site, the task in the inbox and the issue drawer. */
const page = () => renderApp(<Routes><Route path="/status-updates" element={<StatusUpdates />} /></Routes>, { route: '/status-updates' });

describe('Status update links (A1-18)', () => {
  it('shows the site, task and issue of an update as links', async () => {
    await signIn('pm');
    page();
    const id = '40000000-0000-4000-8000-000000000001';
    const links = await screen.findByTestId(`status-links-${id}`);
    expect(screen.getByTestId(`status-link-site-${id}`)).toHaveAttribute('href', '/sites/20000000-0000-4000-8000-000000000001');
    expect(screen.getByTestId(`status-link-task-${id}`)).toHaveAttribute('href', '/inbox?task=10000000-0000-4000-8000-000000000001');
    expect(screen.getByTestId(`status-link-issue-${id}`)).toHaveAttribute('href', '/registers/issues?record=50000000-0000-4000-8000-000000000002');
    expect(links).toHaveTextContent('WM105');
    expect(links).toHaveTextContent('D14');
    expect(links).toHaveTextContent('Access blocked');
  });

  it('an update without links shows no link row', async () => {
    await signIn('pm');
    page();
    const id = '40000000-0000-4000-8000-000000000002';
    await screen.findByTestId(`status-update-${id}`);
    expect(screen.queryByTestId(`status-links-${id}`)).not.toBeInTheDocument();
  });
});
