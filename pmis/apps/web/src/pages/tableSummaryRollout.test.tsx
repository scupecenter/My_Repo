import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyTheme } from '@/i18n';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { Site } from './Site';
import { Warehouse } from './Warehouse';

/**
 * R3-35 rollout (TA-3): the summary row of StandardTable reaches every numeric column, not only JobRuns. Covered here:
 * the warehouse stock balance and movement quantity, and the need lines of the site warehouse section. Deployments
 * has no numeric column, so it has no summary row.
 */
const Routed = () => (
  <Routes>
    <Route path="/warehouse" element={<Warehouse />} />
    <Route path="/sites/:siteId" element={<Site />} />
  </Routes>
);
const show = (route: string, locale: 'en' | 'ar' = 'en') => { applyTheme('light'); return renderApp(<Routed />, { route, locale }); };

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

describe('TA-3 summary row rollout', () => {
  it('the stock table sums each balance column and counts the rows on demand', async () => {
    await signIn('pm');
    show('/warehouse');
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-stock'));
    const rows = (await screen.findAllByTestId(/-on_hand$/)).filter((el) => el.dataset.testid!.startsWith('wh-stock-') && !el.dataset.testid!.includes('-agg-')).length;
    expect(rows).toBeGreaterThan(0);
    const agg = await screen.findByTestId('wh-stock-table-agg-on_hand');
    expect(agg).toHaveValue('sum');
    expect(screen.getByTestId('wh-stock-table-agg-value-on_hand')).not.toHaveTextContent(/^0$/);
    await u.selectOptions(agg, 'count');
    expect(screen.getByTestId('wh-stock-table-agg-value-on_hand')).toHaveTextContent(String(rows));
    expect(localStorage.getItem('tbl-agg:warehouse-stock')).toContain('count');
  });

  it('the movements table sums the quantity column', async () => {
    await signIn('pm');
    show('/warehouse');
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('wh-tab-movements'));
    await screen.findByTestId('wh-mv-DN-2026-0099');
    expect(screen.getByTestId('wh-movement-table-agg-qty')).toHaveValue('sum');
    expect(screen.getByTestId('wh-movement-table-agg-value-qty')).not.toHaveTextContent(/^0$/);
  });

  it('the site warehouse section sums the need lines', async () => {
    await signIn('pm');
    show(`/sites/${siteIdOf(2)}?tab=warehouse`);
    expect(await screen.findByTestId('site-dispatch-table-agg-need')).toHaveValue('sum');
    expect(screen.getByTestId('site-dispatch-table-agg-delivered')).toHaveValue('sum');
    expect(screen.getByTestId('site-dispatch-table-agg-short')).toHaveValue('sum');
    expect(screen.getByTestId('site-dispatch-table-summary')).toBeInTheDocument();
  });
});
