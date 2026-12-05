import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderApp, signIn } from "@/test/utils";
import { RegistersOpenSettings } from './RegistersOpenSettings';

describe('Registers open settings: accessible names', () => {
  it('names each due-field select after its register', async () => {
    await signIn('pm');
    renderApp(<RegistersOpenSettings />);
    const sels = await screen.findAllByTestId(/^registers-open-due-/);
    await waitFor(() => expect(sels.length).toBeGreaterThan(1));
    for (const s of sels) {
      const row = s.closest('tr')!.querySelector('td')!.textContent!;
      expect(s.getAttribute('aria-label')).toMatch(/ - /);
      expect(s.getAttribute('aria-label')!.endsWith(row)).toBe(true);
    }
    expect(new Set(sels.map((s) => s.getAttribute('aria-label'))).size).toBe(sels.length);
  });
});
