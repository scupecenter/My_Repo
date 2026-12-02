import { expect } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/** SL-11: choose a value in a ChooserSelect (a combobox): open it, then click its option `<testid>-opt-<value>`. `scope` narrows the search to a dialog. */
export async function pickChoice(testid: string, value: string, scope?: HTMLElement) {
  const q = scope ? within(scope) : screen;
  await userEvent.click(q.getByTestId(testid));
  await userEvent.click(await screen.findByTestId(`${testid}-opt-${value}`));
}

/** Choose by the option's visible name (what a person reads). */
export async function pickChoiceByName(testid: string, name: string | RegExp, scope?: HTMLElement) {
  const q = scope ? within(scope) : screen;
  await userEvent.click(q.getByTestId(testid));
  const panel = await screen.findByTestId(`${testid}-panel`);
  await userEvent.click(await within(panel).findByRole('option', { name }));
}

/** Choose the option at a position of the open list (0 is the first, as `option[n]` of a native select). */
export async function pickChoiceAt(testid: string, index: number, scope?: HTMLElement) {
  const q = scope ? within(scope) : screen;
  await userEvent.click(q.getByTestId(testid));
  const panel = await screen.findByTestId(`${testid}-panel`); // only this chooser's list, not other options on the page
  await waitFor(() => expect(within(panel).getAllByRole('option').length).toBeGreaterThan(index));
  await userEvent.click(within(panel).getAllByRole('option')[index]!);
}

/** The values of the options a chooser offers (opens it, reads, closes it). */
export async function listChoices(testid: string, scope?: HTMLElement): Promise<string[]> {
  const q = scope ? within(scope) : screen;
  await userEvent.click(q.getByTestId(testid));
  const panel = await screen.findByTestId(`${testid}-panel`);
  const ids = within(panel).queryAllByRole('option').map((o) => (o.getAttribute('data-testid') ?? '').slice(`${testid}-opt-`.length));
  await userEvent.keyboard('{Escape}');
  return ids;
}

/** The label a chooser shows for its current value. */
export const chosenLabel = (testid: string) => (screen.getByTestId(testid) as HTMLInputElement).placeholder;
