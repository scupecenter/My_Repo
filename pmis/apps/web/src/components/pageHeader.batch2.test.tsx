import { screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { PageHeader } from './PageHeader';

// Unification decision 4, batch 2: these pages render the unified PageHeader, not a hand-written h1 block.
const files = [
  'src/pages/Approvals.tsx',
  'src/pages/Companies.tsx',
  'src/pages/CustomRegistersHub.tsx',
  'src/pages/Guide.tsx',
  'src/pages/ManualItems.tsx',
  'src/pages/MyLabels.tsx',
  'src/pages/WhatsNew.tsx',
];

describe('PageHeader batch 2', () => {
  it.each(files)('%s uses the unified PageHeader', (f) => {
    expect(readFileSync(f, 'utf8')).toContain('<PageHeader');
  });

  it('renders title, subtitle and the help bubble', () => {
    renderApp(<PageHeader title="Companies" subtitle="contractors and clients" testid="ph-batch2" />);
    expect(screen.getByTestId('ph-batch2')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Companies' })).toBeInTheDocument();
    expect(screen.getByText('contractors and clients')).toBeInTheDocument();
    expect(screen.getByTestId('page-help')).toBeInTheDocument();
  });
});
