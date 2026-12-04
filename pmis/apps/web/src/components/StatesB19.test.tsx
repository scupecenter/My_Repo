import { fireEvent, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { FollowButton } from './FollowButton';
import { IdBadge } from './PersonTag';

const boom = (path: string) => server.use(http.get(`${API_BASE}${path}`, () => HttpResponse.json({ type: 'x', title: 'x', status: 500 }, { status: 500 })));

describe('a failed read says so instead of looking like an empty answer', () => {
  it('the follow button is disabled and titled with the load failure', async () => {
    boom('/me/follows');
    await signIn('pm');
    renderApp(<FollowButton target={{ kind: 'site', id: 's1' }} entityId="s1" />);
    const b = await screen.findByTestId('follow-site');
    await vi.waitFor(() => expect(b).toHaveAttribute('title', 'This screen could not be loaded.'));
    expect(b).toBeDisabled();
  });

  it('the person card shows an alert when the staff card cannot be read', async () => {
    boom('/staff-registry/E1');
    await signIn('pm');
    renderApp(<IdBadge employeeId="E1" />);
    fireEvent.focus(await screen.findByTestId('person-id-E1'));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
