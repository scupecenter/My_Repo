import { describe, expect, it } from "vitest";
import type { Me } from "@/api/types";
import { PERSPECTIVE_SURFACES, allowedWorkspaces, defaultWorkspace, perspectiveTab, perspectiveView, workspaceFromPath, workspaceRoute } from "./workspace";

function me(partial: Partial<Me>): Me {
  return {
    user: { id: "u1", display_name: "User", employee_id: null } as Me["user"],
    assignments: [],
    effective: { grants: [], nav: [], dashboard_tabs: ["pmo", "cw", "te"] },
    ...partial,
  } as Me;
}

const grant = (module_key: string, action = "view") =>
  ({ module_key, action, region_ids: "all" }) as Me["effective"]["grants"][number];

const assignment = (code: string, name_en: string, team = "none", is_primary = true) =>
  ({
    id: `a-${code}`,
    role: { id: `r-${code}`, code, name_en },
    team,
    is_primary,
    is_active_now: true,
  }) as Me["assignments"][number];

describe("workspaces (999746)", () => {
  it("routes each workspace into an existing engine", () => {
    expect(workspaceRoute("portfolio")).toBe("/dashboard?workspace=portfolio");
    expect(workspaceRoute("program")).toBe("/pmo");
    expect(workspaceRoute("project")).toBe("/projects");
    expect(workspaceRoute("delivery")).toBe("/dashboard?workspace=delivery");
    expect(workspaceRoute("om")).toBe("/dashboard?workspace=om");
    expect(workspaceFromPath("/dashboard", "?workspace=om")).toBe("om");
    expect(workspaceFromPath("/sites", "?layout=hub&scope=om")).toBe("om");
    expect(workspaceFromPath("/sites", "?layout=hub")).toBe("delivery");
    expect(workspaceFromPath("/portfolio", "")).toBe("portfolio");
    expect(workspaceFromPath("/pmo", "")).toBe("program");
    expect(workspaceFromPath("/projects", "")).toBe("project");
  });

  it("perspectives scope real dashboard data and open real surfaces", () => {
    expect(perspectiveTab("portfolio")).toBe("pmo");
    expect(perspectiveTab("program")).toBe("pmo");
    expect(perspectiveTab("project")).toBe("pmo");
    expect(perspectiveTab("delivery")).toBe("cw");
    expect(perspectiveTab("om")).toBe("pmo");
    // the figures are filtered by the workflow view, not only the tab chrome
    expect(perspectiveView("portfolio")).toBe("");
    expect(perspectiveView("program")).toBe("");
    expect(perspectiveView("project")).toBe("");
    expect(perspectiveView("delivery")).toBe("CW");
    expect(perspectiveView("om")).toBe("OM");
    expect(PERSPECTIVE_SURFACES).toEqual({
      portfolio: "/portfolio", program: "/pmo", project: "/projects",
      delivery: "/sites", om: "/sites?layout=hub&scope=om",
    });
  });

  it("gives a System Admin all three and a guest none", () => {
    expect(allowedWorkspaces(me({ is_system_admin: true }))).toEqual(["portfolio", "program", "project", "delivery", "om"]);
    expect(allowedWorkspaces(me({ assignments: [assignment("GUEST", "Guest")] }))).toEqual([]);
    expect(defaultWorkspace(me({ assignments: [assignment("GUEST", "Guest")] }))).toBeNull();
  });

  it("routes an O&M-primary role to O&M", () => {
    const om = me({
      assignments: [assignment("OM_LEAD", "Operations and Maintenance Lead")],
      effective: { grants: [grant("dashboard"), grant("warranty_dlp")], nav: [], dashboard_tabs: ["pmo"] },
    });
    expect(allowedWorkspaces(om)).toContain("om");
    expect(defaultWorkspace(om)).toBe("om");
  });

  it("routes CW/TE delivery teams to Delivery and PMO to Portfolio", () => {
    const cw = me({
      assignments: [assignment("CW_ENG", "Civil Works Engineer", "cw")],
      effective: { grants: [grant("sites")], nav: [], dashboard_tabs: ["cw"] },
    });
    expect(allowedWorkspaces(cw)).toEqual(["project", "delivery"]);
    expect(defaultWorkspace(cw)).toBe("delivery");
    const pmo = me({
      assignments: [assignment("PMO_MANAGER", "PMO Manager")],
      effective: { grants: [grant("dashboard")], nav: ["portfolio"], dashboard_tabs: ["pmo"] },
    });
    expect(allowedWorkspaces(pmo)).toEqual(["portfolio", "program", "project"]);
    expect(defaultWorkspace(pmo)).toBe("portfolio");
  });

  it("opens O&M from the owning register grants alone", () => {
    const warranty = me({
      effective: { grants: [grant("corrective_work_orders")], nav: [], dashboard_tabs: [] },
    });
    expect(allowedWorkspaces(warranty)).toEqual(["om"]);
    expect(defaultWorkspace(warranty)).toBe("om");
  });
});
