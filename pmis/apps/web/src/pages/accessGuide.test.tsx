import { screen } from '@testing-library/react';
import { pickChoiceAt } from '@/test/chooser';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { Assignments } from './Assignments';

describe('N-047 how access works', () => {
  it('opens the short diagram and explains a verdict for a person and module', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Assignments />);
    await u.click(await screen.findByTestId('access-guide-toggle'));
    expect(screen.getByTestId('access-guide-steps').querySelectorAll('li')).toHaveLength(4);
    await screen.findByTestId('access-why-person');
    await pickChoiceAt('access-why-person', 1);
    await pickChoiceAt('access-why-module', 1);
    expect((await screen.findByTestId('access-why-result')).textContent?.length).toBeGreaterThan(10);
  });
});
