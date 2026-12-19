import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router-dom";
import { server } from "@/mocks/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@/i18n";
import { RegisterCard } from "./dashboardRegisterCard";

/** The per-register dashboard card (0.15.1981): counts of the register, "not available" when the caller may not see it. */
const wrap = (ui: React.ReactElement) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter>{ui}</MemoryRouter>
  </QueryClientProvider>
);

describe("RegisterCard", () => {
  it("shows the approved and in-progress counts of the register and links to it", async () => {
    server.use(
      http.get("*/dashboard/register-cards", () =>
        HttpResponse.json({ items: [{ register_key: "warehouse", name_en: "Warehouse", name_ar: "المستودع", module_key: "warehouse", approved: 12, in_progress: 3 }] }),
      ),
    );
    render(wrap(<RegisterCard registerKey="warehouse" title="Warehouse" />));
    await waitFor(() => expect(screen.getByTestId("dash-register-warehouse-approved")).toHaveTextContent("12"));
    expect(screen.getByTestId("dash-register-warehouse-approved").closest("a")).toHaveAttribute("href", "/registers/warehouse");
    expect(screen.getByTestId("dash-register-warehouse-open")).toHaveTextContent("3");
  });

  it("shows the not-available note when the register is left out of the answer", async () => {
    server.use(http.get("*/dashboard/register-cards", () => HttpResponse.json({ items: [] })));
    render(wrap(<RegisterCard registerKey="finance" title="Finance" />));
    await waitFor(() => expect(screen.getByTestId("dash-register-finance-na")).toBeInTheDocument());
  });
});
