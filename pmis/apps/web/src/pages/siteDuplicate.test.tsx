import { screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { NewSite } from './NewSite';

describe('Duplicate a site (R3-9 follow-up)', () => {
  it('opens the new-site form with the setup of the source site and blank identity', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/sites/new" element={<NewSite />} /></Routes>, { route: `/sites/new?from=${siteIdOf(0)}` });
    await waitFor(() => expect((screen.getByTestId('ns-region_id') as HTMLSelectElement).value).not.toBe(''));
    expect((screen.getByTestId('ns-site_code') as HTMLInputElement).value).toBe('');
    expect((screen.getByTestId('ns-name') as HTMLInputElement).value).toBe('');
    expect((screen.getByTestId('ns-latitude') as HTMLInputElement).value).toBe('');
  });
});
