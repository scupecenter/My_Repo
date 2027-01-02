/**
 * The ONE interface between the Ask module and the AI system (AI/Ask independence, 2026-12-12).
 *
 * Ask is an independent module with its own switch, settings, caps and audit (`ask.features`, 3210);
 * AI is an independent system/engine with its own governance and settings (`ai.config`, 1661/9937).
 * Ask consumes AI only through this file: direct static DI of the AI system's
 * `AiService.runFeature` (item 20; no ModuleRef, no dynamic import, no silent null);
 * records are read as the caller through the
 * existing permission-scoped search, never through a second data path.
 * AskService imports only the AiService class for Nest DI; no AI file implements Ask logic: the AI carrier's
 * `/ai/ask` surface delegates back to this module's `AskService.answerQuestion`.
 */

import { askCapabilityGateRefusal as governanceGate, normalizeGovernance } from '../ai/ai-governance';

interface AiAskSettingsLike {
  // AI-side model tuning only. Citations, answer language and the Ask caps live once in
  // ask.features (3210/3240) and are read from there, never from ai.config.ask.
  max_records: number;
  max_answer_chars: number;
  allow_unanchored: boolean;
  scope_kinds: string[];
  temperature: number;
  system_prompt_extra: string;
}

export interface AiRecordLike {
  kind: string;
  id: string;
  display: string;
  fields: { code: string; value: string | number | boolean | null }[];
}

type AiAskFeature = 'ask' | 'writing' | 'summarize';

export interface AiInterface {
  askSettings(): Promise<AiAskSettingsLike>;
  /** ARCH46-25: the one AI cost cap (daily + monthly, Settings > AI) checked before any
   * record is read for a model answer, on the Ask and Connect doors exactly as on /ai/ask.
   * Deterministic Ask answers never call this, so reaching the cap stops model spend only,
   * never the Ask feature itself. Throws 429 while either cap is already spent. */
  assertCostHeadroom(): Promise<void>;
  runFeature(feature: AiAskFeature, prompt: string, citedValues?: number[], sourceKinds?: string[], opts?: { portfolio_id?: string | null }): Promise<{ id: string; text: string }>;
  readRecords(
    anchors: { kind: string; id: string }[] | undefined,
    question: string,
    capOverride?: number,
  ): Promise<{ records: AiRecordLike[]; max_records: number }>;
}

export interface AiServiceLike {
  runFeature?: (feature: 'ask' | 'draft_text' | 'summarize', prompt: string, images?: { mime: string; data_base64: string }[], sourceKinds?: string[], opts?: { cited_values?: number[]; portfolio_id?: string | null }) => Promise<{ id: string; text: string }>;
  askSettings?: () => Promise<Partial<AiAskSettingsLike>>;
  assertCostHeadroom?: () => Promise<void>;
}

/** The permission-scoped record reader AskService supplies (global search as the caller). */
export type AiRecordReader = AiInterface['readRecords'];

/**
 * The AI interface over the merged AI system (9939): AiService.runFeature is
 * the one model door, with its own ai.config switches, caps, redaction and
 * audit. Ask's 'ask' rides the AI 'ask' feature switch and the ai.config.ask
 * tuning (temperature, max_records, scope_kinds allowlist, system prompt) read
 * live through AiService.askSettings() — the settings the admin sees govern
 * this path, exactly as they govern POST /ai/ask. Writing rides 'draft_text'
 * and summarizing rides 'summarize' — no second provider, key, endpoint or
 * feature switch is created for Ask. Records are read through the
 * caller-scoped reader AskService passes in, so a citation can only name a
 * record the asker may already see. Null while the AI carrier is absent:
 * deterministic Ask keeps answering, plainly.
 */
export function loadAiInterface(
  ai: AiServiceLike,
  reader: AiRecordReader,
): AiInterface {
  if (!ai?.runFeature) throw new Error('AiService.runFeature is required (direct DI, item 20)');
  const featureOf = (f: AiAskFeature): 'ask' | 'draft_text' | 'summarize' => (f === 'ask' ? 'ask' : f === 'writing' ? 'draft_text' : 'summarize');
  return {
    askSettings: async () => {
      const s = (await ai.askSettings?.().catch((err: unknown) => { console.warn('[p1] swallowed error in ai-interface.ts:', err instanceof Error ? err.name : 'unknown'); return null; })) ?? {};
      return {
        max_records: Number(s.max_records ?? 0),
        max_answer_chars: Number(s.max_answer_chars ?? 8000),
        allow_unanchored: s.allow_unanchored === true,
        scope_kinds: Array.isArray(s.scope_kinds) ? s.scope_kinds.filter((k): k is string => typeof k === 'string') : [],
        temperature: Number(s.temperature ?? 0.2),
        system_prompt_extra: typeof s.system_prompt_extra === 'string' ? s.system_prompt_extra : '',
      };
    },
    assertCostHeadroom: async () => { await ai.assertCostHeadroom?.(); },
    runFeature: (feature, prompt, citedValues, sourceKinds, opts) =>
      ai.runFeature!(featureOf(feature), prompt, [], [...new Set(sourceKinds ?? [])],
        { cited_values: citedValues ?? [], portfolio_id: opts?.portfolio_id ?? null }),
    readRecords: reader,
  };
}

/**
 * The one Ask capability gate (band 2) reached through this interface, so no
 * Ask file imports the AI system directly: the AI governance registry decides
 * whether this door's layer/capability pair is registered for the
 * server-resolved internal roles and whether the Ask capability family is
 * switched on in Settings > AI > governance. governance=null is the
 * registry-only pre-check (refuse external/unregistered before a settings
 * read); { raw } is the stored governance object from ai_cfg(). Fail-closed:
 * without the registry the capability cannot be proven registered or
 * enabled, so the door refuses. The gate grants no execution:
 * can_execute=false everywhere (HITL).
 */
export function askCapabilityGateRefusal(
  door: 'ask' | 'ai-ask' | 'connect-ask',
  context: { surface?: string | null; filters?: { register_key?: unknown } | null } | null | undefined,
  roles: readonly string[],
  governance: { raw: unknown } | null,
): string | null {
  return governanceGate(governance ? normalizeGovernance(governance.raw) : null, door, context, roles);
}

export interface AskSource {
  entity: string;
  id: string;
  display: string;
  href: string;
}

/** The real record screen for a citation (never a generic search link). */
export function recordHref(kind: string, id: string, fields?: { code: string; value: unknown }[]): string {
  const enc = encodeURIComponent(id);
  if (kind === 'company') return `/companies/${enc}`;
  if (kind === 'register-record') {
    const key = fields?.find((f) => f.code === 'register_key')?.value;
    return typeof key === 'string' && key ? `/registers/${encodeURIComponent(key)}/records/${enc}` : `/registers`;
  }
  if (kind === 'task') return `/my-work?task=${enc}`;
  if (kind === 'document') return `/library/archive?document=${enc}`;
  if (kind === 'warehouse-item') return `/warehouse?item=${enc}`;
  return `/ask`;
}

export function sourcesOf(records: AiRecordLike[]): AskSource[] {
  return records.map((r) => ({ entity: r.kind, id: r.id, display: r.display, href: recordHref(r.kind, r.id, r.fields) }));
}

/** Labelled citation chips for surfaces (Connect Ask panel): real record screens, one per record read. */
export function citationsOf(sources: AskSource[]): { href: string; label: string }[] {
  return sources.map((s) => ({ href: s.href, label: s.display || `${s.entity} ${s.id}` }));
}

/**
 * Server-side citation verification: citations are written [kind:id]; any citation that does not
 * name a record actually read (as the caller, under row security) is stripped, so an answer can
 * never cite what was not read. Returns the cleaned text and what was removed.
 */
export function verifyCitations(
  text: string,
  sources: { entity: string; id: string }[],
): { text: string; removed: string[]; cited: string[] } {
  const allowed = new Set(sources.map((s) => `${s.entity}:${s.id}`));
  const removed: string[] = [];
  const cited: string[] = [];
  const cleaned = text
    .replace(/\[([a-z][a-z0-9_-]*):([^\]\s]+)\]/gi, (whole, kind: string, id: string) => {
      if (allowed.has(`${kind}:${id}`)) { if (!cited.includes(`${kind}:${id}`)) cited.push(`${kind}:${id}`); return whole; }
      removed.push(whole);
      return '';
    })
    .split('\n').map((l) => l.trimEnd()).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { text: cleaned, removed, cited };
}

/**
 * Pattern redaction before any record text reaches a model prompt: emails, phone numbers,
 * IBANs, payment-card-like digit runs and long opaque tokens are masked server-side, so a
 * field value can never carry them into the prompt verbatim. Deterministic and pure.
 */
export function redactSensitive(text: string): string {
  return text
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [token]')
    .replace(/\b(?:sk|pk|api[_-]?key|secret|password|passwd|token)\s*[:=]\s*\S+/gi, '[secret]')
    .replace(/\b[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9-]{1,63}\.)+[A-Za-z]{2,63}\b/g, '[email]')
    .replace(/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,3})?\b/g, '[iban]')
    .replace(/\b(?:\d[ -]?){13,19}\b/g, '[number]')
    .replace(/\b(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g, '[token]')
    .replace(/(?:\+?\d[\d ()-]{7,}\d)/g, (m) => (m.replace(/\D/g, '').length >= 9 ? '[phone]' : m));
}
