import { screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { installGlobalErrorHooks } from '@/lib/errorReporting';
import { clientErrorsSeen } from '@/mocks/handlers.logsWeb';
import { ErrorBoundary } from './ErrorBoundary';

const Boom = ({ message }: { message: string }): never => {
  throw new Error(message);
};

/** Error boundary + client-error reporting: a crash shows a recovery card and is reported; global hooks dedupe repeats. */
describe('Error boundary and client-error reporting', () => {
  it('shows a recovery card and reports the error through POST /client-errors', async () => {
    await signIn('pm');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderApp(<Routes><Route path="/x" element={<ErrorBoundary><Boom message="kaboom-boundary" /></ErrorBoundary>} /></Routes>, { route: '/x' });
    expect(await screen.findByTestId('error-boundary')).toBeInTheDocument();
    expect(screen.getByTestId('error-boundary-message')).toHaveTextContent('kaboom-boundary');
    expect(screen.getByTestId('error-boundary-reload')).toBeInTheDocument();
    expect(screen.getByTestId('error-boundary-home')).toBeInTheDocument();
    await waitFor(() => expect(clientErrorsSeen().some((e) => e.message === 'kaboom-boundary')).toBe(true));
  });

  it('global hooks report a window error once and suppress repeats for 30 seconds', async () => {
    await signIn('pm');
    installGlobalErrorHooks();
    window.dispatchEvent(new ErrorEvent('error', { message: 'kaboom-global', error: new Error('kaboom-global') }));
    window.dispatchEvent(new ErrorEvent('error', { message: 'kaboom-global' }));
    await waitFor(() => expect(clientErrorsSeen().some((e) => e.message === 'kaboom-global')).toBe(true));
    await new Promise((r) => setTimeout(r, 50));
    expect(clientErrorsSeen().filter((e) => e.message === 'kaboom-global')).toHaveLength(1);
  });
});
