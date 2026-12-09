import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { api } from "@/api/client";
import type { ListCatalogue } from "@/api/types";
import { renderApp, signIn } from "@/test/utils";
import { SettingsRoutes } from "./Settings";

/** P3 lists library: a dependent list nests under its parent (the tree), and the copy makes a private copy with the same settings and active values (0.15.9533). */
const settings = () =>
  renderApp(
    <Routes>
      <Route path="/admin/settings/*" element={<SettingsRoutes />} />
    </Routes>,
    { route: "/admin/settings/lists" },
  );

describe("Settings, lists: tree and private copy (P3)", () => {
  it("a dependent list nests under its parent; the filter shows a flat list", async () => {
    await signIn("pm");
    await api.post("/list-catalogues", {
      body: { code: "VisitKind", name_en: "Visit kind", parent_catalogue: "MeetingType", reason: "tree test" },
    });
    settings();
    const child = await screen.findByTestId("lists-row-VisitKind");
    expect(child).toHaveAttribute("data-depth", "1");
    const parent = screen.getByTestId("lists-row-MeetingType");
    expect(parent).toHaveAttribute("data-depth", "0");
    const rows = Array.from(document.querySelectorAll("[data-testid^='lists-row-']"));
    expect(rows.indexOf(child)).toBe(rows.indexOf(parent) + 1);

    const u = userEvent.setup();
    await u.type(screen.getByTestId("lists-filter"), "visitkind");
    await waitFor(() => expect(screen.getByTestId("lists-row-VisitKind")).toHaveAttribute("data-depth", "0"));
  });

  it("copies a list with its settings and active values, and the copy opens", async () => {
    await signIn("pm");
    const u = userEvent.setup();
    settings();
    await u.click(await screen.findByTestId("lists-row-RiskStatus"));
    await u.click(await screen.findByTestId("lists-copy"));
    expect(await screen.findByTestId("lists-copy-hint")).toBeInTheDocument();
    expect(screen.getByTestId("lists-in-code")).toHaveValue("RiskStatusCopy");
    await u.type(screen.getByTestId("lists-dialog-reason"), "own copy");
    await u.click(screen.getByTestId("lists-dialog-submit"));
    await waitFor(() => expect(screen.queryByTestId("lists-dialog")).toBeNull());
    const copy = await screen.findByTestId("lists-row-RiskStatusCopy");
    expect(copy).toBeInTheDocument();
    const created = (await api.get<ListCatalogue>("/list-catalogues/RiskStatusCopy")) as ListCatalogue;
    expect(created.allow_other).toBe(true); // the setting came with the copy
    expect(created.values.map((v) => v.code)).toEqual(["Open", "Monitoring", "Closed", "Materialized"]);
  });
});
