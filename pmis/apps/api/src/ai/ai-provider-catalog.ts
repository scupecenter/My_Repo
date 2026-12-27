import { createHash } from "node:crypto";

/**
 * Unified AI provider catalogue (package 25): one list for Settings, the
 * connector templates and the mobile/report surfaces. Every provider is OFF
 * by default in the "ai" tab with Arabic/English labels; the secret stays
 * sealed in Settings (never env, never returned), calls go through
 * pinned-https only, and activation stays bound to the connection-test
 * fingerprint in ai.client.ts. Bedrock and Vertex are native wire styles,
 * not OpenAI-compatible aliases.
 */
export interface AiProviderCatalogEntry {
  key: string; tab: "ai"; label_en: string; label_ar: string;
  default_enabled: false; secret_required: boolean; endpoint: string;
  auth_type?: "api_key" | "oauth2_service_account";
  operations: string[]; pagination: "cursor" | "page_token" | "none";
}
export const AI_PROVIDER_CATALOG: AiProviderCatalogEntry[] = [
  { key: "openai", tab: "ai", label_en: "OpenAI", label_ar: "أوبن إيه آي", default_enabled: false, secret_required: true, endpoint: "https://api.openai.com/v1", operations: ["chat", "embeddings", "models"], pagination: "cursor" },
  { key: "anthropic", tab: "ai", label_en: "Anthropic Claude", label_ar: "أنثروبيك كلود", default_enabled: false, secret_required: true, endpoint: "https://api.anthropic.com/v1", operations: ["chat", "models"], pagination: "cursor" },
  { key: "azure", tab: "ai", label_en: "Azure OpenAI", label_ar: "أزور أوبن إيه آي", default_enabled: false, secret_required: true, endpoint: "https://RESOURCE.openai.azure.com/openai/deployments/DEPLOYMENT", operations: ["chat", "embeddings"], pagination: "none" },
  { key: "gemini", tab: "ai", label_en: "Google Gemini", label_ar: "جوجل جيميناي", default_enabled: false, secret_required: true, endpoint: "https://generativelanguage.googleapis.com/v1beta/openai", operations: ["chat", "embeddings", "models"], pagination: "page_token" },
  { key: "bedrock", tab: "ai", label_en: "Amazon Bedrock", label_ar: "أمازون بيدروك", default_enabled: false, secret_required: true, endpoint: "https://bedrock-runtime.us-east-1.amazonaws.com", operations: ["chat", "embeddings", "models"], pagination: "page_token" },
  { key: "vertex", tab: "ai", label_en: "Google Vertex AI", label_ar: "جوجل فيرتكس", default_enabled: false, secret_required: true, auth_type: "oauth2_service_account", endpoint: "https://us-central1-aiplatform.googleapis.com/v1/projects/PROJECT/locations/us-central1/publishers/google/models/MODEL", operations: ["chat", "embeddings", "models"], pagination: "page_token" },
  { key: "local", tab: "ai", label_en: "Local model server", label_ar: "خادم نموذج محلي", default_enabled: false, secret_required: false, endpoint: "http://127.0.0.1:11434/v1", operations: ["chat", "embeddings", "models"], pagination: "none" },
];

/** Custom field mapping for inbound provider records; unmapped fields drop. */
export function aiApplyMapping(record: Record<string, unknown>, mapping: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [target, source] of Object.entries(mapping)) if (source in record) out[target] = record[source];
  return out;
}
export function aiConflictDecision(policy: "manual" | "provider_wins" | "local_wins",
  local: Record<string, unknown>, incoming: Record<string, unknown>): "apply" | "keep" | "review" {
  const differs = Object.keys(incoming).some((k) => JSON.stringify(local[k]) !== JSON.stringify(incoming[k]));
  if (!differs) return "apply";
  return policy === "provider_wins" ? "apply" : policy === "local_wins" ? "keep" : "review";
}
/** Stable dedupe/idempotency key for one AI delivery (log + sole outbox). */
export function aiDedupeKey(provider: string, operation: string, subject: string): string {
  return `ai:${provider}:${operation}:${createHash("sha256").update(subject).digest("hex").slice(0, 32)}`;
}
/** Follow a provider cursor/page-token to the end; no fixed page cap. */
export async function aiNextPage<T>(fetchPage: (cursor: string | null) => Promise<{ items: T[]; next: string | null }>): Promise<T[]> {
  const all: T[] = []; const seen = new Set<string>(); let cursor: string | null = null;
  for (;;) {
    const page = await fetchPage(cursor);
    all.push(...page.items);
    if (!page.next || seen.has(page.next)) return all;
    seen.add(page.next); cursor = page.next;
  }
}
