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

const row = (over: Record<string, unknown> = {}) => ({ slot_id: "s1", doc_code: "P1", name_en: "Photos", name_ar: null, candidate_label: null, spec: null, dt_photo_rules: { min_count: 2, blocks_send: true }, historical: false, mime_type: "image/jpeg", is_current: true, superseded_by: null, shot_type: null, ...over });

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

import { shotTypes, shotsMissing, shotsRequired } from "../src/documents/photo-missing.rules";

describe("N-100 named shots (1611)", () => {
  it("reads the shot list and the flag only when well formed", () => {
    expect(shotTypes({ shot_types: ["wide", "close"] })).toEqual(["wide", "close"]);
    expect(shotTypes({ shot_types: ["wide", 3, ""] })).toEqual(["wide"]);
    expect(shotTypes(null)).toEqual([]);
    expect(shotTypes({})).toEqual([]);
    expect(shotsRequired({ shots_required: true })).toBe(true);
    expect(shotsRequired({ shot_types: ["wide"] })).toBe(false);
    expect(shotsRequired(null)).toBe(false);
  });
  it("is off unless shots_required and a shot list: the count alone gates then", () => {
    const files = [img({ shot_type: "wide" })];
    expect(shotsMissing({ shot_types: ["wide", "close"] }, files)).toBeNull();
    expect(shotsMissing({ shots_required: true }, files)).toBeNull();
    expect(photoGapsFromRows([row({ dt_photo_rules: { min_count: 2, blocks_send: true, shot_types: ["wide", "close"], shots_required: false }, shot_type: "wide" })])).toHaveLength(1);
  });
  it("names the shots no current tagged photo covers, and clears when each is tagged", () => {
    const rules = { blocks_send: true, shot_types: ["wide", "close"], shots_required: true };
    expect(shotsMissing(rules, [img({ shot_type: "wide" })])).toEqual(["close"]);
    expect(shotsMissing(rules, [img({ shot_type: "wide" }), img({ shot_type: "close" })])).toEqual([]);
    // an untagged or superseded photo covers no shot
    expect(shotsMissing(rules, [img(), img({ shot_type: "close", superseded_by: "x" })])).toEqual(["wide", "close"]);
    const gaps = photoGapsFromRows([row({ dt_photo_rules: rules, shot_type: "wide" })]);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.missing_shots).toEqual(["close"]);
    expect(photoGapLabels(gaps)).toEqual(["P1: shots: close"]);
    expect(photoGapsFromRows([row({ dt_photo_rules: rules, shot_type: "wide" }), row({ dt_photo_rules: rules, shot_type: "close" })])).toEqual([]);
  });
  it("keeps the count minimum next to the shots when the type sets both", () => {
    const rules = { min_count: 3, blocks_send: true, shot_types: ["wide"], shots_required: true };
    const gaps = photoGapsFromRows([row({ dt_photo_rules: rules, shot_type: "wide" })]);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.missing).toBe(2);
    expect(gaps[0]!.missing_shots).toEqual([]);
    expect(photoGapLabels(gaps)).toEqual(["P1: 2 photos"]);
  });
  it("does not gate on shots without blocks_send", () => {
    expect(photoGapsFromRows([row({ dt_photo_rules: { shot_types: ["wide"], shots_required: true } })])).toEqual([]);
  });
});
