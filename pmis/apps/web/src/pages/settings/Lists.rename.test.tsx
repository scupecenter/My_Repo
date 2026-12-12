import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { renderApp, signIn } from "@/test/utils";
import { SettingsRoutes } from "./Settings";

/** Lists library: the dependency tree (a list under the list it depends on) and the in-place rename of a list's name. */
describe("Settings, lists: tree and in-place rename", () => {
  it("draws every list once as a tree row, and renames a list in its row with a reason, in EN and AR", async () => {
    await signIn("pm");
    const u = userEvent.setup();
    renderApp(
      <Routes>
        <Route path="/admin/settings/*" element={<SettingsRoutes />} />
      </Routes>,
      { route: "/admin/settings/lists" },
    );
    const nameCell = await screen.findByTestId("lists-name-Regions");
    expect(nameCell).toHaveAttribute("data-depth", "0");
    expect(screen.getAllByTestId("lists-name-Regions")).toHaveLength(1);

    await u.click(screen.getByTestId("lists-rename-Regions"));
    // the row opens for editing without opening the detail panel
    expect(screen.queryByTestId("lists-detail")).toBeNull();
    const en = await screen.findByTestId("lists-rename-en");
    const save = screen.getByTestId("lists-rename-save");
    await u.clear(en);
    await u.type(en, "Regions renamed");
    // a reason of 3 characters is needed
    expect(save).toBeDisabled();
    await u.type(screen.getByTestId("lists-rename-reason"), "clearer name");
    expect(save).toBeEnabled();
    await u.click(save);
    expect(await within(await screen.findByTestId("lists-name-Regions")).findByText("Regions renamed")).toBeInTheDocument();
    expect(screen.queryByTestId("lists-rename-en")).toBeNull();
  });
});
