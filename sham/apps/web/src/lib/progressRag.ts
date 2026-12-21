/**
 * Colours of the progress figures (contract 0.15.432, settings review gap 5): the SPI, the progress against plan in points and the weekly velocity.
 * Higher is better for all three. A figure has a colour only when an admin turned it on and saved it in Settings (`enabled`); otherwise null,
 * which keeps the figure exactly as it was before the setting existed.
 *
 * ENG-19 (contract 0.15.4918): the computation moved into the shared engine in ./rag (the same one the SQL rag_colour runs); this module keeps the
 * 0.15.432 names (ragTone, RAG_CLASS, RagItem, RagCode) working for its existing callers, including the delay-risk panel.
 */
import { rag, RAG_TONE } from "./rag";

export type RagCode = "spi" | "progress_gap" | "velocity";
export interface RagItem {
  code: string;
  enabled: boolean;
  green: number;
  amber: number;
}
export type RagTone = "green" | "amber" | "red";

const PROGRESS_CODE: Record<RagCode, string> = {
  spi: "progress_spi",
  progress_gap: "progress_gap",
  velocity: "progress_velocity",
};

export function ragTone(
  items: readonly RagItem[] | undefined,
  code: RagCode,
  value: number | null | undefined,
): RagTone | null {
  // The 0.15.432 items carry the old codes (spi / progress_gap / velocity); the engine contexts are progress_* — map both.
  const it = items?.find((i) => i.code === code || i.code === PROGRESS_CODE[code]);
  if (!it) return null;
  const tone = rag(value, { ...it, direction: "higher" });
  return tone === "none" ? null : tone;
}

/** The chip classes of a tone (the same classes as the dashboard counters); an empty string for no colour. */
export const RAG_CLASS: Record<RagTone, string> = {
  green: RAG_TONE.green,
  amber: RAG_TONE.amber,
  red: RAG_TONE.red,
};
