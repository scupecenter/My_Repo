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
    const whoOpts = await screen.findAllByTestId(/^access-why-person-opt-/);
    expect(whoOpts.length).toBeGreaterThan(0);
    const mod = screen.getByTestId('access-why-module') as HTMLSelectElement;
    await waitFor(() => expect(mod.querySelectorAll('option').length).toBeGreaterThan(1));
    await u.click(whoOpts[0]!);
    await u.selectOptions(mod, (mod.querySelectorAll('option')[1] as HTMLOptionElement).value);
    expect((await screen.findByTestId('access-why-result')).textContent?.length).toBeGreaterThan(10);
  });
});
