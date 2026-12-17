import { screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { PageHeader } from './PageHeader';

// Unification decision 4, batch 1: these pages render the unified PageHeader (title + help bubble), not a hand-written h1 block.
const files = [
  'src/pages/Absence.tsx',
  'src/pages/Announcements.tsx',
  'src/pages/Assignments.tsx',
  'src/pages/Delegation.tsx',
  'src/pages/Groups.tsx',
  'src/pages/Profiles.tsx',
  'src/pages/Roles.tsx',
  'src/pages/SecurityLog.tsx',
];

describe('PageHeader batch 1', () => {
  it.each(files)('%s uses the unified PageHeader', (f) => {
    expect(readFileSync(f, 'utf8')).toContain('<PageHeader');
  });

  it('renders title, subtitle and the help bubble', () => {
    renderApp(<PageHeader title="Roles" subtitle="who can do what" testid="ph-batch1" />);
    expect(screen.getByTestId('ph-batch1')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Roles' })).toBeInTheDocument();
    expect(screen.getByText('who can do what')).toBeInTheDocument();
    expect(screen.getByTestId('page-help')).toBeInTheDocument();
  });
});
