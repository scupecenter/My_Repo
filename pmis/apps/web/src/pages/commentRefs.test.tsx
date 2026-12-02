import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { UI_FEATURES_SEED } from '@/api/uiFeatures';
import { renderApp, signIn } from '@/test/utils';
import { InterfaceSettings } from './settings/InterfaceSettings';

/** 0.15.3954 (LNK-2): naming records in comments is off by default; the switch is in Settings > Screens > Interface. */
describe('Records in comments', () => {
  it('is off by default', () => {
    expect(UI_FEATURES_SEED.comment_refs?.enabled).toBe(false);
  });
  it('shows the switch off and lets a System Admin turn it on, then asks for a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/x" element={<InterfaceSettings />} /></Routes>, { route: '/x' });
    expect(await screen.findByTestId('ui-comment-refs')).toBeInTheDocument();
    const toggle = await screen.findByTestId('ui-comment-refs-enabled');
    expect(toggle).not.toBeChecked();
    await u.click(toggle);
    expect(toggle).toBeChecked();
    await u.click(screen.getByTestId('ui-save'));
    expect(await screen.findByTestId('ui-dialog')).toBeInTheDocument();
  });
});
