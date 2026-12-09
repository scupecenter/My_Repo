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

describe('Ask page, local-model tier (stage B, migration 3220)', () => {
  it('shows the generated query for confirmation and runs it only on confirm', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/ask-features');
    await api.put('/settings/ask-features', {
      version: cur.version,
      body: { enabled: true, tier: 'local_model', model_endpoint: 'https://llm.internal/ask', reason: 'Stage B page test' },
    });
    const u = userEvent.setup();
    open();
    await u.type(await screen.findByTestId('ask-input'), 'sites in progress please');
    await u.click(screen.getByTestId('ask-send'));
    // pending: the generated filter is shown, nothing ran yet
    expect(await screen.findByTestId('ask-pending')).toBeInTheDocument();
    expect(screen.getByTestId('ask-pending-filter')).toHaveTextContent('overall_status');
    await u.click(screen.getByTestId('ask-confirm-run'));
    expect(await screen.findByTestId('ask-count-total')).toBeInTheDocument();
    expect(screen.queryByTestId('ask-pending')).not.toBeInTheDocument();
    const end = await api.get<{ version: number }>('/settings/ask-features');
    await api.put('/settings/ask-features', { version: end.version, body: { enabled: false, tier: 'deterministic', model_endpoint: null, reason: 'Reset after the page test' } });
  }, 30_000);
});

describe('Ask page, anomaly digest (stage C, migration 3230)', () => {
  it('renders the digest of the caller\'s own alert-rule results with links', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/ask-features');
    await api.put('/settings/ask-features', { version: cur.version, body: { enabled: true, reason: 'Stage C page test' } });
    const u = userEvent.setup();
    open();
    await u.type(await screen.findByTestId('ask-input'), 'what happened this week');
    await u.click(screen.getByTestId('ask-send'));
    expect(await screen.findByTestId('ask-digest')).toBeInTheDocument();
    expect(screen.getByTestId('ask-digest-title')).toHaveTextContent('7');
    expect(screen.getByTestId('ask-digest-item-0')).toHaveTextContent('Weekly status missing (2)');
    const end = await api.get<{ version: number }>('/settings/ask-features');
    await api.put('/settings/ask-features', { version: end.version, body: { enabled: false, reason: 'Reset after the page test' } });
  }, 30_000);
});
