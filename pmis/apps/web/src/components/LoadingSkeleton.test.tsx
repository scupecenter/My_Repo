import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { LoadingSkeleton } from './States';
import { perfSettings } from '@/lib/perf';

describe('LoadingSkeleton', () => {
  it('reserves the loaded height of its section when given one', () => {
    render(<LoadingSkeleton rows={3} testid="sk" height={230} />);
    expect(screen.getByTestId('sk').style.minHeight).toBe('230px');
  });
  it('adds no fixed height by default', () => {
    render(<LoadingSkeleton rows={3} testid="sk2" />);
    expect(screen.getByTestId('sk2').style.minHeight).toBe('');
  });
});

describe('ScreenSkeleton and state heights', () => {
  it('main-screen skeleton reserves fixed dimensions and announces loading once', async () => {
    const { ScreenSkeleton } = await import('./States');
    render(<ScreenSkeleton testid="screen-sk" />);
    const el = screen.getByTestId('screen-sk');
    expect(el.getAttribute('role')).toBe('status');
    expect(el.getAttribute('aria-busy')).toBe('true');
    expect(el.style.minHeight).toBe('480px');
  });

  it('cards/table variants keep their fixed block heights', () => {
    const { container } = render(<LoadingSkeleton variant="table" rows={2} testid="tbl-sk" />);
    expect(screen.getByTestId('tbl-sk').getAttribute('data-variant')).toBe('table');
    expect([...container.querySelectorAll('div[aria-hidden]')].filter((el) => (el as HTMLElement).style.height === '48px')).toHaveLength(2);
  });

  it('empty and error states can reserve the same height as the skeleton', async () => {
    const { EmptyState, ErrorState } = await import('./States');
    render(<><EmptyState title="None" height={240} /><ErrorState height={240} /></>);
    expect(screen.getByTestId('state-empty').style.minHeight).toBe('240px');
    expect(screen.getByTestId('state-empty').getAttribute('role')).toBe('status');
    expect(screen.getByTestId('state-error').style.minHeight).toBe('240px');
    expect(screen.getByTestId('state-error').getAttribute('role')).toBe('alert');
  });
});

describe('RouteErrorBoundary', () => {
  it('shows the fixed-size error state with retry when a lazy chunk fails, never a blank page', async () => {
    const { RouteErrorBoundary } = await import('./States');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Boom = (): never => { throw new Error('chunk load failed'); };
    render(<RouteErrorBoundary><Boom /></RouteErrorBoundary>);
    expect(screen.getByTestId('route-error')).toBeInTheDocument();
    expect(screen.getByTestId('route-error').getAttribute('role')).toBe('alert');
    expect(screen.getByTestId('route-error-retry')).toBeInTheDocument();
    spy.mockRestore();
  });
});
