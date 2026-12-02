import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Ask } from './Ask';

/** N-140 stage A (contract 0.15.3210): the Ask page is off by default and, once a System Admin turns it on, answers with links. */
const open = () => renderApp(<Routes><Route path="/ask" element={<Ask />} /></Routes>, { route: '/ask' });

describe('Ask page', () => {
  it('is off by default and says so', async () => {
    await signIn('pm');
    open();
    expect(await screen.findByTestId('page-ask-off')).toBeInTheDocument();
  }, 30_000);

  it('answers a question with links once the feature is on', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/ask-features');
    await api.put('/settings/ask-features', { version: cur.version, body: { enabled: true, reason: 'Turn on for the page test' } });
    const u = userEvent.setup();
    open();
    await u.type(await screen.findByTestId('ask-input'), 'find GM117');
    await u.click(screen.getByTestId('ask-send'));
    expect(await screen.findByTestId('ask-answer')).toBeInTheDocument();
    expect(screen.getByTestId('ask-groups')).toHaveTextContent('GM117');
    expect(screen.getByRole('link', { name: 'GM117' })).toHaveAttribute('href', '/sites/00000000-0000-4000-8000-000000000117');
    expect(screen.getByTestId('ask-links')).toHaveTextContent('Dashboard');
  }, 30_000);
});
