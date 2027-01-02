import { describe, expect, it } from "vitest";
import { formData, qrSvgUri, qrTextFor, renderForm } from "../src/library/render";

describe("QR code on a generated form", () => {
  it("builds an SVG data URI for a number and nothing for an empty or oversized text", () => {
    const uri = qrSvgUri("LIB-0001");
    expect(uri.startsWith("data:image/svg+xml;base64,")).toBe(true);
    const svg = Buffer.from(uri.split(",")[1], "base64").toString();
    expect(svg).toContain("<svg");
    expect(svg).toContain("<path");
    expect(qrSvgUri("")).toBe("");
    expect(qrSvgUri(null)).toBe("");
    expect(qrSvgUri("x".repeat(600))).toBe("");
  });
  it("is the same for the same text and differs for another", () => {
    expect(qrSvgUri("A-1")).toBe(qrSvgUri("A-1"));
    expect(qrSvgUri("A-1")).not.toBe(qrSvgUri("A-2"));
  });
  it("holds the archive link when the base address is set, else the number", () => {
    expect(qrTextFor("DN/26 0001", "https://app.example/")).toBe("https://app.example/library/archive?q=DN%2F26%200001");
    expect(qrTextFor("DN-1", undefined)).toBe("DN-1");
    expect(qrTextFor("", "https://app.example")).toBe("");
  });
  it("fills the template margin through doc.qr_svg_uri and leaves it blank for a preview", () => {
    const tpl = '<div style="content:url({{{doc.qr_svg_uri}}})">{{doc.ref_no}}</div>';
    const withQr = renderForm(tpl, formData({ doc: { ref_no: "DN-1" } }, {}, "DN-1")).html;
    expect(withQr).toContain("data:image/svg+xml;base64,");
    const preview = renderForm(tpl, formData({ doc: { ref_no: "" } }, {}, null)).html;
    expect(preview).not.toContain("data:image");
  });
});
