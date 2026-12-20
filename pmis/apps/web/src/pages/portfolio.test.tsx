import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Portfolio } from './Portfolio';

/** N-133 (contract 0.15.2003): the portfolio rollup screen, off by default and switched on in Settings > Dashboard. */
const open = () => renderApp(<Routes><Route path="/portfolio" element={<Portfolio />} /></Routes>, { route: '/portfolio' });
const turnOn = async () => {
  const s = await api.get<{ version: number }>('/settings/dashboard/portfolio');
  await api.put('/settings/dashboard/portfolio', { version: s.version, body: { enabled: true, reason: 'Turn the portfolio on for the programme' } });
};

describe('portfolio rollup (N-133)', () => {
  it('says the rollup is off until an admin turns it on', async () => {
    await signIn('pm');
    open();
    expect(await screen.findByTestId('portfolio-off')).toBeInTheDocument();
  });

  it('draws one card per project with its figures, regions and standout sites once on', async () => {
    await signIn('pm');
    await turnOn();
    open();
    const card = await screen.findByTestId('portfolio-project-program-0');
    expect(card).toHaveTextContent('Program');
    expect(screen.getByTestId('portfolio-project-program-0-progress')).toHaveTextContent('55.2%');
    expect(screen.getByTestId('portfolio-project-program-0-planned')).toHaveTextContent('60.1%');
    expect(screen.getByTestId('portfolio-project-program-0-spi')).toHaveTextContent('0.918');
    expect(screen.getByTestId('portfolio-project-program-0-best')).toHaveTextContent('TR101');
    expect(screen.getByTestId('portfolio-project-program-0-worst')).toHaveTextContent('BG105');
    expect(screen.getByTestId('portfolio-project-program-0-region-1')).toHaveTextContent('Tripoli');
    expect(screen.getByTestId('portfolio-project-program-0-region-5')).toHaveTextContent('Benghazi');
  });

  it('density is comfortable by default and compact only tightens spacing', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    await turnOn();
    open();
    expect(await screen.findByTestId('portfolio-project-program-0-progress')).toHaveTextContent('55.2%');
    expect(screen.getByTestId('page-portfolio')).toHaveAttribute('data-density', 'comfortable');
    await u.click(screen.getByTestId('portfolio-density-compact'));
    expect(screen.getByTestId('page-portfolio')).toHaveAttribute('data-density', 'compact');
    expect(screen.getByTestId('portfolio-project-program-0-progress')).toHaveTextContent('55.2%');
    expect(screen.getByTestId('portfolio-project-program-0-region-1').getAttribute('role')).toBe('row');
    await u.click(screen.getByTestId('portfolio-density-comfortable'));
  });

  it('says the rollup is partial, by count only, when sites of other regions are left out (P-03)', async () => {
    await signIn('pm');
    await turnOn();
    open();
    const note = await screen.findByTestId('portfolio-partial');
    expect(note).toHaveTextContent('3 site(s) in 1 region(s)');
    expect(note).not.toHaveTextContent('Benghazi');
  });

  it('shows the Arabic project and region names in Arabic', async () => {
    await signIn('pm');
    await turnOn();
    renderApp(<Routes><Route path="/portfolio" element={<Portfolio />} /></Routes>, { route: '/portfolio', locale: 'ar' });
    const card = await screen.findByTestId('portfolio-project-program-0');
    await waitFor(() => expect(card).toHaveTextContent('البرنامج'));
    expect(screen.getByTestId('portfolio-project-program-0-region-1')).toHaveTextContent('طرابلس');
  });
});
