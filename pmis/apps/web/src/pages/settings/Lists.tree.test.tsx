import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { API_BASE } from "@/api/client";
import { server } from "@/mocks/server";
import { renderApp, signIn } from "@/test/utils";
import { SettingsRoutes } from "./Settings";
import { seedLists } from "@/mocks/handlers.lists";

/** Lists library: the tree (a dependent list under its parent), the in-place rename and the private copy. */
const settings = () =>
  renderApp(
    <Routes>
      <Route path="/admin/settings/*" element={<SettingsRoutes />} />
    </Routes>,
    { route: "/admin/settings/lists" },
  );

describe("Settings, lists: tree, rename and private copy", () => {
  it("nests a dependent list under its parent and flattens while the filter is typed", async () => {
    await signIn("pm");
    server.use(
      http.get(`${API_BASE}/list-catalogues`, () => {
        const items = seedLists().map((c) => ({ ...c, values: c.values.filter((v) => v.is_active) }));
        const child = { ...items.find((c) => c.code === "StaffStatus")!, code: "StaffStatusChild", name_en: "Staff status child", parent_catalogue: "StaffStatus", used_by: [] };
        return HttpResponse.json({ items: [...items, child] });
      }),
    );
    const u = userEvent.setup();
    settings();
    const parent = await screen.findByTestId("lists-row-StaffStatus");
    const child = await screen.findByTestId("lists-row-StaffStatusChild");
    // The child sits right under its parent and carries the child marker.
    expect(parent.compareDocumentPosition(child) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(child).getByTestId("lists-child-StaffStatusChild")).toBeInTheDocument();
    // The filter returns to the flat list: no indent marker.
    await u.type(screen.getByTestId("lists-filter"), "Staff");
    await waitFor(() => expect(screen.queryByTestId("lists-child-StaffStatusChild")).not.toBeInTheDocument());
    expect(screen.getByTestId("lists-row-StaffStatusChild")).toBeInTheDocument();
  });

  it("renames a list in place, with an optional reason", async () => {
    await signIn("pm");
    const u = userEvent.setup();
    settings();
    await u.click(await screen.findByTestId("lists-rename-StaffStatus"));
    const en = screen.getByTestId("lists-rename-en-StaffStatus");
    await u.clear(en);
    await u.type(en, "Staff status new");
    expect(screen.getByTestId("lists-rename-save-StaffStatus")).toBeEnabled();
    await u.click(screen.getByTestId("lists-rename-save-StaffStatus"));
    await waitFor(() => expect(screen.getByTestId("lists-row-StaffStatus")).toHaveTextContent("Staff status new"));
  });

  it("makes a private copy with every value of the source", async () => {
    await signIn("pm");
    const u = userEvent.setup();
    settings();
    await u.click(await screen.findByTestId("lists-copy-StaffStatus"));
    const dialog = await screen.findByTestId("lists-copy-dialog");
    expect((within(dialog).getByTestId("lists-copy-code") as HTMLInputElement).value).toBe("StaffStatusCopy");
    await u.click(within(dialog).getByTestId("lists-copy-dialog-submit"));
    // The copy is in the library, with the two values of the source.
    const row = await screen.findByTestId("lists-row-StaffStatusCopy");
    await u.click(row);
    const detail = await screen.findByTestId("lists-detail");
    await waitFor(() => expect(within(detail).getAllByText("Active").length).toBeGreaterThan(0));
    expect(within(detail).getAllByText("Inactive").length).toBeGreaterThan(0);
  });
});
