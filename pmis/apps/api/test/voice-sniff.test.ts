import { describe, expect, it } from "vitest";
import { sniffVoice } from "../src/messages/voice";

const pad = (b: Buffer) => Buffer.concat([b, Buffer.alloc(32, 1)]);

describe("voice note content check (MSG-1 GAP-1)", () => {
  it("knows Ogg, Wave, M4A and MP3 by their bytes", () => {
    expect(sniffVoice(pad(Buffer.from("OggS", "latin1")))).toEqual({ ext: "ogg", mime: "audio/ogg" });
    expect(sniffVoice(pad(Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVE")])))).toEqual({ ext: "wav", mime: "audio/wav" });
    expect(sniffVoice(pad(Buffer.concat([Buffer.alloc(4), Buffer.from("ftypM4A ")])))).toEqual({ ext: "m4a", mime: "audio/mp4" });
    expect(sniffVoice(pad(Buffer.from("ID3")))).toEqual({ ext: "mp3", mime: "audio/mpeg" });
    expect(sniffVoice(pad(Buffer.from([0xff, 0xfb, 0x90])))).toEqual({ ext: "mp3", mime: "audio/mpeg" });
  });
  it("leaves everything else to the shared check (programs, scripts, plain MP4 video, text)", () => {
    expect(sniffVoice(pad(Buffer.from("MZ")))).toBeNull();
    expect(sniffVoice(pad(Buffer.from("#!/bin/sh")))).toBeNull();
    expect(sniffVoice(pad(Buffer.concat([Buffer.alloc(4), Buffer.from("ftypisom")])))).toBeNull();
    expect(sniffVoice(Buffer.from("short"))).toBeNull();
    expect(sniffVoice(pad(Buffer.from("hello world")))).toBeNull();
  });
});
