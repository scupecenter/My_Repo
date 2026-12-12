import { screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { PageHeader } from './PageHeader';

// Unification decision 4, batch 3: these pages render the unified PageHeader, not a hand-written h1 block.
const files = [
  'src/pages/CompanyRecords.tsx',
  'src/pages/MenuGroup.tsx',
  'src/pages/Messages.tsx',
  'src/pages/MyWork.tsx',
  'src/pages/Warehouse.tsx',
];

describe('PageHeader batch 3', () => {
  it.each(files)('%s uses the unified PageHeader', (f) => {
    expect(readFileSync(f, 'utf8')).toContain('<PageHeader');
  });

  it('renders title, subtitle and the help bubble', () => {
    renderApp(<PageHeader title="My Work" subtitle="today" testid="ph-batch3" />);
    expect(screen.getByTestId('ph-batch3')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'My Work' })).toBeInTheDocument();
    expect(screen.getByText('today')).toBeInTheDocument();
    expect(screen.getByTestId('page-help')).toBeInTheDocument();
  });
});
