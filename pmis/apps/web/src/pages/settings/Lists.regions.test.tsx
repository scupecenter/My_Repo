import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { renderApp, signIn } from "@/test/utils";
import { SettingsRoutes } from "./Settings";

/** N-109: the regions are a critical list in Lists; they are renamed, reordered and hidden there, never deleted. */
describe("Settings, lists: Regions (N-109)", () => {
  it("shows the seven regions with the hide-only note and no delete button", async () => {
    await signIn("pm");
    const u = userEvent.setup();
    renderApp(
      <Routes>
        <Route path="/admin/settings/*" element={<SettingsRoutes />} />
      </Routes>,
      { route: "/admin/settings/lists" },
    );
    await u.click(await screen.findByTestId("lists-row-Regions"));
    expect(await screen.findByTestId("lists-regions-note")).toBeInTheDocument();
    expect(await screen.findByText("TRIPOLI")).toBeInTheDocument();
    expect(screen.getByText("SEBHA")).toBeInTheDocument();
    expect(screen.queryByTestId("lists-value-delete-TRIPOLI")).toBeNull();
    // another list keeps its delete button
    await u.click(screen.getByTestId("lists-row-TeamSpecialization"));
    expect(await screen.findByTestId("lists-value-delete-Dismantle")).toBeInTheDocument();
  });
});
