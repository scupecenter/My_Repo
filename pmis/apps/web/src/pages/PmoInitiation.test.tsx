import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { PmoInitiation } from './PmoInitiation';

describe('PmoInitiation', () => {
  it('shows the initiation surface with assess, live apply and draft-only AI', async () => {
    renderApp(<PmoInitiation />, { route: '/pmo/initiation' });
    expect(await screen.findByRole('heading', { name: 'Project initiation' })).toBeInTheDocument();
    expect(screen.getByLabelText('Portfolio ID')).toBeInTheDocument();
    expect(screen.getByLabelText('Stakeholder name')).toBeInTheDocument();
    expect(screen.getByLabelText('Configuration item name')).toBeInTheDocument();
    expect(screen.getByLabelText('Change title (optional)')).toBeInTheDocument();
    expect(screen.getByLabelText(/Proposed by AI \(draft only\)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Assess' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply live' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to PMO' })).toHaveAttribute('href', '/pmo');
  });
});
