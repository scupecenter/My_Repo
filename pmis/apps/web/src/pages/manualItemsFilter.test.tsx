import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ManualItems } from './ManualItems';

describe('Manual items: the unified filter (decision 7/8 rollout)', () => {
  it('shows the + Filter control above the table', async () => {
    await signIn('pm');
    renderApp(<ManualItems />, { route: '/dashboard/manual-items' });
    expect(await screen.findByTestId('manual-table')).toBeInTheDocument();
    expect(await screen.findByTestId('unified-filter')).toBeInTheDocument();
  });
});
