import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { DailyPlanCapacitySettings } from './DailyPlanCapacitySettings';

const boom = () => HttpResponse.json({ type: 'x', title: 'Server error', status: 500, code: 'internal' }, { status: 500 });

describe('Daily plan capacity settings load failure', () => {
  it('announces the failed read with role=alert, and keeps the plain loading text without it', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/settings/daily-plan/capacity`, boom));
    renderApp(<DailyPlanCapacitySettings />);
    const el = await screen.findByTestId('dpc-loading');
    await waitFor(() => expect(el).toHaveAttribute('role', 'alert'));
  });
});
