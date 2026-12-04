import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { FollowButton } from '@/components/FollowButton';
import { PersonTag } from '@/components/PersonTag';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';

const boom = () => HttpResponse.json({ type: 'x', title: 'Server error', status: 500, code: 'internal' }, { status: 500 });

describe('States batch 19: a failed read is not shown as a normal state', () => {
  it('the person card says it could not load, not "unavailable", when the staff read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/staff-registry/:id`, boom));
    renderApp(<PersonTag name="Demo User 04" employeeId="1104" />);
    screen.getByTestId('person-id-1104').focus();
    const card = await screen.findByTestId('staff-card');
    await waitFor(() => expect(card).toHaveTextContent('This screen could not be loaded.'));
  });

  it('the Follow button stays disabled and says why when the follow list fails to load', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/me/follows`, boom));
    const sid = '50000000-0000-4000-8000-000000000001';
    renderApp(<FollowButton target={{ kind: 'site', id: sid }} entityId={sid} />);
    const b = await screen.findByTestId('follow-site');
    await waitFor(() => expect(b).toHaveAttribute('title', 'This screen could not be loaded.'));
    expect(b).toBeDisabled();
  });
});
