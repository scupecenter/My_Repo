import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { LibraryForms } from './Forms';
import { LibraryMedia } from './Media';

describe('Library Media and Forms: the unified filter (decision 7/8 rollout)', () => {
  it('Forms shows the + Filter control next to the search', async () => {
    await signIn('pm');
    renderApp(<LibraryForms />);
    expect(await screen.findByTestId('unified-filter')).toBeInTheDocument();
    expect(await screen.findByTestId('page-library-forms')).toBeInTheDocument();
  });
  it('Media shows the + Filter control beside the simple filters', async () => {
    await signIn('pm');
    renderApp(<LibraryMedia />);
    expect(await screen.findByTestId('unified-filter')).toBeInTheDocument();
    expect(await screen.findByTestId('page-library-media')).toBeInTheDocument();
  });
});
