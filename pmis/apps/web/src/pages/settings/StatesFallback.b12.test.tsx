import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Lists } from './Lists';
import { RegisterRulesPanel } from './RegisterRulesPanel';

const render = (el: React.ReactElement) => renderApp(<Routes><Route path="/x" element={el} /></Routes>, { route: '/x' });
const boom = (path: string) => server.use(http.get(`${API_BASE}${path}`, () => HttpResponse.json({ type: 'x', title: 'x', status: 500 }, { status: 500 })));

describe('settings panels: failed read shows the shared error with a retry', () => {
  it('Lists', async () => {
    boom('/list-catalogues');
    await signIn('pm');
    render(<Lists />);
    expect(await screen.findByTestId('lists-loading-error')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('lists-loading-error-retry')).toBeInTheDocument();
  });

  it('RegisterRulesPanel', async () => {
    boom('/settings/register-rules');
    await signIn('pm');
    render(<RegisterRulesPanel />);
    expect(await screen.findByTestId('regrules-loading-error')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('regrules-loading-error-retry')).toBeInTheDocument();
  });
});
