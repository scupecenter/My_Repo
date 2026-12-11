import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { renderApp, signIn } from "@/test/utils";
import { SettingsRoutes } from "./Settings";

/** PMO foundation (contract 0.15.9643, item 1y): the PMO settings landing page links the seven scattered settings pages, and the export section saves. */
const open = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

describe("pmo settings", () => {
  it("links the seven scattered settings pages and the three PMO sections", async () => {
    await signIn("pm");
    open("/admin/settings/pmo/overview");
    for (const key of ["screens_goals", "alerts_expiry", "alerts_rules", "screens_dashboard", "data_export", "alerts_automation", "screens_capacity"]) {
      expect(await screen.findByTestId(`pmo-settings-link-${key}`)).toBeInTheDocument();
    }
    expect(await screen.findByTestId("pmo-settings-link-pmo-export")).toHaveAttribute("href", "/admin/settings/pmo/export");
    expect(await screen.findByTestId("pmo-settings-link-pmo-allocation")).toHaveAttribute("href", "/admin/settings/pmo/allocation");
    expect(await screen.findByTestId("pmo-settings-link-pmo-reports")).toHaveAttribute("href", "/admin/settings/pmo/reports");
  });

  it("saves the export section with a reason", async () => {
    await signIn("pm");
    open("/admin/settings/pmo/export");
    const user = userEvent.setup();
    expect(await screen.findByTestId("pmo-export-format")).toHaveValue("xlsx");
    await user.click(screen.getByTestId("pmo-export-save"));
    await user.type(screen.getByTestId("pmo-export-save-dialog-reason"), "pmo export test");
    await user.click(screen.getByTestId("pmo-export-save-dialog-submit"));
    expect(await screen.findByTestId("page-pmo-export-settings")).toBeInTheDocument();
  });
});
