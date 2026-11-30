import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { CompanyDocumentTypes } from '@/pages/settings/CompanyDocumentTypes';
import { CompanyOnboardingItems } from '@/pages/settings/CompanyOnboardingItems';

/** FR-12 slice 2 batch 20: company document types and onboarding items on the shared table. */
describe('Shared table, batch 20', () => {
  it('shows the company document types on the shared table', async () => {
    await signIn('pm');
    renderApp(<CompanyDocumentTypes />);
    expect(await screen.findByTestId('cdt-toolbar')).toBeInTheDocument();
    expect(screen.getAllByTestId(/^cdt-row-/).length).toBeGreaterThan(0);
  });

  it('shows the company onboarding items on the shared table', async () => {
    await signIn('pm');
    renderApp(<CompanyOnboardingItems />);
    expect(await screen.findByTestId('coi-toolbar')).toBeInTheDocument();
    expect(screen.getAllByTestId(/^coi-row-/).length).toBeGreaterThan(0);
  });
});
