import { screen, waitFor } from '@testing-library/react';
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
    await u.click(screen.getByTestId('access-why-person'));
    await u.click((await screen.findAllByTestId(/^access-why-person-opt-.+/))[0]);
    await u.click(screen.getByTestId('access-why-module'));
    await u.click((await screen.findAllByTestId(/^access-why-module-opt-.+/))[0]);
    expect((await screen.findByTestId('access-why-result')).textContent?.length).toBeGreaterThan(10);
  });
});
