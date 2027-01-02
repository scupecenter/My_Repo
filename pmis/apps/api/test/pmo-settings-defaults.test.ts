import { describe, expect, it } from "vitest";
import {
  SETTINGS_DEFAULT_REVIEW,
  auditSettingsDefaults,
  settingsDefaultErrors,
} from "../src/pmo-features/settings-defaults.rules";

describe("settings-defaults review (PMO8-20261214-06)", () => {
  it("classifies every known section with bilingual reasons", () => {
    for (const review of Object.values(SETTINGS_DEFAULT_REVIEW)) {
      expect(review.reason_en).toBeTruthy();
      expect(review.reason_ar).toBeTruthy();
    }
    expect(SETTINGS_DEFAULT_REVIEW.portal!.verdict).toBe("keep_off");
    expect(SETTINGS_DEFAULT_REVIEW.benefits!.verdict).toBe("safe_on");
  });
  it("warns on safe sections left off, without erroring", () => {
    const audit = auditSettingsDefaults({ benefits: false, roadmap: true, portal: false });
    expect(audit.safe_on_but_off).toEqual(["benefits"]);
    expect(settingsDefaultErrors({ benefits: false, roadmap: true, portal: false })).toEqual([]);
  });
  it("errors when a guarded section is on without admin activation", () => {
    expect(settingsDefaultErrors({ ai: true, portal: true })).toEqual([
      "on_without_admin_activation:ai",
      "on_without_admin_activation:portal",
    ]);
    expect(settingsDefaultErrors({ ai: true }, ["ai"])).toEqual([]);
  });
  it("flags unreviewed sections instead of inheriting a default", () => {
    expect(settingsDefaultErrors({ mystery: true })).toEqual(["unreviewed_section:mystery"]);
  });
});
