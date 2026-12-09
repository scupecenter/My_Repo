import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { PullToRefresh } from './PullToRefresh';

const touch = (y: number) => ({ touches: [{ clientY: y }] });

describe('PullToRefresh', () => {
  it('a long pull at the top refetches the active queries; a short one does not', () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    render(<QueryClientProvider client={qc}><PullToRefresh /></QueryClientProvider>);
    fireEvent.touchStart(document.body, touch(10));
    fireEvent.touchMove(window, touch(40));
    fireEvent.touchEnd(window);
    expect(spy).not.toHaveBeenCalled();
    fireEvent.touchStart(document.body, touch(10));
    fireEvent.touchMove(window, touch(120));
    expect(screen.getByTestId('pull-refresh')).toBeTruthy();
    fireEvent.touchEnd(window);
    expect(spy).toHaveBeenCalledTimes(1);
  });
  it('a pull that starts in a field is ignored', () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    render(<QueryClientProvider client={qc}><PullToRefresh /><input data-testid="f" /></QueryClientProvider>);
    fireEvent.touchStart(screen.getByTestId('f'), touch(10));
    fireEvent.touchMove(window, touch(200));
    fireEvent.touchEnd(window);
    expect(spy).not.toHaveBeenCalled();
  });
});
