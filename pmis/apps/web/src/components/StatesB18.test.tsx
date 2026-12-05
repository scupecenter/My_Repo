import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Home } from '@/components/Home';
import { WeekCycle } from '@/components/WeekCycle';

const render = (el: React.ReactElement) => renderApp(<Routes><Route path="/x" element={el} /></Routes>, { route: '/x' });
const boom = (path: string) => server.use(http.get(`${API_BASE}${path}`, () => HttpResponse.json({ type: 'x', title: 'x', status: 500 }, { status: 500 })));

describe('failed reads show the shared error with a retry', () => {
  it('Home: a failed /me read no longer redirects blindly', async () => {
    boom('/me');
    await signIn('pm');
    render(<Home />);
    expect(await screen.findByTestId('home-error')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('home-error-retry')).toBeInTheDocument();
  });

  it('WeekCycle: a failed day read no longer poses as an empty week', async () => {
    boom('/daily-plans');
    await signIn('pm');
    render(<WeekCycle date="2026-11-30" regions={[1]} onDate={() => {}} />);
    expect(await screen.findByTestId('week-error')).toBeInTheDocument();
    expect(screen.getByTestId('week-error-state-retry')).toBeInTheDocument();
  });
});
