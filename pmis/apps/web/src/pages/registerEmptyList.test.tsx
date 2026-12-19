import { screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { recId } from '@/mocks/registersData';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

const Routed = () => (
  <Routes>
    <Route path="/registers/:key" element={<RegisterPage />} />
  </Routes>
);

/**
 * E2E a11y (2026-12-06): an empty records list carried role="list" with no
 * listitem children, which fails axe `aria-required-children`. The list
 * container must carry no list role at all when it has no items, and keep
 * role="list" once items are present.
 */
describe('Register list: empty state has no list role', () => {
  it('an empty register list carries no role (car_dispatcher has no mock records)', async () => {
    await signIn('pm');
    renderApp(<Routed />, { route: '/registers/car_dispatcher' });
    const list = await screen.findByTestId('register-list');
    await waitFor(() => expect(screen.getByTestId('register-count')).toHaveTextContent('0'));
    expect(list).not.toHaveAttribute('role');
    expect(list.querySelectorAll('[role="listitem"]')).toHaveLength(0);
  });

  it('a register with records keeps role="list" with listitem children', async () => {
    await signIn('pm');
    renderApp(<Routed />, { route: '/registers/procurement' });
    await screen.findByTestId(`reg-row-${recId(1)}`);
    const list = screen.getByTestId('register-list');
    expect(list).toHaveAttribute('role', 'list');
    expect(list.querySelectorAll('[role="listitem"]').length).toBeGreaterThan(0);
  });
});
