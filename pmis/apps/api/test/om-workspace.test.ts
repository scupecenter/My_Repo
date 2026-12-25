import { describe, expect, it } from "vitest";
import {
  askGate, checkinValid, defaultWorkspace, nextStage, settingsVisibility,
  transitionRefusal, OM_STAGES,
} from "../src/om/om-workspace.rules";

const cfg = { require_spare_at_pac: true, require_customer_site_for_fault: true };

describe("O&M workspace/mobile/QR (999727)", () => {
  it("walks the full chain IN_EXECUTION -> ... -> RETENTION one step at a time", () => {
    const payloads: Record<string, object> = {
      READINESS: {},
      PAC: { spare_status: "available", spare_ref: "SP-1" },
      HYPERCARE_DLP: {},
      FAULT: { fault_ref: "FLT-1" },
      CUSTOMER_SITE: { customer_site_ref: "CUST-1", sub_wo_ref: "SUBWO-1" },
      FAC: { evidence_ref: "EV-1" },
      RETENTION: { retention_percent: 5 },
    };
    for (let i = 0; i < OM_STAGES.length - 1; i++) {
      const from = OM_STAGES[i];
      const to = OM_STAGES[i + 1];
      expect(nextStage(from)).toBe(to);
      expect(transitionRefusal(from, to, payloads[to], cfg)).toBeNull();
    }
    expect(nextStage("RETENTION")).toBeNull();
  });

  it("refuses skipped, backwards and ungated steps (negative)", () => {
    expect(transitionRefusal("IN_EXECUTION", "PAC", { spare_status: "available" }, cfg)).toMatch(/illegal/);
    expect(transitionRefusal("PAC", "READINESS", {}, cfg)).toMatch(/illegal/);
    expect(transitionRefusal("READINESS", "PAC", {}, cfg)).toMatch(/spare/);
    expect(transitionRefusal("READINESS", "PAC", { spare_status: "missing" }, cfg)).toMatch(/spare/);
    expect(transitionRefusal("HYPERCARE_DLP", "FAULT", {}, cfg)).toMatch(/fault_ref/);
    expect(transitionRefusal("FAULT", "CUSTOMER_SITE", { customer_site_ref: "C1" }, cfg)).toMatch(/Sub-WO/);
    expect(transitionRefusal("CUSTOMER_SITE", "FAC", {}, cfg)).toMatch(/evidence/);
    expect(transitionRefusal("FAC", "RETENTION", { retention_percent: 0 }, cfg)).toMatch(/retention/);
    expect(transitionRefusal("FAC", "RETENTION", { retention_percent: 101 }, cfg)).toMatch(/retention/);
    expect(transitionRefusal("IN_EXECUTION", "READINESS", { discipline: "solar" }, cfg)).toMatch(/discipline/);
    expect(transitionRefusal("IN_EXECUTION", "READINESS", { discipline: "optical_fiber" }, cfg)).toBeNull();
    expect(transitionRefusal("IN_EXECUTION", "READINESS", { discipline: "grid_power" }, cfg)).toBeNull();
  });

  it("requires the QR token while the setting is on", () => {
    expect(checkinValid({ qr_token_ref: null, latitude: null, longitude: null }, true)).toBe(false);
    expect(checkinValid({ qr_token_ref: "tok-12345", latitude: 32.9, longitude: 13.18 }, true)).toBe(true);
    expect(checkinValid({ qr_token_ref: null, latitude: null, longitude: null }, false)).toBe(true);
  });

  it("refuses half or out-of-range coordinates", () => {
    expect(checkinValid({ qr_token_ref: "tok-12345", latitude: 32.9, longitude: null }, true)).toBe(false);
    expect(checkinValid({ qr_token_ref: "tok-12345", latitude: 99, longitude: 13 }, true)).toBe(false);
    expect(checkinValid({ qr_token_ref: "tok-12345", latitude: 32.9, longitude: 999 }, true)).toBe(false);
  });

  it("routes by role: external -> O&M, steering/PMO -> Portfolio, else Delivery", () => {
    const base = { external: false, systemAdmin: false, pmoViewer: false, sitesViewer: false, projectMember: true };
    expect(defaultWorkspace({ ...base, external: true, systemAdmin: true })).toBe("om");
    expect(defaultWorkspace({ ...base, systemAdmin: true })).toBe("portfolio");
    expect(defaultWorkspace({ ...base, pmoViewer: true })).toBe("portfolio");
    expect(defaultWorkspace({ ...base, sitesViewer: true, projectMember: false })).toBe("om");
    expect(defaultWorkspace(base)).toBe("delivery");
  });

  it("hides Ask from external accounts and hard-false can_execute for all", () => {
    expect(askGate(true)).toEqual({ visible: false, can_execute: false });
    expect(askGate(false)).toEqual({ visible: true, can_execute: false });
  });

  it("shows om.* settings by permission only", () => {
    expect(settingsVisibility({ external: true, systemAdmin: true, sitesViewer: true })).toBe("none");
    expect(settingsVisibility({ external: false, systemAdmin: true, sitesViewer: false })).toBe("all");
    expect(settingsVisibility({ external: false, systemAdmin: false, sitesViewer: true })).toBe("flags");
    expect(settingsVisibility({ external: false, systemAdmin: false, sitesViewer: false })).toBe("none");
  });
});
