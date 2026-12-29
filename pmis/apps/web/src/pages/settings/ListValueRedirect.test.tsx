import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { renderApp, signIn } from "@/test/utils";
import { SettingsRoutes } from "./Settings";

/** C9: the panel that retires a list value and moves its open records: preview first, the real step only after a preview and a reason. */
const settings = () =>
  renderApp(
    <Routes>
      <Route path="/admin/settings/*" element={<SettingsRoutes />} />
    </Routes>,
    { route: "/admin/settings/lists" },
  );

describe("Settings, lists: retire a value and move its records (C9)", () => {
  it("applies only after a preview, two different values and a reason of at least 3 characters", async () => {
    await signIn("pm");
    const u = userEvent.setup();
    settings();
    await u.click(await screen.findByTestId("lists-row-StaffStatus"));
    const panel = await screen.findByTestId("lists-redirect");
    const preview = within(panel).getByTestId("lists-redirect-preview");
    const apply = within(panel).getByTestId("lists-redirect-apply");
    expect(preview).toBeDisabled();
    expect(apply).toBeDisabled();
    const from = within(panel).getByTestId("lists-redirect-from") as HTMLSelectElement;
    const to = within(panel).getByTestId("lists-redirect-to") as HTMLSelectElement;
    await u.selectOptions(from, from.options[1]!.value);
    expect(Array.from(to.options).some((o) => o.value === from.value)).toBe(false);
    await u.selectOptions(to, to.options[1]!.value);
    await u.type(within(panel).getByTestId("lists-redirect-reason"), "ab");
    expect(preview).toBeDisabled();
    await u.type(within(panel).getByTestId("lists-redirect-reason"), "c");
    expect(preview).toBeEnabled();
    expect(apply).toBeDisabled();
    await u.click(preview);
    expect(await within(panel).findByTestId("lists-redirect-result")).toBeInTheDocument();
    expect(apply).toBeEnabled();
    await u.click(apply);
    await waitFor(() => expect(within(screen.getByTestId("lists-redirect")).getByTestId("lists-redirect-from")).toHaveValue(""));
    expect(screen.queryByTestId("lists-redirect-result")).not.toBeInTheDocument();
  });

  it("is not offered on the mirrored Severity list", async () => {
    await signIn("pm");
    const u = userEvent.setup();
    settings();
    await u.click(await screen.findByTestId("lists-row-Severity"));
    await screen.findByTestId("lists-value-CRITICAL");
    expect(screen.queryByTestId("lists-redirect")).not.toBeInTheDocument();
  });
});
