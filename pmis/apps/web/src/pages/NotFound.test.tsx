import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { NotFound } from './NotFound';

describe('NotFound', () => {
  it('is a 404 with Back, Home and search, and never shows the address', () => {
    renderApp(<NotFound />, { route: '/invite/secret-token-123?x=1' });
    expect(screen.getByTestId('page-not-found')).toBeInTheDocument();
    expect(screen.queryByTestId('page-soon')).toBeNull();
    expect(screen.getByTestId('not-found-back')).toBeInTheDocument();
    expect(screen.getByTestId('not-found-home').getAttribute('href')).toBe('/');
    expect(screen.getByTestId('not-found-search')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('secret-token-123');
  });
});
