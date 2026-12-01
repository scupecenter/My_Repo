import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { CustomRegistersHub } from './CustomRegistersHub';
import { DataHubPage } from './DataHub';
import { FinanceHubPage } from './FinanceHub';

/** FINAL-D3 (places): the same alerts strip, one component and one endpoint, on the three hub pages. */
const page = (path: string, el: JSX.Element) => renderApp(<Routes><Route path={path} element={el} /></Routes>, { route: path });
describe('alerts strip on the hub pages', () => {
  it('shows on the Data hub', async () => {
    await signIn('pm');
    page('/data-hub', <DataHubPage />);
    expect(await screen.findByTestId('dash-alerts-strip')).toBeInTheDocument();
  });
  it('shows on the Finance hub', async () => {
    await signIn('pm');
    page('/finance-hub', <FinanceHubPage />);
    expect(await screen.findByTestId('dash-alerts-strip')).toBeInTheDocument();
  });
  it('shows on the Custom registers hub', async () => {
    await signIn('pm');
    page('/custom-registers', <CustomRegistersHub />);
    expect(await screen.findByTestId('dash-alerts-strip')).toBeInTheDocument();
  });
});
