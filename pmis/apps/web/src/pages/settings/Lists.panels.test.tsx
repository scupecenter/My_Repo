import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { http, HttpResponse } from "msw";
import { API_BASE } from "@/api/client";
import { server } from "@/mocks/server";
import { renderApp, signIn } from "@/test/utils";
import { SettingsRoutes } from "./Settings";

/** F17 follow-up: the import (template + xlsx, reason of 3 or more characters) and bind-to-column panels on the Lists tab. */
const settings = () =>
  renderApp(
    <Routes>
      <Route path="/admin/settings/*" element={<SettingsRoutes />} />
    </Routes>,
    { route: "/admin/settings/lists" },
  );

describe("Settings, lists: import and bind panels (F17)", () => {
  it("imports values only with an xlsx file and a reason of at least 3 characters", async () => {
    await signIn("pm");
    const u = userEvent.setup();
    settings();
    await u.click(await screen.findByTestId("lists-row-TeamSpecialization"));
    const panel = await screen.findByTestId("lists-import");
    const submit = within(panel).getByTestId("lists-import-submit");
    expect(within(panel).getByTestId("lists-template")).toBeEnabled();
    expect(submit).toBeDisabled();
    await u.upload(
      within(panel).getByTestId("lists-import-file"),
      new File(["x"], "values.xlsx"),
    );
    expect(submit).toBeDisabled();
    await u.type(within(panel).getByTestId("lists-import-reason"), "ab");
    expect(submit).toBeDisabled();
    await u.type(within(panel).getByTestId("lists-import-reason"), "c");
    expect(submit).toBeEnabled();
  });

  it("binds a list to a list column only after a register, a field and a reason of at least 3 characters", async () => {
    await signIn("pm");
    const u = userEvent.setup();
    settings();
    await u.click(await screen.findByTestId("lists-row-TeamSpecialization"));
    const panel = await screen.findByTestId("lists-bind");
    const field = within(panel).getByTestId(
      "lists-bind-field",
    ) as HTMLSelectElement;
    const submit = within(panel).getByTestId("lists-bind-submit");
    expect(field).toBeDisabled();
    expect(submit).toBeDisabled();
    const register = within(panel).getByTestId(
      "lists-bind-register",
    ) as HTMLSelectElement;
    await waitFor(() => expect(register.options.length).toBeGreaterThan(1));
    await u.selectOptions(register, register.options[1].value);
    await waitFor(() => expect(field).toBeEnabled());
    await u.type(within(panel).getByTestId("lists-bind-reason"), "ok");
    expect(submit).toBeDisabled();
    await u.type(within(panel).getByTestId("lists-bind-reason"), "k");
    expect(submit).toBeDisabled();
    expect(field.options.length).toBeGreaterThanOrEqual(1);
  });

  it("shows neither panel for the mirrored Severity list, which follows the snag severities", async () => {
    await signIn("pm");
    const u = userEvent.setup();
    settings();
    await u.click(await screen.findByTestId("lists-row-Severity"));
    expect(await screen.findByTestId("lists-mirrored")).toBeInTheDocument();
    expect(screen.queryByTestId("lists-import")).toBeNull();
    expect(screen.queryByTestId("lists-bind")).toBeNull();
  });
});

describe("Settings, lists: reorder the values in place", () => {
  it("moves a value one step with the arrow: only the values whose position changes are saved, each with a reason", async () => {
    await signIn("pm");
    const sent: { id: string; body: { sort_order?: number; reason?: string } }[] = [];
    server.use(http.patch(`${API_BASE}/list-catalogues/:code/values/:id`, async ({ params, request }) => {
      sent.push({ id: String(params.id), body: (await request.json()) as never });
      return HttpResponse.json({ ok: true });
    }));
    const u = userEvent.setup();
    settings();
    const rows = await screen.findAllByTestId(/^lists-row-/);
    await u.click(rows[0]!);
    const down = (await screen.findAllByTestId(/^lists-value-down-/))[0]!;
    await u.click(down);
    await waitFor(() => expect(sent.length).toBeGreaterThan(0));
    expect(sent.every((x) => typeof x.body.sort_order === "number" && (x.body.reason ?? "").length >= 3)).toBe(true);
  });
});

describe("Settings, lists: quick rename and hide in the row", () => {
  it("renames and hides a value in the row; Save needs a reason of 3 characters and sends the same PATCH as the full edit", async () => {
    await signIn("pm");
    const sent: { body: { label_en?: string; is_active?: boolean; reason?: string } }[] = [];
    server.use(http.patch(`${API_BASE}/list-catalogues/:code/values/:id`, async ({ request }) => {
      sent.push({ body: (await request.json()) as never });
      return HttpResponse.json({ ok: true });
    }));
    const u = userEvent.setup();
    settings();
    const rows = await screen.findAllByTestId(/^lists-row-/);
    await u.click(rows[0]!);
    const quick = (await screen.findAllByTestId(/^lists-value-quick-/))[0]!;
    await u.click(quick);
    const code = quick.getAttribute("data-testid")!.replace("lists-value-quick-", "");
    const en = screen.getByTestId(`lists-row-en-${code}`);
    await u.clear(en);
    await u.type(en, "Renamed here");
    await u.click(screen.getByTestId(`lists-row-active-${code}`));
    const save = screen.getByTestId(`lists-row-save-${code}`);
    expect(save).toBeDisabled();
    await u.type(screen.getByTestId(`lists-row-reason-${code}`), "ab");
    expect(save).toBeDisabled();
    await u.type(screen.getByTestId(`lists-row-reason-${code}`), "c");
    await u.click(save);
    await waitFor(() => expect(sent.length).toBe(1));
    expect(sent[0]!.body).toMatchObject({ label_en: "Renamed here", reason: "abc" });
    expect(typeof sent[0]!.body.is_active).toBe("boolean");
  });
});

describe("Settings, lists: deactivate with preview and redirect (0.15.9582, C9)", () => {
  it("previews the usage, offers a redirect to another active value and posts the disable", async () => {
    await signIn("pm");
    const sent: { body: { reason?: string; redirect_value_id?: string | null } }[] = [];
    server.use(http.post(`${API_BASE}/list-catalogues/:code/values/:id/disable`, async ({ request }) => {
      sent.push({ body: (await request.json()) as never });
      return HttpResponse.json({ ok: true });
    }));
    const u = userEvent.setup();
    settings();
    const rows = await screen.findAllByTestId(/^lists-row-/);
    await u.click(rows[0]!);
    const quick = (await screen.findAllByTestId(/^lists-value-quick-/))[0]!;
    await u.click(quick);
    const code = quick.getAttribute("data-testid")!.replace("lists-value-quick-", "");
    await u.click(screen.getByTestId(`lists-row-active-${code}`));
    const usage = await screen.findByTestId(`lists-row-usage-${code}`);
    await waitFor(() => expect(usage.textContent).toContain("In use"));
    const sel = screen.getByTestId(`lists-row-redirect-${code}`) as HTMLSelectElement;
    const opt = [...sel.options].find((o) => o.value);
    expect(opt).toBeTruthy();
    await u.selectOptions(sel, opt!.value);
    await u.type(screen.getByTestId(`lists-row-reason-${code}`), "retired");
    await u.click(screen.getByTestId(`lists-row-save-${code}`));
    await waitFor(() => expect(sent.length).toBe(1));
    expect(sent[0]!.body.reason).toBe("retired");
    expect(sent[0]!.body.redirect_value_id).toBe(opt!.value);
  });
});
