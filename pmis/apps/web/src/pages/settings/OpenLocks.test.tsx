import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { OpenLocks } from './OpenLocks';

describe('Settings, Security: open locks (U-09 step 5)', () => {
  it('lists every open lock with its kind, narrows by kind and offers no lock or unlock', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<OpenLocks />, { route: '/' });
    expect(await screen.findByTestId('ol-table')).toBeInTheDocument();
    expect(screen.getByTestId('ol-count')).toHaveTextContent('2');
    expect(screen.queryByRole('button')).toBeNull();
    await u.selectOptions(screen.getByTestId('ol-kind'), 'wh_item');
    expect(await screen.findByTestId('ol-row-wh_item-0')).toBeInTheDocument();
    expect(screen.queryByTestId('ol-row-register_record-0')).toBeNull();
  });
});
