import type { UserEvent } from '@testing-library/user-event';
import { screen } from '@testing-library/react';

/** Pick an option of a ChooserSelect by its id (the value a native select option had): open the field, then click the option. */
export async function pickChooser(u: UserEvent, testid: string, id: string, root?: HTMLElement): Promise<void> {
  const field = root ? root.querySelector<HTMLElement>(`[data-testid="${testid}"]`)! : screen.getByTestId(testid);
  await u.click(field);
  await u.click(await screen.findByTestId(`${testid}-opt-${id}`));
}
