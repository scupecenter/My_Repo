import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SystemLog } from './SystemLog';

describe('System Log: the unified filter (decision 7/8 rollout)', () => {
  it('shows the + Filter control next to the simple filters', async () => {
    await signIn('pm');
    renderApp(<SystemLog />);
    expect(await screen.findByTestId('unified-filter')).toBeInTheDocument();
    expect(await screen.findByTestId('page-system-log')).toBeInTheDocument();
  });
});
