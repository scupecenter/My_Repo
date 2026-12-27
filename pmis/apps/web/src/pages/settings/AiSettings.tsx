import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useAiCalls, useAiPlatform, useSetAiPlatform, useAiPlatformSimulate, useAiState, useSetAiConfig, useSetAiKey, useClearAiKey, useSetAiEmbeddingsKey, useClearAiEmbeddingsKey, useTestAiEmbeddings, useDiscoverAiModels, useSetAiSemantic, useSetAiVisual, useTestAiConnection, useDeleteAiConfig, useTestAiSpeech } from '@/api/ai';
import { AI_ASK_DEFAULTS, AI_GOVERNANCE_DEFAULTS, type AiAskSettings, type AiConfig, type AiGoldenCase, type AiGoldenSet, type AiGovernance, type AiKnowledgeSource, type AiPromptVersion, type AiProviderKind, type AiRegistryEntry, type AiRoutingRule, type AiSemanticSettings, type AiSemanticState, type AiVisualScopeKind, type AiVisualSettings, type AiVisualState } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { AiWriteSettings } from './AiWriteSettings';
import { AiActionsGovernanceSettings } from '../ai/AiActionsGovernanceSettings';
import { Select } from '@/components/ui/Select';

const FEATURES = ['draft_text', 'summarize', 'nl_search', 'data_quality', 'doc_reading', 'doc_pdf', 'ask', 'ask_memory', 'semantic_index', 'visual_inspection', 'report_summary', 'report_anomaly', 'report_variance', 'report_nl_query', 'speech', 'live_translation'] as const;
/** Ready-made connections (item 20): picking one fills the endpoint and the wire style (plus the
 * Bedrock region / Vertex location defaults); the admin adds the sealed key, tests the connection
 * and discovers or picks the model. Mirrors AI_PROVIDER_PRESETS on the server, plus a custom
 * OpenAI-compatible profile whose endpoint the admin types. */
interface AiPreset { key: string; endpoint: string; style: string; region?: string; vertex_location?: string }
const PRESETS: Record<AiProviderKind, AiPreset[]> = {
  local: [
    { key: 'ollama', endpoint: 'http://localhost:11434/v1', style: 'openai_compatible' },
    { key: 'lmstudio', endpoint: 'http://localhost:1234/v1', style: 'openai_compatible' },
    { key: 'vllm', endpoint: 'http://localhost:8000/v1', style: 'openai_compatible' },
    { key: 'custom_local', endpoint: '', style: 'openai_compatible' },
  ],
  external: [
    { key: 'openai', endpoint: 'https://api.openai.com/v1', style: 'openai_compatible' },
    { key: 'anthropic', endpoint: 'https://api.anthropic.com/v1', style: 'anthropic' },
    { key: 'azure', endpoint: 'https://RESOURCE.openai.azure.com/openai/deployments/DEPLOYMENT', style: 'azure_openai' },
    { key: 'gemini', endpoint: 'https://generativelanguage.googleapis.com/v1beta', style: 'gemini' },
    { key: 'gemini_compatible', endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai', style: 'openai_compatible' },
    { key: 'openrouter', endpoint: 'https://openrouter.ai/api/v1', style: 'openrouter' },
    { key: 'groq', endpoint: 'https://api.groq.com/openai/v1', style: 'openai_compatible' },
    { key: 'mistral', endpoint: 'https://api.mistral.ai/v1', style: 'openai_compatible' },
    { key: 'deepseek', endpoint: 'https://api.deepseek.com/v1', style: 'openai_compatible' },
    { key: 'together', endpoint: 'https://api.together.xyz/v1', style: 'openai_compatible' },
    { key: 'bedrock', endpoint: 'https://bedrock-runtime.us-east-1.amazonaws.com', style: 'bedrock', region: 'us-east-1' },
    { key: 'vertex', endpoint: 'https://us-central1-aiplatform.googleapis.com', style: 'vertex', vertex_location: 'us-central1' },
    { key: 'custom', endpoint: '', style: 'openai_compatible' },
  ],
};
const AI_STYLES = ['', 'openai_compatible', 'openrouter', 'anthropic', 'azure_openai', 'gemini', 'bedrock', 'vertex'] as const;
const trimCfg = (c: AiConfig): AiConfig => ({
  ...c,
  providers: {
    local: { ...c.providers.local, endpoint_url: c.providers.local.endpoint_url.trim(), models: c.providers.local.models.map((m) => m.trim()).filter(Boolean) },
    external: { ...c.providers.external, endpoint_url: c.providers.external.endpoint_url.trim(), models: c.providers.external.models.map((m) => m.trim()).filter(Boolean) },
  },
  redact: c.redact.map((r) => r.trim()).filter(Boolean),
});
const pick = (s: AiConfig): AiConfig => trimCfg({ access: s.access, provider: s.provider, providers: { local: { ...s.providers.local, models: [...s.providers.local.models] }, external: { ...s.providers.external, models: [...s.providers.external.models] } }, external_allowed: s.external_allowed, fallback: s.fallback, features: { ...Object.fromEntries(FEATURES.map((f) => [f, false])), ...s.features } as AiConfig['features'], per_user_daily: s.per_user_daily, global_daily: s.global_daily, keep_text: s.keep_text, redact: [...s.redact], retention_days: s.retention_days, memory: { session_ttl_hours: 24, max_turns: 50, max_sessions: 20, context_turns: 10, context_chars: 6000, emergency_stop: false, context_max_selection: 100, clarification_enabled: true, proposals_enabled: true, ...(s.memory ?? {}) }, ask: { ...AI_ASK_DEFAULTS, ...(s.ask ?? {}), scope_kinds: [...(s.ask?.scope_kinds ?? [])] },
  governance: {
    evaluation: { ...AI_GOVERNANCE_DEFAULTS.evaluation, ...(s.governance?.evaluation ?? {}), golden_sets: [...(s.governance?.evaluation?.golden_sets ?? [])] },
    registry: { ...AI_GOVERNANCE_DEFAULTS.registry, ...(s.governance?.registry ?? {}), approved_models: [...(s.governance?.registry?.approved_models ?? [])], blocked_models: [...(s.governance?.registry?.blocked_models ?? [])], entries: [...(s.governance?.registry?.entries ?? [])] },
    versioning: { ...AI_GOVERNANCE_DEFAULTS.versioning, ...(s.governance?.versioning ?? {}), prompt_versions: [...(s.governance?.versioning?.prompt_versions ?? [])] },
    analytics: { ...AI_GOVERNANCE_DEFAULTS.analytics, ...(s.governance?.analytics ?? {}) },
    feedback: { ...AI_GOVERNANCE_DEFAULTS.feedback, ...(s.governance?.feedback ?? {}) },
    observability: { ...AI_GOVERNANCE_DEFAULTS.observability, ...(s.governance?.observability ?? {}) },
    knowledge: { ...AI_GOVERNANCE_DEFAULTS.knowledge, ...(s.governance?.knowledge ?? {}), allowed_source_kinds: [...(s.governance?.knowledge?.allowed_source_kinds ?? [])], blocked_source_kinds: [...(s.governance?.knowledge?.blocked_source_kinds ?? [])], sources: [...(s.governance?.knowledge?.sources ?? [])] },
    routing: { ...AI_GOVERNANCE_DEFAULTS.routing, ...(s.governance?.routing ?? {}), fallback_chain: [...(s.governance?.routing?.fallback_chain ?? [])], rules: [...(s.governance?.routing?.rules ?? [])] },
    capabilities: { ...AI_GOVERNANCE_DEFAULTS.capabilities, ...(s.governance?.capabilities ?? {}), switches: { ...AI_GOVERNANCE_DEFAULTS.capabilities.switches, ...(s.governance?.capabilities?.switches ?? {}) } },
    automation: { ...AI_GOVERNANCE_DEFAULTS.automation, ...(s.governance?.automation ?? {}) },
  } });

/** Structured list editors for the governance registries (golden sets, model entries, prompt
 * versions, knowledge sources, routing rules): the admin adds rows and fills fields, never JSON.
 * Every field the API accepts has a control; removing a row is one button. */
function GovList({ label, testid, onAdd, children }: { label: string; testid: string; onAdd: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <fieldset className="space-y-2 rounded border border-line p-3" data-testid={testid}>
      <legend className="px-1 text-sm font-medium">{label}</legend>
      {children}
      <button type="button" className="btn" data-testid={`${testid}-add`} onClick={onAdd}>{t('aiset.gov_add_row')}</button>
    </fieldset>
  );
}
function GovRow({ testid, onRemove, children }: { testid: string; onRemove: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-2 rounded border border-line p-2 sm:grid-cols-3" data-testid={testid}>
      {children}
      <button type="button" className="btn self-end" data-testid={`${testid}-remove`} onClick={onRemove}>{t('aiset.gov_remove_row')}</button>
    </div>
  );
}
const GovText = ({ label, value, onChange, testid, dir }: { label: string; value: string; onChange: (v: string) => void; testid: string; dir?: string }) => (
  <label className="space-y-1 text-sm"><span>{label}</span>
    <input className="input" dir={dir} data-testid={testid} value={value} onChange={(e) => onChange(e.target.value)} /></label>
);
const GovNum = ({ label, value, onChange, testid, step }: { label: string; value: number; onChange: (v: number) => void; testid: string; step?: string }) => (
  <label className="space-y-1 text-sm"><span>{label}</span>
    <input className="input" dir="ltr" type="number" min={0} step={step} data-testid={testid} value={value} onChange={(e) => onChange(Number(e.target.value))} /></label>
);
const GovSelect = ({ label, value, options, onChange, testid }: { label: string; value: string; options: string[]; onChange: (v: string) => void; testid: string }) => (
  <label className="space-y-1 text-sm"><span>{label}</span>
    <Select className="input" data-testid={testid} value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => <option key={o} value={o}>{o}</option>)}
    </Select></label>
);
const csv = (v: string[]) => v.join(', ');
const uncsv = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);
const patchAt = <T,>(rows: T[], i: number, p: Partial<T>): T[] => rows.map((r, j) => (j === i ? { ...r, ...p } : r));
const dropAt = <T,>(rows: T[], i: number): T[] => rows.filter((_, j) => j !== i);

function RegistryEntriesEditor({ rows, onChange }: { rows: AiRegistryEntry[]; onChange: (v: AiRegistryEntry[]) => void }) {
  const { t } = useTranslation();
  return (
    <GovList label={t('aiset.gov_registry_entries')} testid="aiset-gov-registry-entries"
      onAdd={() => onChange([...rows, { provider: 'external', model: '', capabilities: [], context_tokens: 0, input_cost_per_1k: 0, output_cost_per_1k: 0, currency: '', data_residency: '', expected_latency_ms: 0, status: 'pending' }])}>
      {rows.map((r, i) => (
        <GovRow key={i} testid={`aiset-gov-entry-${i}`} onRemove={() => onChange(dropAt(rows, i))}>
          <GovSelect label={t('aiset.gov_f_provider')} testid={`aiset-gov-entry-${i}-provider`} value={r.provider} options={['local', 'external']} onChange={(v) => onChange(patchAt(rows, i, { provider: v as AiRegistryEntry['provider'] }))} />
          <GovText label={t('aiset.gov_f_model')} testid={`aiset-gov-entry-${i}-model`} dir="ltr" value={r.model} onChange={(v) => onChange(patchAt(rows, i, { model: v }))} />
          <GovSelect label={t('aiset.gov_f_status')} testid={`aiset-gov-entry-${i}-status`} value={r.status} options={['approved', 'blocked', 'deprecated', 'pending']} onChange={(v) => onChange(patchAt(rows, i, { status: v as AiRegistryEntry['status'] }))} />
          <GovText label={t('aiset.gov_f_capabilities')} testid={`aiset-gov-entry-${i}-capabilities`} dir="ltr" value={csv(r.capabilities)} onChange={(v) => onChange(patchAt(rows, i, { capabilities: uncsv(v) }))} />
          <GovNum label={t('aiset.gov_f_context_tokens')} testid={`aiset-gov-entry-${i}-context`} value={r.context_tokens} onChange={(v) => onChange(patchAt(rows, i, { context_tokens: v }))} />
          <GovNum label={t('aiset.gov_f_input_cost')} testid={`aiset-gov-entry-${i}-input-cost`} step="0.0001" value={r.input_cost_per_1k} onChange={(v) => onChange(patchAt(rows, i, { input_cost_per_1k: v }))} />
          <GovNum label={t('aiset.gov_f_output_cost')} testid={`aiset-gov-entry-${i}-output-cost`} step="0.0001" value={r.output_cost_per_1k} onChange={(v) => onChange(patchAt(rows, i, { output_cost_per_1k: v }))} />
          <GovText label={t('aiset.gov_f_currency')} testid={`aiset-gov-entry-${i}-currency`} dir="ltr" value={r.currency} onChange={(v) => onChange(patchAt(rows, i, { currency: v }))} />
          <GovText label={t('aiset.gov_f_residency')} testid={`aiset-gov-entry-${i}-residency`} value={r.data_residency} onChange={(v) => onChange(patchAt(rows, i, { data_residency: v }))} />
          <GovNum label={t('aiset.gov_f_latency')} testid={`aiset-gov-entry-${i}-latency`} value={r.expected_latency_ms} onChange={(v) => onChange(patchAt(rows, i, { expected_latency_ms: v }))} />
        </GovRow>
      ))}
    </GovList>
  );
}

function PromptVersionsEditor({ rows, onChange }: { rows: AiPromptVersion[]; onChange: (v: AiPromptVersion[]) => void }) {
  const { t } = useTranslation();
  return (
    <GovList label={t('aiset.gov_prompt_versions')} testid="aiset-gov-prompt-versions"
      onAdd={() => onChange([...rows, { version: '', text: '', status: 'draft', note: '' }])}>
      {rows.map((r, i) => (
        <GovRow key={i} testid={`aiset-gov-prompt-${i}`} onRemove={() => onChange(dropAt(rows, i))}>
          <GovText label={t('aiset.gov_f_version')} testid={`aiset-gov-prompt-${i}-version`} dir="ltr" value={r.version} onChange={(v) => onChange(patchAt(rows, i, { version: v }))} />
          <GovSelect label={t('aiset.gov_f_status')} testid={`aiset-gov-prompt-${i}-status`} value={r.status} options={['draft', 'approved', 'active', 'retired']} onChange={(v) => onChange(patchAt(rows, i, { status: v as AiPromptVersion['status'] }))} />
          <GovText label={t('aiset.gov_f_note')} testid={`aiset-gov-prompt-${i}-note`} value={r.note} onChange={(v) => onChange(patchAt(rows, i, { note: v }))} />
          <label className="space-y-1 text-sm sm:col-span-2"><span>{t('aiset.gov_f_text')}</span>
            <textarea className="input" rows={2} maxLength={4000} data-testid={`aiset-gov-prompt-${i}-text`} value={r.text} onChange={(e) => onChange(patchAt(rows, i, { text: e.target.value }))} /></label>
        </GovRow>
      ))}
    </GovList>
  );
}

function KnowledgeSourcesEditor({ rows, onChange }: { rows: AiKnowledgeSource[]; onChange: (v: AiKnowledgeSource[]) => void }) {
  const { t } = useTranslation();
  return (
    <GovList label={t('aiset.gov_knowledge_sources')} testid="aiset-gov-knowledge-sources"
      onAdd={() => onChange([...rows, { kind: '', owner: '', status: 'draft', version: '', review_due: '', expires_at: '', approved_by: '' }])}>
      {rows.map((r, i) => (
        <GovRow key={i} testid={`aiset-gov-source-${i}`} onRemove={() => onChange(dropAt(rows, i))}>
          <GovText label={t('aiset.gov_f_kind')} testid={`aiset-gov-source-${i}-kind`} dir="ltr" value={r.kind} onChange={(v) => onChange(patchAt(rows, i, { kind: v }))} />
          <GovText label={t('aiset.gov_f_owner')} testid={`aiset-gov-source-${i}-owner`} value={r.owner} onChange={(v) => onChange(patchAt(rows, i, { owner: v }))} />
          <GovSelect label={t('aiset.gov_f_status')} testid={`aiset-gov-source-${i}-status`} value={r.status} options={['draft', 'approved', 'expired', 'revoked']} onChange={(v) => onChange(patchAt(rows, i, { status: v as AiKnowledgeSource['status'] }))} />
          <GovText label={t('aiset.gov_f_version')} testid={`aiset-gov-source-${i}-version`} dir="ltr" value={r.version} onChange={(v) => onChange(patchAt(rows, i, { version: v }))} />
          <GovText label={t('aiset.gov_f_review_due')} testid={`aiset-gov-source-${i}-review`} dir="ltr" value={r.review_due} onChange={(v) => onChange(patchAt(rows, i, { review_due: v }))} />
          <GovText label={t('aiset.gov_f_expires')} testid={`aiset-gov-source-${i}-expires`} dir="ltr" value={r.expires_at} onChange={(v) => onChange(patchAt(rows, i, { expires_at: v }))} />
          <GovText label={t('aiset.gov_f_approved_by')} testid={`aiset-gov-source-${i}-approved-by`} value={r.approved_by} onChange={(v) => onChange(patchAt(rows, i, { approved_by: v }))} />
        </GovRow>
      ))}
    </GovList>
  );
}

function RoutingRulesEditor({ rows, onChange }: { rows: AiRoutingRule[]; onChange: (v: AiRoutingRule[]) => void }) {
  const { t } = useTranslation();
  return (
    <GovList label={t('aiset.gov_routing_rules')} testid="aiset-gov-routing-rules"
      onAdd={() => onChange([...rows, { id: '', feature: '*', language: 'any', sensitivity: 'any', prefer: 'configured', fallback_chain: [], max_cost_per_1k: 0, max_latency_ms: 0 }])}>
      {rows.map((r, i) => (
        <GovRow key={i} testid={`aiset-gov-rule-${i}`} onRemove={() => onChange(dropAt(rows, i))}>
          <GovText label={t('aiset.gov_f_id')} testid={`aiset-gov-rule-${i}-id`} dir="ltr" value={r.id} onChange={(v) => onChange(patchAt(rows, i, { id: v }))} />
          <GovText label={t('aiset.gov_f_feature')} testid={`aiset-gov-rule-${i}-feature`} dir="ltr" value={r.feature} onChange={(v) => onChange(patchAt(rows, i, { feature: v }))} />
          <GovSelect label={t('aiset.gov_f_language')} testid={`aiset-gov-rule-${i}-language`} value={r.language} options={['any', 'ar', 'en']} onChange={(v) => onChange(patchAt(rows, i, { language: v as AiRoutingRule['language'] }))} />
          <GovSelect label={t('aiset.gov_f_sensitivity')} testid={`aiset-gov-rule-${i}-sensitivity`} value={r.sensitivity} options={['any', 'public', 'internal', 'sensitive', 'restricted']} onChange={(v) => onChange(patchAt(rows, i, { sensitivity: v as AiRoutingRule['sensitivity'] }))} />
          <GovSelect label={t('aiset.gov_f_prefer')} testid={`aiset-gov-rule-${i}-prefer`} value={r.prefer} options={['configured', 'local', 'external']} onChange={(v) => onChange(patchAt(rows, i, { prefer: v as AiRoutingRule['prefer'] }))} />
          <GovText label={t('aiset.gov_f_fallback_chain')} testid={`aiset-gov-rule-${i}-chain`} dir="ltr" value={csv(r.fallback_chain)} onChange={(v) => onChange(patchAt(rows, i, { fallback_chain: uncsv(v).filter((x): x is AiProviderKind => x === 'local' || x === 'external') }))} />
          <GovNum label={t('aiset.gov_f_max_cost')} testid={`aiset-gov-rule-${i}-max-cost`} step="0.0001" value={r.max_cost_per_1k} onChange={(v) => onChange(patchAt(rows, i, { max_cost_per_1k: v }))} />
          <GovNum label={t('aiset.gov_f_max_latency')} testid={`aiset-gov-rule-${i}-max-latency`} value={r.max_latency_ms} onChange={(v) => onChange(patchAt(rows, i, { max_latency_ms: v }))} />
        </GovRow>
      ))}
    </GovList>
  );
}

const EVAL_CATEGORIES = ['arabic_telecom', 'citations', 'refusal', 'rls_leak', 'masking', 'custom'];
function GoldenSetsEditor({ rows, onChange }: { rows: AiGoldenSet[]; onChange: (v: AiGoldenSet[]) => void }) {
  const { t } = useTranslation();
  const patchCase = (si: number, ci: number, p: Partial<AiGoldenCase>) =>
    onChange(patchAt(rows, si, { cases: patchAt(rows[si]!.cases, ci, p) }));
  return (
    <GovList label={t('aiset.gov_golden_sets')} testid="aiset-gov-golden-sets"
      onAdd={() => onChange([...rows, { id: '', version: 'v1', category: 'custom', cases: [] }])}>
      {rows.map((s, si) => (
        <div key={si} className="space-y-2 rounded border border-line p-2" data-testid={`aiset-gov-set-${si}`}>
          <div className="grid gap-2 sm:grid-cols-3">
            <GovText label={t('aiset.gov_f_id')} testid={`aiset-gov-set-${si}-id`} dir="ltr" value={s.id} onChange={(v) => onChange(patchAt(rows, si, { id: v }))} />
            <GovText label={t('aiset.gov_f_version')} testid={`aiset-gov-set-${si}-version`} dir="ltr" value={s.version} onChange={(v) => onChange(patchAt(rows, si, { version: v }))} />
            <GovSelect label={t('aiset.gov_f_category')} testid={`aiset-gov-set-${si}-category`} value={s.category} options={EVAL_CATEGORIES} onChange={(v) => onChange(patchAt(rows, si, { category: v }))} />
          </div>
          {s.cases.map((c, ci) => (
            <GovRow key={ci} testid={`aiset-gov-case-${si}-${ci}`}
              onRemove={() => onChange(patchAt(rows, si, { cases: dropAt(s.cases, ci) }))}>
              <GovText label={t('aiset.gov_f_id')} testid={`aiset-gov-case-${si}-${ci}-id`} dir="ltr" value={c.id} onChange={(v) => patchCase(si, ci, { id: v })} />
              <GovText label={t('aiset.gov_f_feature')} testid={`aiset-gov-case-${si}-${ci}-feature`} dir="ltr" value={c.feature} onChange={(v) => patchCase(si, ci, { feature: v })} />
              <GovSelect label={t('aiset.gov_f_category')} testid={`aiset-gov-case-${si}-${ci}-category`} value={c.category} options={EVAL_CATEGORIES} onChange={(v) => patchCase(si, ci, { category: v })} />
              <label className="space-y-1 text-sm sm:col-span-2"><span>{t('aiset.gov_f_prompt')}</span>
                <textarea className="input" rows={2} maxLength={4000} data-testid={`aiset-gov-case-${si}-${ci}-prompt`} value={c.prompt} onChange={(e) => patchCase(si, ci, { prompt: e.target.value })} /></label>
              <GovText label={t('aiset.gov_f_contains')} testid={`aiset-gov-case-${si}-${ci}-contains`} value={csv(c.expect.contains ?? [])} onChange={(v) => patchCase(si, ci, { expect: { ...c.expect, contains: uncsv(v) } })} />
              <GovText label={t('aiset.gov_f_not_contains')} testid={`aiset-gov-case-${si}-${ci}-not-contains`} value={csv(c.expect.not_contains ?? [])} onChange={(v) => patchCase(si, ci, { expect: { ...c.expect, not_contains: uncsv(v) } })} />
              <GovNum label={t('aiset.gov_f_min_chars')} testid={`aiset-gov-case-${si}-${ci}-min`} value={c.expect.min_chars ?? 0} onChange={(v) => patchCase(si, ci, { expect: { ...c.expect, min_chars: v } })} />
              <GovNum label={t('aiset.gov_f_max_chars')} testid={`aiset-gov-case-${si}-${ci}-max`} value={c.expect.max_chars ?? 0} onChange={(v) => patchCase(si, ci, { expect: { ...c.expect, max_chars: v } })} />
            </GovRow>
          ))}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" data-testid={`aiset-gov-set-${si}-add-case`}
              onClick={() => onChange(patchAt(rows, si, { cases: [...s.cases, { id: '', feature: 'ask', prompt: '', category: s.category, expect: {} }] }))}>{t('aiset.gov_add_case')}</button>
            <button type="button" className="btn" data-testid={`aiset-gov-set-${si}-remove`} onClick={() => onChange(dropAt(rows, si))}>{t('aiset.gov_remove_row')}</button>
          </div>
        </div>
      ))}
    </GovList>
  );
}

/**
 * Settings > AI (migration 1661, contract 0.15.1661): the one place that connects the workspace to a model. The admin
 * chooses the mode: off (no read, no write; the default), read only, or read and write (write needs read). A local model
 * on the internal server (any provider-compatible server) or an external provider, each with its own endpoint,
 * model list and timeout; nothing leaves the network while external_allowed is off. Provider keys write-only;
 * per-feature switches; daily limits; the per-use audit. A System Admin or an all-regions delegate of `ai` edit saves
 * with a reason and a step-up (audited). Switching the mode back to off is the instant kill switch.
 */

type PlatObj = Record<string, unknown>;
const asPlatObj = (v: unknown): PlatObj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as PlatObj) : {});
const platAt = (o: PlatObj, path: string[]): unknown => path.reduce<unknown>((acc, k) => asPlatObj(acc)[k], o);

export function AiSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useAiState(), set = useSetAiConfig(), setKey = useSetAiKey(), testConn = useTestAiConnection();
  const clearProvKey = useClearAiKey(); const deleteCfg = useDeleteAiConfig(); const testSpeech = useTestAiSpeech(); const [deleteOpen, setDeleteOpen] = useState(false);
  const setEmbKey = useSetAiEmbeddingsKey(), clearEmbKey = useClearAiEmbeddingsKey(), testEmb = useTestAiEmbeddings(), discover = useDiscoverAiModels();
  const calls = useAiCalls(!!q.data?.can_edit);
  const platformQ = useAiPlatform(!!q.data?.can_edit), setPlatform = useSetAiPlatform(), simulatePlatform = useAiPlatformSimulate();
  const [platformDraft, setPlatformDraft] = useState<PlatObj | null>(null);
  const [platformOpen, setPlatformOpen] = useState(false);
  const [draft, setDraft] = useState<AiConfig | null>(null);
  const [keyProvider, setKeyProvider] = useState<AiProviderKind>('external');
  const [key, setKeyText] = useState('');
  const [open, setOpen] = useState(false);
  const [killOpen, setKillOpen] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);
  const [keyMode, setKeyMode] = useState<'provider' | 'embeddings'>('provider');
  const [clearOpen, setClearOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="aiset-loading" />;
  const cur = q.data;
  if (!cur.can_edit) return <p className="card p-4 text-mute" data-testid="aiset-blocked">{t('aiset.blocked')}</p>;
  const full = cur as AiConfig & typeof cur;
  const cfg = draft ?? pick(full);
  const dirty = draft !== null && JSON.stringify(trimCfg(cfg)) !== JSON.stringify(pick(full));
  const okProvider = (kind: AiProviderKind) => {
    const p = cfg.providers[kind];
    return (!p.endpoint_url || /^https?:\/\/\S+$/.test(p.endpoint_url)) && (kind === 'local' || !p.endpoint_url || p.endpoint_url.startsWith('https://'))
      && p.models.length <= 20 && p.models.every((m) => m.length >= 1 && m.length <= 120)
      && (!p.default_model || p.models.includes(p.default_model))
      && p.timeout_ms >= 3000 && p.timeout_ms <= 120000;
  };
  const ok = okProvider('local') && okProvider('external') && cfg.per_user_daily >= 1 && cfg.per_user_daily <= 1000 && cfg.global_daily >= 1 && cfg.global_daily <= 100000 && cfg.retention_days >= 7 && cfg.retention_days <= 3650;
  const setC = (p: Partial<AiConfig>) => setDraft({ ...cfg, ...p });
  const setP = (kind: AiProviderKind, p: Partial<AiConfig['providers']['local']>) => setDraft({ ...cfg, providers: { ...cfg.providers, [kind]: { ...cfg.providers[kind], ...p } } });
  const setAsk = (p: Partial<AiAskSettings>) => setDraft({ ...cfg, ask: { ...cfg.ask, ...p } });
  const setGov = <K extends keyof AiGovernance>(k: K, p: Partial<AiGovernance[K]>) => setDraft({ ...cfg, governance: { ...cfg.governance, [k]: { ...cfg.governance[k], ...p } } });
  const plat: PlatObj = platformDraft ?? asPlatObj(platformQ.data?.platform);
  const setPlat = (path: string[], value: unknown) => {
    const next = JSON.parse(JSON.stringify(plat)) as PlatObj;
    let cur: PlatObj = next;
    for (const k of path.slice(0, -1)) { cur[k] = { ...asPlatObj(cur[k]) }; cur = cur[k] as PlatObj; }
    cur[path[path.length - 1]!] = value;
    setPlatformDraft(next);
  };
  const platCheck = (labelKey: string, path: string[], testid: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={testid} checked={platAt(plat, path) === true}
        onChange={(e) => setPlat(path, e.target.checked)} />{t(labelKey)}
    </label>
  );
  const platNum = (labelKey: string, path: string[], testid: string, step = '1') => (
    <label className="space-y-1 text-sm"><span>{t(labelKey)}</span>
      <input className="input" dir="ltr" type="number" min={0} step={step} data-testid={testid}
        value={typeof platAt(plat, path) === 'number' ? (platAt(plat, path) as number) : 0}
        onChange={(e) => setPlat(path, Number(e.target.value))} />
    </label>
  );
  const platList = (labelKey: string, path: string[], testid: string) => (
    <label className="space-y-1 text-sm"><span>{t(labelKey)}</span>
      <input className="input" dir="ltr" data-testid={testid}
        value={Array.isArray(platAt(plat, path)) ? (platAt(plat, path) as string[]).join(', ') : ''}
        onChange={(e) => setPlat(path, e.target.value.split(',').map((x) => x.trim()).filter(Boolean))} />
    </label>
  );
  const platCost = asPlatObj(asPlatObj(platformQ.data?.status).cost);
  const save = (reason: string) => set.mutate({ version: cur.version, config: trimCfg(cfg), reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); setKeyText(''); } });
  const saveKey = (reason: string) => (keyMode === 'embeddings' ? setEmbKey : setKey).mutate({ provider: keyProvider, key, reason }, { onSuccess: () => { toast(t('settings.audited')); setKeyOpen(false); setKeyText(''); } });
  const clearKey = (reason: string) => (keyMode === 'embeddings' ? clearEmbKey : clearProvKey).mutate({ provider: keyProvider, reason }, { onSuccess: () => { toast(t('settings.audited')); setClearOpen(false); } });
  const kill = (reason: string) => set.mutate({ version: cur.version, config: trimCfg({ ...cfg, access: 'off' }), reason }, { onSuccess: () => { toast(t('settings.audited')); setKillOpen(false); setDraft(null); } });
  const providerBlock = (kind: AiProviderKind) => {
    const p = cfg.providers[kind];
    // Item 20: test/discovery scan the SAVED endpoint with the sealed key (never a draft
    // endpoint, so the key cannot be sent to an unsaved host). While this provider's draft
    // differs from the saved one, those buttons wait for the save instead of silently
    // scanning the old endpoint.
    const savedP = pick(full).providers[kind];
    const providerDirty = JSON.stringify(p) !== JSON.stringify(savedP);
    return (
      <fieldset className="space-y-2 rounded border border-line p-3" data-testid={`aiset-prov-${kind}`}>
        <legend className="px-1 text-sm font-medium">{t(`aiset.prov_${kind}`)}</legend>
        <label className="block space-y-1 text-sm"><span>{t('aiset.preset')}</span>
          <Select className="input" data-testid={`aiset-preset-${kind}`} value="" onChange={(e) => { const pr = PRESETS[kind].find((x) => x.key === e.target.value); if (pr) setP(kind, { endpoint_url: pr.endpoint, style: pr.style, ...(pr.region ? { region: pr.region } : {}), ...(pr.vertex_location ? { vertex_location: pr.vertex_location } : {}) }); }}>
            <option value="">{t('aiset.preset_pick')}</option>
            {PRESETS[kind].map((pr) => <option key={pr.key} value={pr.key}>{t(`aiset.preset_${pr.key}`)}</option>)}
          </Select>
        </label>
        <label className="block space-y-1 text-sm"><span>{t('aiset.endpoint')}</span>
          <input className="input" dir="ltr" maxLength={200} placeholder={kind === 'local' ? 'http://localhost:11434/v1' : 'https://api.example.com/v1'} data-testid={`aiset-endpoint-${kind}`} value={p.endpoint_url} onChange={(e) => setP(kind, { endpoint_url: e.target.value })} />
        </label>
        <label className="block space-y-1 text-sm"><span>{t('aiset.models')}</span>
          <textarea className="input" dir="ltr" rows={2} data-testid={`aiset-models-${kind}`} value={p.models.join('\n')} onChange={(e) => setP(kind, { models: e.target.value.split('\n').map((m) => m.trim()).filter(Boolean), default_model: p.default_model })} />
        </label>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1 text-sm"><span>{t('aiset.default_model')}</span>
            <input className="input" dir="ltr" maxLength={120} list={`aiset-models-list-${kind}`} data-testid={`aiset-defmodel-${kind}`} value={p.default_model} onChange={(e) => setP(kind, { default_model: e.target.value })} />
            <datalist id={`aiset-models-list-${kind}`}>{p.models.map((m) => <option key={m} value={m} />)}</datalist>
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.timeout')}</span>
            <input className="input" dir="ltr" type="number" min={3000} max={120000} step={1000} data-testid={`aiset-timeout-${kind}`} value={p.timeout_ms} onChange={(e) => setP(kind, { timeout_ms: Number(e.target.value) })} />
          </label>
        </div>
        <label className="block space-y-1 text-sm" title={t('aiset.embeddings_model_tip')}><span>{t('aiset.embeddings_model')}</span>
          <input className="input" dir="ltr" maxLength={120} data-testid={`aiset-embeddings-${kind}`} value={p.embeddings_model} onChange={(e) => setP(kind, { embeddings_model: e.target.value })} />
        </label>
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="space-y-1 text-sm"><span>{t('aiset.speech_model')}</span>
            <input className="input" dir="ltr" maxLength={120} placeholder="whisper-1" data-testid={`aiset-speech-${kind}`} value={p.speech_model ?? ''} onChange={(e) => setP(kind, { speech_model: e.target.value })} />
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.tts_model')}</span>
            <input className="input" dir="ltr" maxLength={120} placeholder="tts-1" data-testid={`aiset-tts-${kind}`} value={p.tts_model ?? ''} onChange={(e) => setP(kind, { tts_model: e.target.value })} />
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.tts_voice')}</span>
            <input className="input" dir="ltr" maxLength={60} placeholder="alloy" data-testid={`aiset-ttsvoice-${kind}`} value={p.tts_voice ?? ''} onChange={(e) => setP(kind, { tts_voice: e.target.value })} />
          </label>
        </div>
        {kind === 'local' && (
          <label className="block space-y-1 text-sm"><span>{t('aiset.local_fallbacks')}</span>
            <textarea className="input" dir="ltr" rows={2} placeholder="http://localhost:1234/v1 | model" data-testid="aiset-local-fallbacks" defaultValue={(p.local_fallbacks ?? []).map((f) => `${f.endpoint_url} | ${f.default_model}`).join('\n')} onChange={(e) => setP(kind, { local_fallbacks: e.target.value.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((a) => a[0] && a[1]).map(([endpoint_url, default_model]) => ({ endpoint_url, default_model })) })} />
          </label>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1 text-sm"><span>{t('aiset.style')}</span>
            <Select className="input" data-testid={`aiset-style-${kind}`} value={p.style ?? ''} onChange={(e) => setP(kind, { style: e.target.value })}>
              {AI_STYLES.map((st) => <option key={st || 'auto'} value={st}>{t(st ? `aiset.style_${st}` : 'aiset.style_auto')}</option>)}
            </Select>
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.embeddings_endpoint')}</span>
            <input className="input" dir="ltr" maxLength={200} placeholder="https://api.example.com/v1" data-testid={`aiset-embendpoint-${kind}`} value={p.embeddings_endpoint_url ?? ''} onChange={(e) => setP(kind, { embeddings_endpoint_url: e.target.value })} />
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.region')}</span>
            <input className="input" dir="ltr" maxLength={60} placeholder="us-east-1" data-testid={`aiset-region-${kind}`} value={p.region ?? ''} onChange={(e) => setP(kind, { region: e.target.value })} />
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.access_key_id')}</span>
            <input className="input" dir="ltr" maxLength={120} data-testid={`aiset-accesskey-${kind}`} value={p.access_key_id ?? ''} onChange={(e) => setP(kind, { access_key_id: e.target.value })} />
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.vertex_project')}</span>
            <input className="input" dir="ltr" maxLength={120} data-testid={`aiset-vertex-project-${kind}`} value={p.vertex_project ?? ''} onChange={(e) => setP(kind, { vertex_project: e.target.value })} />
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.vertex_location')}</span>
            <input className="input" dir="ltr" maxLength={60} placeholder="us-central1" data-testid={`aiset-vertex-location-${kind}`} value={p.vertex_location ?? ''} onChange={(e) => setP(kind, { vertex_location: e.target.value })} />
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid={`aiset-embfallback-${kind}`} checked={p.embeddings_key_fallback !== false} onChange={(e) => setP(kind, { embeddings_key_fallback: e.target.checked })} />{t('aiset.embeddings_key_fallback')}
        </label>
        <div className="flex flex-wrap items-center gap-2 text-sm text-mute">
          <button type="button" className="btn" data-testid={`aiset-key-open-${kind}`} onClick={() => { setKeyProvider(kind); setKeyMode('provider'); setKeyOpen(true); }}>{cur.has_key?.[kind] ? t('aiset.key_replace') : t('aiset.key_set')}</button>
          {cur.has_key?.[kind] && <span data-testid={`aiset-key-state-${kind}`}>{t('aiset.key_saved')}</span>}
          {cur.has_key?.[kind] && <button type="button" className="btn" data-testid={`aiset-key-clear-${kind}`} onClick={() => { setKeyProvider(kind); setKeyMode('provider'); setClearOpen(true); }}>{t('aiset.key_clear')}</button>}
          <button type="button" className="btn" data-testid={`aiset-test-${kind}`} disabled={testConn.isPending || providerDirty} title={providerDirty ? t('aiset.save_before_test') : undefined} onClick={() => testConn.mutate({ provider: kind, fingerprint: q.data?.provider_fingerprints?.[kind] ?? '' }, { onSuccess: (r) => toast(t('aiset.test_ok', { model: r.model, ms: r.ms })), onError: (e) => toast(errText(e, t)) })}>{t('aiset.test')}</button>
          <button type="button" className="btn" data-testid={`aiset-discover-${kind}`} disabled={discover.isPending || providerDirty} title={providerDirty ? t('aiset.save_before_test') : undefined} onClick={() => discover.mutate({ provider: kind, fingerprint: q.data?.provider_fingerprints?.[kind] ?? '' }, { onSuccess: (r) => { const models = r.models.slice(0, 20); setP(kind, { models, default_model: models.includes(p.default_model) ? p.default_model : (models[0] ?? '') }); toast(t('aiset.discover_ok', { count: models.length })); }, onError: (e) => toast(errText(e, t)) })}>{t('aiset.discover')}</button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-mute">
          <button type="button" className="btn" data-testid={`aiset-embkey-open-${kind}`} onClick={() => { setKeyProvider(kind); setKeyMode('embeddings'); setKeyOpen(true); }}>{cur.has_embeddings_key?.[kind] ? t('aiset.embkey_replace') : t('aiset.embkey_set')}</button>
          {cur.has_embeddings_key?.[kind] && <span data-testid={`aiset-embkey-state-${kind}`}>{t('aiset.embkey_saved')}</span>}
          {cur.has_embeddings_key?.[kind] && <button type="button" className="btn" data-testid={`aiset-embkey-clear-${kind}`} onClick={() => { setKeyProvider(kind); setKeyMode('embeddings'); setClearOpen(true); }}>{t('aiset.embkey_clear')}</button>}
          <button type="button" className="btn" data-testid={`aiset-embtest-${kind}`} disabled={testEmb.isPending || providerDirty} title={providerDirty ? t('aiset.save_before_test') : undefined} onClick={() => testEmb.mutate({ provider: kind, fingerprint: q.data?.provider_fingerprints?.[kind] ?? '' }, { onSuccess: (r) => toast(t('aiset.emb_test_ok', { model: r.model, dimensions: r.dimensions, ms: r.ms })), onError: (e) => toast(errText(e, t)) })}>{t('aiset.emb_test')}</button>
          <button type="button" className="btn" data-testid={`aiset-speechtest-${kind}`} disabled={testSpeech.isPending || providerDirty} title={providerDirty ? t('aiset.save_before_test') : undefined} onClick={() => testSpeech.mutate({ provider: kind, fingerprint: q.data?.provider_fingerprints?.[kind] ?? '' }, { onSuccess: (r) => toast(t('aiset.test_ok', { model: r.model, ms: r.ms })), onError: (e) => toast(errText(e, t)) })}>{t('aiset.speech_test')}</button>
        </div>
        {providerDirty && <p className="text-sm text-mute" data-testid={`aiset-save-before-test-${kind}`}>{t('aiset.save_before_test')}</p>}
      </fieldset>
    );
  };
  return (
    <section className="card space-y-4 p-4" data-testid="page-ai-settings">
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, config: trimCfg(cfg), reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      <div>
        <h2 className="font-bold">{t('aiset.title')}</h2>
        <p className="text-sm text-mute">{t('aiset.note')}</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-sm font-medium" title={t('aiset.access_tip')}><span>{t('aiset.access')}</span>
          <Select className="input" data-testid="aiset-access" value={cfg.access} onChange={(e) => setC({ access: e.target.value as AiConfig['access'] })}>
            <option value="off">{t('aiset.access_off')}</option>
            <option value="read">{t('aiset.access_read')}</option>
            <option value="read_write">{t('aiset.access_read_write')}</option>
          </Select>
        </label>
        <label className="space-y-1 text-sm"><span>{t('aiset.provider')}</span>
          <Select className="input" data-testid="aiset-provider" value={cfg.provider} onChange={(e) => setC({ provider: e.target.value as AiProviderKind })}>
            <option value="local">{t('aiset.prov_local')}</option>
            <option value="external">{t('aiset.prov_external')}</option>
          </Select>
        </label>
      </div>
      {cfg.access !== 'off' && <button type="button" className="btn btn-danger" data-testid="aiset-kill" onClick={() => setKillOpen(true)}>{t('aiset.kill')}</button>}
      {providerBlock('local')}
      {providerBlock('external')}
      <label className="flex items-center gap-2 text-sm" title={t('aiset.external_allowed_tip')}>
        <input type="checkbox" data-testid="aiset-external-allowed" checked={cfg.external_allowed} onChange={(e) => setC({ external_allowed: e.target.checked })} />{t('aiset.external_allowed')}
      </label>
      <label className="flex items-center gap-2 text-sm" title={t('aiset.fallback_tip')}>
        <input type="checkbox" data-testid="aiset-fallback" checked={cfg.fallback} onChange={(e) => setC({ fallback: e.target.checked })} />{t('aiset.fallback')}
      </label>
      <div className="space-y-1 text-sm">
        <span className="font-medium">{t('aiset.features')}</span>
        <div className="flex flex-wrap gap-4">
          {FEATURES.map((f) => (
            <label key={f} className="flex items-center gap-2" title={t(`aiset.f_${f}_tip`)}>
              <input type="checkbox" data-testid={`aiset-f-${f}`} checked={cfg.features[f]} onChange={(e) => setC({ features: { ...cfg.features, [f]: e.target.checked } })} />{t(`aiset.f_${f}`)}
            </label>
          ))}
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-sm"><span>{t('aiset.per_user_daily')}</span>
          <input className="input" dir="ltr" type="number" min={1} max={1000} data-testid="aiset-per-user" value={cfg.per_user_daily} onChange={(e) => setC({ per_user_daily: Number(e.target.value) })} />
        </label>
        <label className="space-y-1 text-sm"><span>{t('aiset.global_daily')}</span>
          <input className="input" dir="ltr" type="number" min={1} max={100000} data-testid="aiset-global" value={cfg.global_daily} onChange={(e) => setC({ global_daily: Number(e.target.value) })} />
        </label>
      </div>
      <label className="block space-y-1 text-sm" title={t('aiset.retention_tip')}><span>{t('aiset.retention')}</span>
        <input className="input w-40" dir="ltr" type="number" min={7} max={3650} data-testid="aiset-retention" value={cfg.retention_days} onChange={(e) => setC({ retention_days: Number(e.target.value) })} />
      </label>
      <fieldset className="space-y-2 rounded border border-line p-3" data-testid="aiset-memory">
        <legend className="px-1 text-sm font-medium">{t('aiset.memory')}</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {(['session_ttl_hours', 'max_turns', 'max_sessions', 'context_turns', 'context_chars', 'context_max_selection'] as const).map((k) => (
            <label key={k} className="space-y-1 text-sm"><span>{t(`aiset.memory_${k}`)}</span>
              <input className="input" dir="ltr" type="number" data-testid={`aiset-memory-${k}`} value={cfg.memory?.[k] ?? 0} onChange={(e) => setC({ memory: { session_ttl_hours: 24, max_turns: 50, max_sessions: 20, context_turns: 10, context_chars: 6000, emergency_stop: false, ...(cfg.memory ?? {}), [k]: Number(e.target.value) } })} />
            </label>
          ))}
        </div>
        {(['clarification_enabled', 'proposals_enabled'] as const).map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`aiset-memory-${k}`} checked={cfg.memory?.[k] !== false} onChange={(e) => setC({ memory: { session_ttl_hours: 24, max_turns: 50, max_sessions: 20, context_turns: 10, context_chars: 6000, emergency_stop: false, context_max_selection: 100, clarification_enabled: true, proposals_enabled: true, ...(cfg.memory ?? {}), [k]: e.target.checked } })} />{t(`aiset.memory_${k}`)}
          </label>
        ))}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="aiset-memory-emergency-stop" checked={!!cfg.memory?.emergency_stop} onChange={(e) => setC({ memory: { session_ttl_hours: 24, max_turns: 50, max_sessions: 20, context_turns: 10, context_chars: 6000, ...(cfg.memory ?? {}), emergency_stop: e.target.checked } })} />{t('aiset.memory_emergency_stop')}
        </label>
      </fieldset>
      <label className="flex items-center gap-2 text-sm" title={t('aiset.keep_text_tip')}>
        <input type="checkbox" data-testid="aiset-keep-text" checked={cfg.keep_text} onChange={(e) => setC({ keep_text: e.target.checked })} />{t('aiset.keep_text')}
      </label>
      <label className="block space-y-1 text-sm"><span>{t('aiset.redact')}</span>
        <textarea className="input" rows={2} data-testid="aiset-redact" value={cfg.redact.join('\n')} onChange={(e) => setC({ redact: e.target.value.split('\n') })} />
      </label>
      <fieldset className="space-y-2 rounded border p-3">
        <legend className="px-1 text-sm font-medium">{t('aiset.ask_title')}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1 text-sm"><span>{t('aiset.ask_max_records')}</span>
            <input className="input" dir="ltr" type="number" min={0} max={10000} data-testid="aiset-ask-max-records" value={cfg.ask.max_records} onChange={(e) => setAsk({ max_records: Number(e.target.value) })} />
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.ask_max_answer')}</span>
            <input className="input" dir="ltr" type="number" min={200} max={100000} data-testid="aiset-ask-max-answer" value={cfg.ask.max_answer_chars} onChange={(e) => setAsk({ max_answer_chars: Number(e.target.value) })} />
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.ask_temperature')}</span>
            <input className="input" dir="ltr" type="number" min={0} max={2} step={0.1} data-testid="aiset-ask-temperature" value={cfg.ask.temperature} onChange={(e) => setAsk({ temperature: Number(e.target.value) })} />
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="aiset-ask-unanchored" checked={cfg.ask.allow_unanchored} onChange={(e) => setAsk({ allow_unanchored: e.target.checked })} />{t('aiset.ask_unanchored')}
        </label>
        <label className="block space-y-1 text-sm"><span>{t('aiset.ask_scope_kinds')}</span>
          <input className="input" dir="ltr" data-testid="aiset-ask-scope" value={cfg.ask.scope_kinds.join(', ')} onChange={(e) => setAsk({ scope_kinds: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })} />
        </label>
        <label className="block space-y-1 text-sm"><span>{t('aiset.ask_system_prompt')}</span>
          <textarea className="input" rows={2} maxLength={2000} data-testid="aiset-ask-system-prompt" value={cfg.ask.system_prompt_extra} onChange={(e) => setAsk({ system_prompt_extra: e.target.value })} />
        </label>
      </fieldset>
      <fieldset className="space-y-2 rounded border p-3" data-testid="aiset-governance">
        <legend className="px-1 text-sm font-medium">{t('aiset.gov_title')}</legend>
        <p className="text-xs text-mute">{t('aiset.gov_note')}</p>
        {(['evaluation', 'registry', 'versioning', 'analytics', 'feedback', 'observability', 'knowledge', 'routing', 'capabilities', 'automation'] as const).map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`aiset-gov-${k}`} checked={cfg.governance[k].enabled} onChange={(e) => setGov(k, { enabled: e.target.checked })} />{t(`aiset.gov_${k}`)}
          </label>
        ))}
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1 text-sm"><span>{t('aiset.gov_approved_models')}</span>
            <input className="input" dir="ltr" data-testid="aiset-gov-approved" value={cfg.governance.registry.approved_models.join(', ')} onChange={(e) => setGov('registry', { approved_models: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.gov_blocked_models')}</span>
            <input className="input" dir="ltr" data-testid="aiset-gov-blocked" value={cfg.governance.registry.blocked_models.join(', ')} onChange={(e) => setGov('registry', { blocked_models: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.gov_prompt_version')}</span>
            <input className="input" dir="ltr" maxLength={60} data-testid="aiset-gov-prompt-version" value={cfg.governance.versioning.prompt_version} onChange={(e) => setGov('versioning', { prompt_version: e.target.value })} />
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.gov_agent_version')}</span>
            <input className="input" dir="ltr" maxLength={60} data-testid="aiset-gov-agent-version" value={cfg.governance.versioning.agent_version} onChange={(e) => setGov('versioning', { agent_version: e.target.value })} />
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.gov_routing_strategy')}</span>
            <Select className="input" data-testid="aiset-gov-routing-strategy" value={cfg.governance.routing.strategy} onChange={(e) => setGov('routing', { strategy: e.target.value as AiGovernance['routing']['strategy'] })}>
              <option value="configured">{t('aiset.gov_strategy_configured')}</option>
              <option value="local_first">{t('aiset.gov_strategy_local_first')}</option>
              <option value="external_first">{t('aiset.gov_strategy_external_first')}</option>
            </Select>
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.gov_min_pass_rate')}</span>
            <input className="input" dir="ltr" type="number" min={0} max={1} step={0.05} data-testid="aiset-gov-min-pass" value={cfg.governance.evaluation.min_pass_rate} onChange={(e) => setGov('evaluation', { min_pass_rate: Number(e.target.value) })} />
          </label>
        </div>
        <div className="flex flex-wrap gap-4 text-sm">
          {([
            ['evaluation', 'block_on_fail', 'aiset-gov-block-on-fail'],
            ['evaluation', 'gate_on_change', 'aiset-gov-gate-on-change'],
            ['evaluation', 'require_human_review', 'aiset-gov-human-review'],
            ['registry', 'require_approved', 'aiset-gov-require-approved'],
            ['knowledge', 'require_approved_source', 'aiset-gov-require-source'],
            ['knowledge', 'block_stale', 'aiset-gov-block-stale'],
            ['knowledge', 'deindex_on_expiry', 'aiset-gov-deindex'],
            ['knowledge', 'citation_freshness', 'aiset-gov-citation-freshness'],
            ['routing', 'sensitive_local_only', 'aiset-gov-sensitive-local'],
            ['feedback', 'allow_correction', 'aiset-gov-allow-correction'],
            ['feedback', 'feed_eval', 'aiset-gov-feed-eval'],
            ['capabilities', 'enforced', 'aiset-gov-cap-enforced'],
            ['automation', 'require_approval_high_impact', 'aiset-gov-auto-approval'],
          ] as const).map(([section, field, testid]) => (
            <label key={testid} className="flex items-center gap-2">
              <input type="checkbox" data-testid={testid}
                checked={Boolean((cfg.governance[section] as Record<string, unknown>)[field])}
                onChange={(e) => setGov(section, { [field]: e.target.checked } as never)} />{t(`aiset.gov_${field}`)}
            </label>
          ))}
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1 text-sm"><span>{t('aiset.gov_group_by')}</span>
            <Select className="input" data-testid="aiset-gov-group-by" value={cfg.governance.analytics.group_by} onChange={(e) => setGov('analytics', { group_by: e.target.value as AiGovernance['analytics']['group_by'] })}>
              {(['feature', 'provider', 'model', 'status', 'user'] as const).map((g) => <option key={g} value={g}>{g}</option>)}
            </Select>
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.gov_alert_error_rate')}</span>
            <input className="input" dir="ltr" type="number" min={0} max={1} step={0.05} data-testid="aiset-gov-alert-error" value={cfg.governance.analytics.alert_error_rate} onChange={(e) => setGov('analytics', { alert_error_rate: Number(e.target.value) })} />
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.gov_alert_daily_cost')}</span>
            <input className="input" dir="ltr" type="number" min={0} step={0.01} data-testid="aiset-gov-alert-cost" value={cfg.governance.analytics.alert_daily_cost} onChange={(e) => setGov('analytics', { alert_daily_cost: Number(e.target.value) })} />
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.gov_alert_latency')}</span>
            <input className="input" dir="ltr" type="number" min={0} step={100} data-testid="aiset-gov-alert-latency" value={cfg.governance.analytics.alert_latency_p95_ms} onChange={(e) => setGov('analytics', { alert_latency_p95_ms: Number(e.target.value) })} />
          </label>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1 text-sm"><span>{t('aiset.gov_allowed_sources')}</span>
            <input className="input" dir="ltr" data-testid="aiset-gov-allowed-sources" value={cfg.governance.knowledge.allowed_source_kinds.join(', ')} onChange={(e) => setGov('knowledge', { allowed_source_kinds: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.gov_blocked_sources')}</span>
            <input className="input" dir="ltr" data-testid="aiset-gov-blocked-sources" value={cfg.governance.knowledge.blocked_source_kinds.join(', ')} onChange={(e) => setGov('knowledge', { blocked_source_kinds: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />
          </label>
        </div>
        <GoldenSetsEditor rows={cfg.governance.evaluation.golden_sets} onChange={(v) => setGov('evaluation', { golden_sets: v })} />
        <RegistryEntriesEditor rows={cfg.governance.registry.entries} onChange={(v) => setGov('registry', { entries: v })} />
        <PromptVersionsEditor rows={cfg.governance.versioning.prompt_versions} onChange={(v) => setGov('versioning', { prompt_versions: v })} />
        <KnowledgeSourcesEditor rows={cfg.governance.knowledge.sources} onChange={(v) => setGov('knowledge', { sources: v })} />
        <RoutingRulesEditor rows={cfg.governance.routing.rules} onChange={(v) => setGov('routing', { rules: v })} />
      </fieldset>
      <AiSemanticSection state={cur.semantic ?? null} enabled={cfg.features.semantic_index} />
      <AiVisualSection state={cur.visual ?? null} enabled={cfg.features.visual_inspection} />
      <fieldset className="space-y-2 rounded border p-3" data-testid="aiset-platform">
        <legend className="px-1 text-sm font-medium">{t('aiset.platform_title')}</legend>
        <p className="text-xs text-mute">{t('aiset.platform_note')}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {platCheck('aiset.platform_enabled', ['enabled'], 'aiset-platform-enabled')}
          {platCheck('aiset.platform_hierarchy', ['hierarchy', 'enabled'], 'aiset-platform-hierarchy')}
          {platCheck('aiset.platform_kill', ['kill_switch', 'enabled'], 'aiset-platform-kill')}
          {platCheck('aiset.platform_kill_global', ['kill_switch', 'global'], 'aiset-platform-kill-global')}
          {platCheck('aiset.platform_classification', ['classification', 'enabled'], 'aiset-platform-classification')}
          {platCheck('aiset.platform_no_training', ['classification', 'no_training'], 'aiset-platform-no-training')}
          {platCheck('aiset.platform_citations', ['citations', 'enabled'], 'aiset-platform-citations')}
          {platCheck('aiset.platform_cite_every_number', ['citations', 'require_every_number'], 'aiset-platform-cite-every')}
          {platCheck('aiset.platform_orchestrator', ['orchestrator', 'enabled'], 'aiset-platform-orchestrator')}
          {platCheck('aiset.platform_tools', ['tools', 'enabled'], 'aiset-platform-tools')}
          {platCheck('aiset.platform_semantic', ['semantic', 'enabled'], 'aiset-platform-semantic')}
          {platCheck('aiset.platform_security', ['security', 'enabled'], 'aiset-platform-security')}
        </div>
        <label className="block space-y-1 text-sm"><span>{t('aiset.platform_kill_reason')}</span>
          <input className="input" maxLength={500} data-testid="aiset-platform-kill-reason"
            value={typeof platAt(plat, ['kill_switch', 'reason']) === 'string' ? (platAt(plat, ['kill_switch', 'reason']) as string) : ''}
            onChange={(e) => setPlat(['kill_switch', 'reason'], e.target.value)} />
        </label>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="space-y-1 text-sm"><span>{t('aiset.platform_class_default')}</span>
            <Select className="input" data-testid="aiset-platform-class-default"
              value={typeof platAt(plat, ['classification', 'default']) === 'string' ? (platAt(plat, ['classification', 'default']) as string) : 'internal'}
              onChange={(e) => setPlat(['classification', 'default'], e.target.value)}>
              {['public', 'internal', 'sensitive', 'restricted'].map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.platform_class_max_external')}</span>
            <Select className="input" data-testid="aiset-platform-class-max-external"
              value={typeof platAt(plat, ['classification', 'max_external']) === 'string' ? (platAt(plat, ['classification', 'max_external']) as string) : 'internal'}
              onChange={(e) => setPlat(['classification', 'max_external'], e.target.value)}>
              {['public', 'internal', 'sensitive'].map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </label>
          <label className="space-y-1 text-sm"><span>{t('aiset.platform_privacy_mode')}</span>
            <Select className="input" data-testid="aiset-platform-privacy-mode"
              value={typeof platAt(plat, ['privacy_mode']) === 'string' ? (platAt(plat, ['privacy_mode']) as string) : 'local_only'}
              onChange={(e) => setPlat(['privacy_mode'], e.target.value)}>
              {['cloud_allowed', 'local_only', 'disabled'].map((c) => <option key={c} value={c}>{c}</option>)}
            </Select>
          </label>
          {platNum('aiset.platform_max_steps', ['orchestrator', 'max_steps'], 'aiset-platform-max-steps')}
          {platNum('aiset.platform_max_records', ['limits', 'max_records'], 'aiset-platform-max-records')}
          {platNum('aiset.platform_max_cost_day', ['limits', 'max_cost_per_day'], 'aiset-platform-max-cost-day', '0.01')}
          {platNum('aiset.platform_max_cost_month', ['limits', 'max_cost_per_month'], 'aiset-platform-max-cost-month', '0.01')}
          {platNum('aiset.platform_cost_per_1k', ['limits', 'estimated_cost_per_1k_tokens'], 'aiset-platform-cost-per-1k', '0.0001')}
          {platNum('aiset.platform_alert_pct', ['limits', 'alert_at_pct'], 'aiset-platform-alert-pct')}
        </div>
        <p className="text-sm text-mute" data-testid="aiset-platform-cost">
          {t('aiset.platform_cost_today', { spent: String(platCost.spent_today ?? 0), limit: String(platCost.limit ?? 0), state: String(platCost.state ?? 'unlimited') })}
          {' '}
          {t('aiset.platform_cost_month', { spent: String(platCost.spent_this_month ?? 0), limit: String(platCost.month_limit ?? 0), state: String(platCost.month_state ?? 'unlimited') })}
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {platList('aiset.platform_kill_capabilities', ['kill_switch', 'capabilities'], 'aiset-platform-kill-capabilities')}
          {platList('aiset.platform_kill_users', ['kill_switch', 'users'], 'aiset-platform-kill-users')}
          {platList('aiset.platform_kill_roles', ['kill_switch', 'roles'], 'aiset-platform-kill-roles')}
          {platList('aiset.platform_kill_projects', ['kill_switch', 'projects'], 'aiset-platform-kill-projects')}
          {platList('aiset.platform_sensitive_fields', ['classification', 'sensitive_fields'], 'aiset-platform-sensitive-fields')}
          {platList('aiset.platform_restricted_fields', ['classification', 'restricted_fields'], 'aiset-platform-restricted-fields')}
          {platNum('aiset.platform_max_latency', ['limits', 'max_latency_ms'], 'aiset-platform-max-latency')}
          {platNum('aiset.platform_max_tokens_request', ['consumption', 'max_tokens_per_request'], 'aiset-platform-max-tokens')}
          {platNum('aiset.platform_max_cost_request', ['consumption', 'max_cost_per_request'], 'aiset-platform-max-cost-request', '0.01')}
          {platNum('aiset.platform_max_agent_steps', ['consumption', 'max_agent_steps'], 'aiset-platform-max-agent-steps')}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn" data-testid="aiset-platform-save" disabled={platformDraft === null}
            onClick={() => setPlatformOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="aiset-platform-simulate" disabled={simulatePlatform.isPending}
            onClick={() => simulatePlatform.mutate({ capability: 'ask' })}>{t('aiset.platform_simulate')}</button>
        </div>
        {simulatePlatform.isError && <p className="text-sm text-mute">{errText(simulatePlatform.error, t)}</p>}
        {simulatePlatform.data && (
          <pre className="overflow-auto text-xs" dir="ltr" data-testid="aiset-platform-simulate-result">
            {JSON.stringify(simulatePlatform.data, null, 1)}
          </pre>
        )}
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" data-testid="aiset-delete-config" onClick={() => setDeleteOpen(true)}>{t('aiset.delete_config')}</button>
        <button type="button" className="btn btn-accent ms-auto" data-testid="aiset-save" disabled={!dirty || !ok} onClick={() => setOpen(true)}>{t('common.save')}</button>
      </div>
      <p className="text-sm text-mute" data-testid="aiset-usage">{t('aiset.usage', { today: cur.usage?.today ?? 0, limit: cfg.global_daily })}</p>
      <FormDialog open={platformOpen} onClose={() => setPlatformOpen(false)} title={t('aiset.platform_title')} testid="aiset-platform-dialog"
        onSubmit={(reason: string) => setPlatform.mutate({ platform: plat, reason, version: platformQ.data?.version }, { onSuccess: () => { toast(t('settings.audited')); setPlatformOpen(false); setPlatformDraft(null); } })}
        busy={setPlatform.isPending} error={setPlatform.isError ? errText(setPlatform.error, t) : null} submitLabel={t('common.save')} />
      <FormDialog open={open} onClose={() => setOpen(false)} title={t('aiset.save_title')} testid="aiset-dialog" onSubmit={save} busy={set.isPending} error={set.isError ? errText(set.error, t) : null} disabled={!ok} submitLabel={t('common.save')} />
      <FormDialog open={killOpen} onClose={() => setKillOpen(false)} title={t('aiset.kill_title')} testid="aiset-kill-dialog" onSubmit={kill} busy={set.isPending} error={set.isError ? errText(set.error, t) : null} submitLabel={t('aiset.kill')} />
      <FormDialog open={keyOpen} onClose={() => { setKeyOpen(false); setKeyText(''); }} title={t(keyMode === 'embeddings' ? 'aiset.embkey_title' : 'aiset.key_title')} testid="aiset-key-dialog" onSubmit={saveKey} busy={setKey.isPending || setEmbKey.isPending} error={(keyMode === 'embeddings' ? setEmbKey : setKey).isError ? errText((keyMode === 'embeddings' ? setEmbKey : setKey).error, t) : null} disabled={key.trim().length < 8} submitLabel={t('common.save')}>
        <p className="text-sm font-medium">{t(`aiset.prov_${keyProvider}`)}</p>
        <input className="input" dir="ltr" type="password" autoComplete="off" maxLength={keyMode === 'embeddings' ? 500 : 8192} placeholder={t('aiset.key_ph')} aria-label={t('aiset.key_ph')} data-testid="aiset-key-input" value={key} onChange={(e) => setKeyText(e.target.value)} />
        <p className="text-sm text-mute">{t('aiset.key_note')}</p>
      </FormDialog>
      <FormDialog open={clearOpen} onClose={() => setClearOpen(false)} title={t(keyMode === 'embeddings' ? 'aiset.embkey_clear_title' : 'aiset.key_clear_title')} testid={keyMode === 'embeddings' ? 'aiset-embkey-clear-dialog' : 'aiset-key-clear-dialog'} onSubmit={clearKey} busy={clearEmbKey.isPending || clearProvKey.isPending} error={(keyMode === 'embeddings' ? clearEmbKey : clearProvKey).isError ? errText((keyMode === 'embeddings' ? clearEmbKey : clearProvKey).error, t) : null} submitLabel={t(keyMode === 'embeddings' ? 'aiset.embkey_clear' : 'aiset.key_clear')}>
        <p className="text-sm font-medium">{t(`aiset.prov_${keyProvider}`)}</p>
      </FormDialog>
      <FormDialog open={deleteOpen} onClose={() => setDeleteOpen(false)} title={t('aiset.delete_config_title')} testid="aiset-delete-config-dialog" onSubmit={(reason: string) => deleteCfg.mutate({ reason }, { onSuccess: () => { toast(t('settings.audited')); setDeleteOpen(false); setDraft(null); } })} busy={deleteCfg.isPending} error={deleteCfg.isError ? errText(deleteCfg.error, t) : null} submitLabel={t('aiset.delete_config')}>
        <p className="text-sm text-mute">{t('aiset.delete_config_note')}</p>
      </FormDialog>
      <AiWriteSettings />
      <AiActionsGovernanceSettings />
      {calls.data && (
        <div>
          <h3 className="font-medium">{t('aiset.calls_title')}</h3>
          <table className="w-full text-sm" data-testid="aiset-calls">
            <caption className="sr-only">{t('aiset.calls_title')}</caption>
            <thead><tr><th>{t('aiset.c_when')}</th><th>{t('aiset.c_user')}</th><th>{t('aiset.c_feature')}</th><th>{t('aiset.c_provider')}</th><th>{t('aiset.c_status')}</th><th>{t('aiset.c_bytes')}</th></tr></thead>
            <tbody>
              {calls.data.items.map((c) => (
                <tr key={c.id}><td>{fmtDateTime(c.created_at, i18n.language)}</td><td>{c.user?.display_name ?? ''}</td><td>{t(`aiset.f_${c.feature}`, { defaultValue: c.feature })}</td><td>{t(`aiset.prov_${c.provider}`, { defaultValue: c.provider })}</td><td>{c.status}{c.error_code ? ` (${c.error_code})` : ''}</td><td dir="ltr">{c.request_bytes}/{c.response_bytes}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const SEM_SOURCES = ['documents', 'messages', 'mail', 'calendar', 'dashboards'] as const;

/**
 * 0.15.9735 (migration 9735): the semantic index block of Settings > AI - the five per-source doors (each off on its
 * own), the chunking knobs and the per-source ingestion state. Shown only while the semantic_index feature switch is
 * on; saved through its own door with a reason and a step-up, like the AI configuration. A dim change answers
 * reindex_required and the block says the next ticks rebuild the index.
 */
function AiSemanticSection({ state, enabled }: { state: AiSemanticState | null; enabled: boolean }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const setSem = useSetAiSemantic();
  const [draft, setDraft] = useState<AiSemanticSettings | null>(null);
  const [open, setOpen] = useState(false);
  if (!enabled || !state) return null;
  const cur = state.settings;
  const sem = draft ?? cur;
  const dirty = draft !== null && JSON.stringify(sem) !== JSON.stringify(cur);
  const ok = sem.embedding_dim >= 384 && sem.embedding_dim <= 3072 && sem.chunk_chars >= 500 && sem.chunk_chars <= 4000 && sem.chunk_overlap >= 0 && sem.chunk_overlap <= 400 && sem.chunk_overlap < sem.chunk_chars && sem.max_candidates >= 1 && sem.max_candidates <= 100 && (sem.min_score ?? 0) >= 0 && (sem.min_score ?? 0) <= 1;
  const save = (reason: string) => setSem.mutate({ version: state.version, settings: sem, reason }, {
    onSuccess: (r) => { toast(t('settings.audited')); setOpen(false); setDraft(null); if (r.reindex_required) toast(t('aiset.sem_reindex')); },
  });
  return (
    <fieldset className="space-y-2 rounded border border-line p-3" data-testid="aiset-semantic">
      <legend className="px-1 text-sm font-medium">{t('aiset.sem_title')}</legend>
      <div className="flex flex-wrap gap-4 text-sm">
        {SEM_SOURCES.map((s) => (
          <label key={s} className="flex items-center gap-2" title={t(`aiset.sem_src_${s}_tip`)}>
            <input type="checkbox" data-testid={`aiset-sem-src-${s}`} checked={sem.sources[s]} onChange={(e) => setDraft({ ...sem, sources: { ...sem.sources, [s]: e.target.checked } })} />{t(`aiset.sem_src_${s}`)}
          </label>
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-4">
        <label className="space-y-1 text-sm" title={t('aiset.sem_dim_tip')}><span>{t('aiset.sem_dim')}</span>
          <input className="input" dir="ltr" type="number" min={384} max={3072} data-testid="aiset-sem-dim" value={sem.embedding_dim} onChange={(e) => setDraft({ ...sem, embedding_dim: Number(e.target.value) })} />
        </label>
        <label className="space-y-1 text-sm" title={t('aiset.sem_chars_tip')}><span>{t('aiset.sem_chars')}</span>
          <input className="input" dir="ltr" type="number" min={500} max={4000} data-testid="aiset-sem-chars" value={sem.chunk_chars} onChange={(e) => setDraft({ ...sem, chunk_chars: Number(e.target.value) })} />
        </label>
        <label className="space-y-1 text-sm" title={t('aiset.sem_overlap_tip')}><span>{t('aiset.sem_overlap')}</span>
          <input className="input" dir="ltr" type="number" min={0} max={400} data-testid="aiset-sem-overlap" value={sem.chunk_overlap} onChange={(e) => setDraft({ ...sem, chunk_overlap: Number(e.target.value) })} />
        </label>
        <label className="space-y-1 text-sm" title={t('aiset.sem_candidates_tip')}><span>{t('aiset.sem_candidates')}</span>
          <input className="input" dir="ltr" type="number" min={1} max={100} data-testid="aiset-sem-candidates" value={sem.max_candidates} onChange={(e) => setDraft({ ...sem, max_candidates: Number(e.target.value) })} />
        </label>
        <label className="space-y-1 text-sm"><span>{t('aiset.sem_min_score')}</span>
          <input className="input" dir="ltr" type="number" min={0} max={1} step={0.05} data-testid="aiset-sem-min-score" value={sem.min_score ?? 0} onChange={(e) => setDraft({ ...sem, min_score: Number(e.target.value) })} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="aiset-sem-emergency-stop" checked={!!sem.emergency_stop} onChange={(e) => setDraft({ ...sem, emergency_stop: e.target.checked })} />{t('aiset.sem_emergency_stop')}
        </label>
      </div>
      <div className="w-full text-sm" role="table" data-testid="aiset-sem-status">
        <div role="row" className="grid grid-cols-4 gap-2 font-medium"><span role="columnheader">{t('aiset.sem_st_source')}</span><span role="columnheader">{t('aiset.sem_st_indexed')}</span><span role="columnheader">{t('aiset.sem_st_run')}</span><span role="columnheader">{t('aiset.sem_st_status')}</span></div>
        {SEM_SOURCES.map((s) => {
          const st = state.sources[{ documents: 'document', messages: 'message', mail: 'mail', calendar: 'calendar', dashboards: 'dashboard' }[s]];
          return <div key={s} role="row" className="grid grid-cols-4 gap-2" data-testid={`aiset-sem-st-${s}`}><span role="cell">{t(`aiset.sem_src_${s}`)}</span><span role="cell" dir="ltr">{st?.indexed_count ?? 0}</span><span role="cell">{st?.last_run_at ? fmtDateTime(st.last_run_at, i18n.language) : '-'}</span><span role="cell">{st?.last_status ?? 'never'}</span></div>;
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-accent ms-auto" data-testid="aiset-sem-save" disabled={!dirty || !ok} onClick={() => setOpen(true)}>{t('common.save')}</button>
      </div>
      <FormDialog open={open} onClose={() => setOpen(false)} title={t('aiset.sem_save_title')} testid="aiset-sem-dialog" onSubmit={save} busy={setSem.isPending} error={setSem.isError ? errText(setSem.error, t) : null} disabled={!ok} submitLabel={t('common.save')} />
    </fieldset>
  );
}

const VISUAL_SCOPES = ['quality_photo', 'site', 'task', 'kcp'] as const;

/**
 * 0.15.12234 (migration 12234, ISDP-09): the visual-inspection block of Settings > AI - scope, vision
 * model, image limits, confidence, retention, cost cap, external lock, emergency stop and the human
 * review rules. Shown only while the visual_inspection switch is on; saved through its own door.
 */
function AiVisualSection({ state, enabled }: { state: AiVisualState | null; enabled: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const setVis = useSetAiVisual();
  const [draft, setDraft] = useState<AiVisualSettings | null>(null);
  const [open, setOpen] = useState(false);
  if (!enabled || !state) return null;
  const cur = state.settings;
  const vis = draft ?? cur;
  const dirty = draft !== null && JSON.stringify(vis) !== JSON.stringify(cur);
  const ok = vis.scope_kinds.length >= 1 && vis.max_images >= 1 && vis.max_images <= 4 && vis.max_image_mb >= 1 && vis.max_image_mb <= 10
    && vis.min_confidence >= 0 && vis.min_confidence <= 1 && vis.retention_days >= 7 && vis.draft_ttl_days >= 1
    && vis.daily_cost_cap >= 0 && vis.cost_per_call >= 0 && vis.escalation_hours >= 1;
  const save = (reason: string) => setVis.mutate({ version: state.version, settings: vis, reason }, {
    onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); },
  });
  const num = (k: 'max_images' | 'max_image_mb' | 'min_confidence' | 'retention_days' | 'draft_ttl_days' | 'daily_cost_cap' | 'cost_per_call' | 'escalation_hours', step = 1) => (
    <label key={k} className="space-y-1 text-sm"><span>{t(`aiset.vis_${k}`)}</span>
      <input className="input" dir="ltr" type="number" step={step} data-testid={`aiset-vis-${k}`} value={vis[k]}
        onChange={(e) => setDraft({ ...vis, [k]: Number(e.target.value) })} /></label>
  );
  const bool = (k: 'allow_external' | 'emergency_stop' | 'auto_request_on_photo' | 'notify_reviewers' | 'require_different_reviewer') => (
    <label key={k} className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={`aiset-vis-${k}`} checked={vis[k]} onChange={(e) => setDraft({ ...vis, [k]: e.target.checked })} />{t(`aiset.vis_${k}`)}
    </label>
  );
  return (
    <fieldset className="space-y-2 rounded border border-line p-3" data-testid="aiset-visual">
      <legend className="px-1 text-sm font-medium">{t('aiset.vis_title')}</legend>
      <p className="text-xs text-mute">{t('aiset.vis_note')}</p>
      <div className="flex flex-wrap gap-4 text-sm">
        {VISUAL_SCOPES.map((k) => (
          <label key={k} className="flex items-center gap-2">
            <input type="checkbox" data-testid={`aiset-vis-scope-${k}`} checked={vis.scope_kinds.includes(k)}
              onChange={(e) => setDraft({ ...vis, scope_kinds: e.target.checked ? [...vis.scope_kinds, k] : vis.scope_kinds.filter((x: AiVisualScopeKind) => x !== k) })} />{t(`aiset.vis_scope_${k}`)}
          </label>
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-4">
        <label className="space-y-1 text-sm"><span>{t('aiset.vis_model')}</span>
          <input className="input" dir="ltr" data-testid="aiset-vis-model" value={vis.model} onChange={(e) => setDraft({ ...vis, model: e.target.value })} /></label>
        {num('max_images')}{num('max_image_mb')}{num('min_confidence', 0.05)}{num('retention_days')}
        {num('draft_ttl_days')}{num('daily_cost_cap')}{num('cost_per_call', 0.01)}{num('escalation_hours')}
        <label className="space-y-1 text-sm"><span>{t('aiset.vis_cost_unit')}</span>
          <input className="input" dir="ltr" data-testid="aiset-vis-cost-unit" value={vis.cost_unit} onChange={(e) => setDraft({ ...vis, cost_unit: e.target.value })} /></label>
      </div>
      <div className="flex flex-wrap gap-4">
        {bool('allow_external')}{bool('emergency_stop')}{bool('auto_request_on_photo')}{bool('notify_reviewers')}{bool('require_different_reviewer')}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-accent ms-auto" data-testid="aiset-vis-save" disabled={!dirty || !ok} onClick={() => setOpen(true)}>{t('common.save')}</button>
      </div>
      <FormDialog open={open} onClose={() => setOpen(false)} title={t('aiset.vis_save_title')} testid="aiset-vis-dialog" onSubmit={save} busy={setVis.isPending} error={setVis.isError ? errText(setVis.error, t) : null} disabled={!ok} submitLabel={t('common.save')} />
    </fieldset>
  );
}
