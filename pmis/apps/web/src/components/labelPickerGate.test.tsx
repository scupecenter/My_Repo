import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { LabelPicker } from './LabelPicker';

describe('LabelPicker hide (DAY1-13)', () => {
  it('hiding a label asks first, keeps it until OK, then hides it', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<LabelPicker onPick={() => undefined} />);
    await u.click(await screen.findByTestId('labels-open'));
    await u.type(await screen.findByTestId('label-new-name'), 'gate label');
    await u.click(screen.getByTestId('label-new-add'));
    const hide = await screen.findByTestId('label-hide-gate label');
    await u.click(hide);
    expect(await screen.findByTestId('confirm')).toBeInTheDocument(); // the gate appears
    expect(screen.getByTestId('label-hide-gate label')).toBeInTheDocument(); // the label is still there
    await u.click(screen.getByTestId('confirm-ok'));
    await waitFor(() => expect(screen.queryByTestId('label-hide-gate label')).toBeNull());
  });
});
