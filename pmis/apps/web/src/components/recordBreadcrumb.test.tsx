import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { rememberList } from '@/lib/listMemory';
import { renderApp, signIn } from '@/test/utils';

describe('record page breadcrumb (shell 6)', () => {
  it('has a crumb that goes back to the list with its filters', async () => {
    await signIn('pm');
    sessionStorage.clear();
    rememberList('/registers/procurement', '?state=approved');
    renderApp(<App />, { route: '/registers/procurement/records/00000000-0000-4000-8000-000000000001' });
    const back = await screen.findByTestId('breadcrumb-back-to-list');
    expect(back).toHaveAttribute('href', '/registers/procurement?state=approved');
    expect(screen.getByTestId('breadcrumb-record')).toBeInTheDocument();
  });
});
