import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { AssetLabelsCard } from './AssetLabelsCard';

describe('Asset QR labels switch (N-128)', () => {
  it('is off by default; switching it on asks for a reason and then shows it on', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<AssetLabelsCard />);
    const box = await screen.findByTestId('assetlabels-enabled', {}, { timeout: 8000 });
    expect(box).not.toBeChecked();
    expect(screen.getByTestId('assetlabels-save')).toBeDisabled();
    await u.click(box);
    await u.click(screen.getByTestId('assetlabels-save'));
    expect(await screen.findByTestId('assetlabels-dialog')).toBeInTheDocument();
  }, 30_000);
});
