import { describe, expect, it } from "vitest";
import { askVisible, isWorkspaceKey, workspaceOfLocation, WORKSPACE_ROUTES } from "./workspaceRouting";

describe("workspace switcher routing (999745)", () => {
  it("routes Portfolio / Delivery / O&M to the existing engines", () => {
    expect(WORKSPACE_ROUTES).toEqual({
      portfolio: "/portfolio",
      delivery: "/dashboard",
      om: "/dashboard?workspace=om",
    });
    expect(isWorkspaceKey("om")).toBe(true);
    expect(isWorkspaceKey("admin")).toBe(false);
    expect(isWorkspaceKey(null)).toBe(false);
  });

  it("derives the active workspace from the location", () => {
    expect(workspaceOfLocation("/portfolio", "")).toBe("portfolio");
    expect(workspaceOfLocation("/pmo", "")).toBe("portfolio");
    expect(workspaceOfLocation("/dashboard", "?workspace=om")).toBe("om");
    expect(workspaceOfLocation("/sites", "?layout=hub&scope=om")).toBe("om");
    expect(workspaceOfLocation("/field", "")).toBe("om");
    expect(workspaceOfLocation("/dashboard", "")).toBe("delivery");
    expect(workspaceOfLocation("/projects", "")).toBe("delivery");
  });

  it("hides Ask from external accounts", () => {
    expect(askVisible(true)).toBe(false);
    expect(askVisible(false)).toBe(true);
  });
});
