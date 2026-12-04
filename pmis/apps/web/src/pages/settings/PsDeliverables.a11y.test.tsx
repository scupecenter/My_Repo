import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderApp, signIn } from "@/test/utils";
import { PsDeliverables } from './PsDeliverables';

describe('PS deliverables settings: accessible names', () => {
  it('names the kind and mode selects of each line after its item code', async () => {
    await signIn('pm');
    renderApp(<PsDeliverables />);
    const kind = await screen.findByTestId('ps-deliv-kind-1.3');
    const mode = screen.getByTestId('ps-deliv-mode-1.3');
    expect(kind.getAttribute('aria-label')).toMatch(/ - 1\.3$/);
    expect(mode.getAttribute('aria-label')).toMatch(/ - 1\.3$/);
    expect(kind.getAttribute('aria-label')).not.toBe(mode.getAttribute('aria-label'));
    expect(screen.getByTestId('ps-deliv-kind-1.5').getAttribute('aria-label')).toMatch(/ - 1\.5$/);
  });
});
