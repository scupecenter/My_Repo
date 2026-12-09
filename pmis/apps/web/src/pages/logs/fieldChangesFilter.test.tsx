import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { FieldChanges } from './FieldChanges';

describe('Field changes: the unified filter (decision 7/8 rollout)', () => {
  it('shows the + Filter control next to the simple filters', async () => {
    await signIn('pm');
    renderApp(<FieldChanges />);
    expect(await screen.findByTestId('unified-filter')).toBeInTheDocument();
    expect(await screen.findByTestId('page-field-changes')).toBeInTheDocument();
  });
});
