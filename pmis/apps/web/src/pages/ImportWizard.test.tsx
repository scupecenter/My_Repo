import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderApp, signIn } from '@/test/utils';
import { ImportWizard } from '@/pages/ImportWizard';

describe('ImportWizard', () => {
  it('shows the four steps', async () => {
    await signIn('pm');
    renderApp(<ImportWizard />, { route: '/templates/wizard' });
    expect(await screen.findByTestId('page-import-wizard')).toBeTruthy();
    for (const n of [1, 2, 3, 4]) expect(screen.getByTestId(`wiz-step-${n}`)).toBeTruthy();
  });
});
