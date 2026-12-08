import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import { PageHeader } from './PageHeader';

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>);

describe('Page help bubble (N-116)', () => {
  it('opens three lines made from the title, and a page may give its own', async () => {
    const u = userEvent.setup();
    wrap(<PageHeader title="Warehouse" />);
    await u.click(screen.getByTestId('page-help'));
    expect(screen.getByTestId('page-help-line-1')).toHaveTextContent('This page is Warehouse.');
    expect(screen.getByTestId('page-help-line-3')).toHaveTextContent('Hold the pointer over any icon');
    expect(screen.queryByTestId('page-help-line-4')).toBeNull();
  });
  it('uses the lines a page passes', async () => {
    const u = userEvent.setup();
    wrap(<PageHeader title="Warehouse" help={['One', 'Two']} />);
    await u.click(screen.getByTestId('page-help'));
    expect(screen.getByTestId('page-help-line-2')).toHaveTextContent('Two');
    expect(screen.queryByTestId('page-help-line-3')).toBeNull();
  });
});

