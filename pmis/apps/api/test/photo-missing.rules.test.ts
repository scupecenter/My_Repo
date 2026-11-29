import { describe, expect, it } from "vitest";
import { countPhotos, photoMinCount, photosMissing } from "../src/documents/photo-missing.rules";

const img = (over: Record<string, unknown> = {}) => ({ mime_type: "image/jpeg", is_current: true, superseded_by: null, ...over });

describe("D6 missing photo indicator", () => {
  it("reads min_count only when it is a positive integer", () => {
    expect(photoMinCount({ min_count: 3 })).toBe(3);
    expect(photoMinCount({ min_count: 0 })).toBeNull();
    expect(photoMinCount({ camera_only: true })).toBeNull();
    expect(photoMinCount(null)).toBeNull();
    expect(photoMinCount("x")).toBeNull();
  });
  it("counts only current, not superseded image files", () => {
    expect(countPhotos([img(), img({ mime_type: "application/pdf" }), img({ is_current: false }), img({ superseded_by: "x" }), img({ mime_type: "IMAGE/PNG" })])).toBe(2);
  });
  it("is the minimum less the photos, never below 0, null without a minimum", () => {
    expect(photosMissing({ min_count: 3 }, [img()])).toBe(2);
    expect(photosMissing({ min_count: 1 }, [img(), img()])).toBe(0);
    expect(photosMissing(null, [])).toBeNull();
  });
});

import { blocksSend, photoGapLabels, photoGapsFromRows } from "../src/documents/photo-missing.rules";

const row = (over: Record<string, unknown> = {}) => ({ slot_id: "s1", doc_code: "P1", name_en: "Photos", name_ar: null, candidate_label: null, spec: null, dt_photo_rules: { min_count: 2, blocks_send: true }, historical: false, mime_type: "image/jpeg", is_current: true, superseded_by: null, ...over });

describe("N-100 blocking photo minimum", () => {
  it("is off unless blocks_send is true", () => {
    expect(blocksSend({ min_count: 2 })).toBe(false);
    expect(blocksSend(null)).toBe(false);
    expect(blocksSend({ blocks_send: true })).toBe(true);
  });
  it("lists a slot below its minimum and clears it when met", () => {
    const one = photoGapsFromRows([row()]);
    expect(one).toHaveLength(1);
    expect(one[0]!.missing).toBe(1);
    expect(photoGapLabels(one)).toEqual(["P1: 1 photo"]);
    expect(photoGapsFromRows([row(), row()])).toEqual([]);
  });
  it("ignores off types, slots without files count zero, and the rules of the slot's own version win", () => {
    expect(photoGapsFromRows([row({ dt_photo_rules: { min_count: 2 } })])).toEqual([]);
    expect(photoGapsFromRows([row({ mime_type: null, is_current: null })])[0]!.missing).toBe(2);
    expect(photoGapsFromRows([row({ spec: { photo_rules: { min_count: 2 } } })])).toEqual([]);
  });
  it("exempts historical tasks", () => {
    expect(photoGapsFromRows([row({ historical: true })])).toEqual([]);
  });
});
