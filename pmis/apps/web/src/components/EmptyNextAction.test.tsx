import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { EmptyNextAction } from './States';

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);

describe('Empty with next action (N-120)', () => {
  it('shows the steps, runs the main one, and keeps an off step off with its reason', async () => {
    const u = userEvent.setup();
    let n = 0;
    wrap(<EmptyNextAction testid="e" title="No records" hint="Add one" steps={[{ id: 'new', label: 'New', onClick: () => { n += 1; } }, { id: 'imp', label: 'Import', onClick: () => { n += 10; }, disabled: true, why: 'No template' }]} />);
    await u.click(screen.getByTestId('e-new'));
    expect(n).toBe(1);
    expect(screen.getByTestId('e-imp')).toBeDisabled();
    expect(screen.getByTestId('e-imp')).toHaveAttribute('title', 'No template');
  });
});
