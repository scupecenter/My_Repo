import { randomBytes } from "node:crypto";

/** AI voice (package 43): real STT/TTS/Whisper + live translation shapes for the
 * OpenAI-compatible audio doors every configured provider (cloud or local Whisper
 * server) speaks. Pure builders/parsers; transport is ai.client pinned-https with
 * retry/dedupe, secrets only in the Authorization header the client adds. */

export type SpeechDoor = "transcriptions" | "speech" | "translations";

export function speechEndpoint(endpointUrl: string, door: SpeechDoor): string {
  const base = endpointUrl.trim().replace(/\/+$/, "").replace(/\/(chat\/completions|embeddings|models)$/, "");
  return `${base}/audio/${door}`;
}

export function transcriptionForm(input: {
  model: string; language?: string; fileName: string; contentType: string; bytes: Buffer;
}): { body: Buffer; contentType: string } {
  const boundary = `----pmis${randomBytes(16).toString("hex")}`;
  const clean = (v: string) => v.replace(/["\r\n]/g, "_").slice(0, 200);
  const field = (name: string, value: string) => Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${clean(value)}\r\n`, "utf8");
  const safeName = clean(input.fileName).slice(0, 120) || "audio.webm";
  const safeType = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(input.contentType.trim()) ? input.contentType.trim() : "audio/webm";
  const parts: Buffer[] = [field("model", input.model), field("response_format", "json")];
  if (input.language) parts.push(field("language", input.language));
  parts.push(Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: ${safeType}\r\n\r\n`, "utf8"));
  parts.push(input.bytes, Buffer.from(`\r\n--${boundary}--\r\n`, "utf8"));
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

export function ttsBody(input: { model: string; voice: string; text: string }): Record<string, string> {
  return { model: input.model, voice: input.voice || "alloy", input: input.text, response_format: "mp3" };
}

export function parseTranscription(text: string): { text: string; language: string | null } | null {
  try {
    const j = JSON.parse(text) as Record<string, unknown>;
    if (typeof j.text !== "string" || !j.text.trim()) return null;
    return { text: j.text.trim().slice(0, 100000), language: typeof j.language === "string" ? j.language : null };
  } catch { return null; }
}

export function translatePrompt(text: string, targetLanguage: string): string {
  return [
    `Translate the following text to language code "${targetLanguage}".`,
    "Answer with the translation only, no explanation, keep names and numbers unchanged.",
    "",
    text.slice(0, 20000),
  ].join("\n");
}

/** Package 13/43: ordered provider attempts for embeddings/speech — the primary
 * provider, its extra local endpoints (local_fallbacks) when it is local, then
 * (only while fallback is on) the other provider and its local endpoints.
 * Local fallback entries carry a chat default_model; embeddings/speech keep
 * their own configured model and only the endpoint changes. */
export function providerAttemptEndpoints(
  primary: "local" | "external", fallback: boolean,
  providers: Record<"local" | "external", { endpoint_url: string; local_fallbacks?: { endpoint_url: string; default_model: string }[] }>,
): { kind: "local" | "external"; endpoint_url: string }[] {
  const kinds: ("local" | "external")[] = fallback ? [primary, primary === "local" ? "external" : "local"] : [primary];
  const out: { kind: "local" | "external"; endpoint_url: string }[] = [];
  for (const kind of kinds) {
    const p = providers[kind];
    if (p?.endpoint_url) out.push({ kind, endpoint_url: p.endpoint_url });
    if (kind === "local") for (const fb of p?.local_fallbacks ?? [])
      if (fb.endpoint_url) out.push({ kind, endpoint_url: fb.endpoint_url });
  }
  return out;
}

/** Package 43: meeting transcript segments (meeting_transcript_add limits:
 * 1..2000 segments, text 1..5000 chars each) from one transcript body. */
export function transcriptSegments(text: string): { speaker: string; start_s: number; text: string }[] {
  const clean = text.trim().slice(0, 100000) || "(empty)";
  const out: { speaker: string; start_s: number; text: string }[] = [];
  for (let i = 0; i < clean.length && out.length < 2000; i += 5000)
    out.push({ speaker: "AI transcription", start_s: out.length, text: clean.slice(i, i + 5000) });
  return out;
}
