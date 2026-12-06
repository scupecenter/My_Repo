import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { Problem } from '@/api/types';
import { QueryFallback, type QueryLike } from './States';

/** The shared read fallback (W4): loading, 403, 501, error with retry. */
const ok: QueryLike = { data: null, isError: false, error: null, refetch: vi.fn() };
const failed = (status: number, code = 'x') => ({ data: undefined, isError: true, error: new ApiError(status, { code, title: 't' } as unknown as Problem), refetch: vi.fn() });

describe('QueryFallback', () => {
  it('no data and no error is the loading state, never a spinner', () => {
    render(<QueryFallback queries={[ok]} testid="qf" />);
    expect(screen.getByTestId('qf')).toHaveAttribute('role', 'status');
  });

  it('a 403 is the no-permission state with its request-access control, not a retry', () => {
    render(<QueryFallback queries={[ok, failed(403, 'action_forbidden')]} testid="qf" />);
    expect(screen.getByTestId('qf-error-forbidden')).toBeInTheDocument();
    expect(screen.getByTestId('qf-error-forbidden-request')).toBeInTheDocument();
    expect(screen.queryByTestId('qf-error-retry')).not.toBeInTheDocument();
  });

  it('a 501 not_available is said plainly, without a retry', () => {
    render(<QueryFallback queries={[failed(501, 'not_available')]} testid="qf" />);
    expect(screen.getByTestId('qf-error-not-available')).toBeInTheDocument();
    expect(screen.queryByTestId('qf-error-retry')).not.toBeInTheDocument();
  });

  it('any other failure is the error state and retry refetches only the failed reads', () => {
    const bad = failed(500, 'boom');
    render(<QueryFallback queries={[ok, bad]} testid="qf" />);
    expect(screen.getByTestId('qf-error')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('qf-error-retry'));
    expect(bad.refetch).toHaveBeenCalledTimes(1);
    expect(ok.refetch).not.toHaveBeenCalled();
  });
});
