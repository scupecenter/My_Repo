import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/** SL-11: choose a value in a ChooserSelect (a combobox): open it, then click its option `<testid>-opt-<value>`. `scope` narrows the search to a dialog. */
export async function pickChoice(testid: string, value: string, scope?: HTMLElement) {
  const q = scope ? within(scope) : screen;
  await userEvent.click(q.getByTestId(testid));
  await userEvent.click(await screen.findByTestId(`${testid}-opt-${value}`));
}
