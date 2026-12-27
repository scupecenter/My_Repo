import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { aiProviderStyle, aiRequestShape, aiEmbedShape, parseAiJsonReply } from '../src/ai/ai.client';
import { AI_PROVIDER_CATALOG, aiApplyMapping, aiConflictDecision, aiDedupeKey } from '../src/ai/ai-provider-catalog';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const cfg = (endpoint_url: string) => ({ endpoint_url, models: ['m'], default_model: 'm', timeout_ms: 1000 });

describe('AI Bedrock + Vertex (25)', () => {
  it('catalogue unified, OFF, ar/en, tab', () => {
    const keys = AI_PROVIDER_CATALOG.map((p) => p.key);
    expect(keys).toContain('bedrock');
    expect(keys).toContain('vertex');
    for (const p of AI_PROVIDER_CATALOG) {
      expect(p.default_enabled).toBe(false);
      expect(p.label_ar.length).toBeGreaterThan(2);
      expect(p.tab).toBe('ai');
    }
  });
  it('bedrock converse shape, secret in header only', () => {
    const s = aiRequestShape(cfg('https://bedrock-runtime.us-east-1.amazonaws.com'), 'anthropic.claude', 'SECRET', 'hi');
    expect(aiProviderStyle('https://bedrock-runtime.us-east-1.amazonaws.com')).toBe('bedrock');
    expect(s.url).toContain('/model/anthropic.claude/converse');
    expect(s.url).not.toContain('SECRET');
    expect(JSON.stringify(s.headers)).toContain('SECRET');
    expect(parseAiJsonReply('bedrock', { output: { message: { content: [{ text: 'ok' }] } } })).toBe('ok');
  });
  it('vertex generateContent shape, secret in header only', () => {
    const ep = 'https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/publishers/google/models/gemini-2.0-flash';
    const s = aiRequestShape(cfg(ep), 'gemini-2.0-flash', 'SECRET', 'hi');
    expect(aiProviderStyle(ep)).toBe('vertex');
    expect(s.url.endsWith(':generateContent')).toBe(true);
    expect(s.url).not.toContain('SECRET');
    expect(parseAiJsonReply('vertex', { candidates: [{ content: { parts: [{ text: 'ok' }] } }] })).toBe('ok');
  });
  it('embeddings shapes for both', () => {
    expect(aiEmbedShape(cfg('https://bedrock-runtime.eu-west-1.amazonaws.com'), 'amazon.titan-embed-text-v2:0', 'k', 'x').url).toContain('/invoke');
    const ep = 'https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/publishers/google/models/text-embedding-005';
    expect(aiEmbedShape(cfg(ep), 'text-embedding-005', 'k', 'x').url.endsWith(':predict')).toBe(true);
  });
  it('custom mapping + conflict + dedupe', () => {
    expect(aiApplyMapping({ a: 1, b: 2 }, { x: 'a' })).toEqual({ x: 1 });
    expect(aiConflictDecision('manual', { x: 1 }, { x: 2 })).toBe('review');
    expect(aiDedupeKey('bedrock', 'chat', 's')).toBe(aiDedupeKey('bedrock', 'chat', 's'));
  });
  it('static: no bare fetch/env, outbox sole, FORCE RLS, registry OFF', () => {
    const client = read('../src/ai/ai.client.ts');
    expect(client).not.toMatch(/\bfetch\s*\(/);
    expect(client).not.toContain('process.env');
    const sql = read('../../../db/sql/12761_ai_bedrock_vertex.sql');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('automation_emit_event');
    expect(sql).not.toMatch(/CREATE TABLE[^;]*outbox/i);
    expect(sql).toContain('settings_registry');
    expect(sql).toContain('label_ar');
    expect(sql).toContain('"enabled":false');
  });
});
