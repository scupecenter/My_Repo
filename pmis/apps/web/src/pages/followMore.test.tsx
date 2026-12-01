import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FOLLOW_MORE_SEED } from '@/api/followMore';
import { renderApp, signIn } from '@/test/utils';
import { FollowMoreTab } from './settings/FollowMoreTab';

/** R6 (migration 1571): following more items is off by default. */
describe('Follow more tab', () => {
  it('is off by default', () => {
    expect(FOLLOW_MORE_SEED.enabled).toBe(false);
  });

  it('shows the switch off, the kinds disabled; turning it on opens them and enables save', async () => {
    await signIn('pm');
    renderApp(<FollowMoreTab />);
    expect(await screen.findByTestId('page-follow-more')).toBeInTheDocument();
    expect(screen.getByTestId('follow-enabled')).not.toBeChecked();
    expect(screen.getByTestId('follow-snag')).toBeDisabled();
    expect(screen.getByTestId('follow-save')).toBeDisabled();
    fireEvent.click(screen.getByTestId('follow-enabled'));
    expect(screen.getByTestId('follow-snag')).toBeEnabled();
    expect(screen.getByTestId('follow-save')).toBeEnabled();
  });
});
