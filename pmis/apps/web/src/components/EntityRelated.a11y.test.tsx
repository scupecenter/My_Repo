import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { EntityRelatedButton } from './EntityRelated';

const boom = () => HttpResponse.json({ type: 'x', title: 'Server error', status: 500, code: 'internal' }, { status: 500 });

describe('Related panel load failure', () => {
  it('announces the failed read with role=alert when the panel is opened', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    server.use(http.get(`${API_BASE}/entities/:kind/:id/related`, boom));
    renderApp(<EntityRelatedButton kind="site" id="50000000-0000-4000-8000-000000000001" testid="rel-open" />);
    await u.click(screen.getByTestId('rel-open'));
    const el = await screen.findByTestId('entity-related-error');
    expect(el).toHaveAttribute('role', 'alert');
  });
});
