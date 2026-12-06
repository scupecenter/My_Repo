import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { ErrorBoundary } from './ErrorBoundary';

const Boom = () => { throw new Error('boom'); };

describe('ErrorBoundary', () => {
  it('shows a reload screen instead of a blank page when a child throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<MemoryRouter><ErrorBoundary><Boom /></ErrorBoundary></MemoryRouter>);
    expect(screen.getByTestId('error-boundary')).toBeInTheDocument();
    expect(screen.getByRole('button')).toBeInTheDocument();
  });
  it('renders children when nothing throws', () => {
    render(<MemoryRouter><ErrorBoundary><p>ok</p></ErrorBoundary></MemoryRouter>);
    expect(screen.getByText('ok')).toBeInTheDocument();
  });
});
