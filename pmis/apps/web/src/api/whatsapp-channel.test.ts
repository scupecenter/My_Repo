import { describe, expect, it } from "vitest";
import { WHATSAPP_MAX_TEXT, previewWhatsappTemplate, whatsappTemplateProblem } from "./whatsapp-channel";

/** WhatsApp channel web client: the template preview and the template check. Pure; no network, no mocks. */
describe("whatsapp template preview", () => {
  it("shows sample values for the default text", () => {
    expect(previewWhatsappTemplate("")).toBe("Task T-102 assigned\nhttps://pmis.example/tasks/T-102");
    expect(previewWhatsappTemplate("{title} ({event})")).toBe("Task T-102 assigned (task_assigned)");
    expect(previewWhatsappTemplate("{title} at {at}", "approval_due")).toBe("Task T-102 assigned at 2026-12-04 09:30");
  });

  it("cuts the preview to the channel limit of 1000", () => {
    expect(WHATSAPP_MAX_TEXT).toBe(1000);
    const cut = previewWhatsappTemplate("y".repeat(1500));
    expect(cut).toHaveLength(1000);
    expect(cut.endsWith("…")).toBe(true);
  });
});

describe("whatsapp template check", () => {
  it("accepts a good template and refuses a long one or an unknown placeholder", () => {
    expect(whatsappTemplateProblem({ default: "{title}\n{link}" })).toBeNull();
    expect(whatsappTemplateProblem({ default: "x".repeat(501) })).toMatch(/length/);
    expect(whatsappTemplateProblem({ default: "Hi {name}" })).toMatch(/placeholders/);
  });
});
