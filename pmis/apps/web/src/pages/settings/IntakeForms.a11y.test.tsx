import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderApp, signIn } from "@/test/utils";
import { IntakeForms } from './IntakeForms';

describe('Intake forms settings: accessible names', () => {
  it('labels the site search box of the new form dialog', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<IntakeForms />);
    await u.click(await screen.findByTestId('intake-new'));
    const q = await screen.findByTestId('intake-f-site-q');
    expect(q.getAttribute('aria-label')).toBeTruthy();
    expect(q.getAttribute('aria-label')).toBe(q.getAttribute('placeholder'));
  });
});
