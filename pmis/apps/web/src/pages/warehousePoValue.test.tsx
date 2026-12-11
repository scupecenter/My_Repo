import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { recId } from '@/mocks/registersData';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

const Routed = () => <Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>;

describe('warehouse record: the value of its purchase order (K2b, migration 6011)', () => {
  it('shows the order value next to the link, read only', async () => {
    await signIn('pm');
    renderApp(<Routed />, { route: `/registers/warehouse?record=${recId(21)}` });
    const link = await screen.findByTestId('reg-wh-po-link');
    expect(link.getAttribute('href')).toBe(`/registers/procurement?record=${recId(1)}`);
    expect(screen.getByTestId('reg-wh-po-value')).toHaveTextContent('125000');
    expect(screen.getByTestId('reg-wh-po-value')).toHaveTextContent('LYD');
  });
});
