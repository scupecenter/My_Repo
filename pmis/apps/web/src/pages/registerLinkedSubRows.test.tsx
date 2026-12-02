import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTheme } from '@/i18n';
import { setExtra } from '@/lib/uiExtras';
import { recId } from '@/mocks/registersData';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

/**
 * R3-36 wiring: a register row shows the "N linked" button only when the person switched the option on (Settings >
 * On this device, off by default), and the button opens the linked records as sub-rows under the row.
 */
const state = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock('@/api/p4c', async (importOriginal) => ({ ...(await importOriginal<object>()), useRelatedRecords: () => ({ data: state.data }) }));

const Routed = () => <Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>;
const TARGET = recId(1); // the first Procurement record (PR-2026-014)
const LINKED = [{ direction: 'outgoing', register_key: 'hlc', items: [{ record_id: 'r2', title: 'HLC-1', state: 'approved' }] }];

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); state.data = undefined; });

describe('linked sub-rows on the register list', () => {
  it('no button while the option is off (the default)', async () => {
    state.data = LINKED;
    await signIn('pm');
    applyTheme('light');
    renderApp(<Routed />, { route: '/registers/procurement' });
    await screen.findByTestId(`reg-row-${TARGET}`);
    expect(screen.queryByTestId(`reg-linked-${TARGET}`)).not.toBeInTheDocument();
  });

  it('with the option on, the row with links shows the count and opens the sub-rows', async () => {
    state.data = LINKED;
    setExtra('linked_subrows', true);
    await signIn('pm');
    applyTheme('light');
    renderApp(<Routed />, { route: '/registers/procurement' });
    const u = userEvent.setup();
    const btn = await screen.findByTestId(`reg-linked-${TARGET}`);
    expect(btn).toHaveTextContent('1');
    await u.click(btn);
    expect(await screen.findByTestId(`reg-subrows-${TARGET}`)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'HLC-1' })).toHaveAttribute('href', '/registers/hlc?record=r2');
    await u.click(btn);
    expect(screen.queryByTestId(`reg-subrows-${TARGET}`)).not.toBeInTheDocument();
  });
});
