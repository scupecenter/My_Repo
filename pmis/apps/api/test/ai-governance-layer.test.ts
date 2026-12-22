import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AI_GOVERNANCE_LAYER } from '../src/ai-design48/governance-layer';

/** Item 32: ai-design48 / ai-governance52 / ai-qal22 are a deterministic
 * governance-rules layer. No model call lives in them; model access is
 * AiService only, and every surface declares that on its payload. */
const SRC = join(__dirname, '..', 'src');
const LAYER_DIRS = ['ai-design48', 'ai-governance52', 'ai-qal22'];

function tsFiles(dir: string): string[] {
  return readdirSync(join(SRC, dir)).filter((f) => f.endsWith('.ts')).map((f) => join(SRC, dir, f));
}

describe('AI governance layer transparency (item 32)', () => {
  it('declares itself deterministic, model-free, AiService-only for model access', () => {
    expect(AI_GOVERNANCE_LAYER.kind).toBe('deterministic-governance-rules');
    expect(AI_GOVERNANCE_LAYER.surfaces).toEqual(LAYER_DIRS);
    expect(AI_GOVERNANCE_LAYER.modelCalls).toBe('none');
    expect(AI_GOVERNANCE_LAYER.modelAccess).toContain('AiService');
  });

  it('no file in the three folders imports AiService or a provider client', () => {
    for (const dir of LAYER_DIRS) {
      for (const file of tsFiles(dir).filter((f) => !f.endsWith('governance-layer.ts'))) {
        const text = readFileSync(file, 'utf8');
        expect(text, file).not.toMatch(/from\s+['"][^'"]*ai\.service['"]/);
        expect(text, file).not.toMatch(/from\s+['"][^'"]*ai\.client['"]/);
        expect(text, file).not.toMatch(/\bAiService\s*[(<]/);
      }
    }
  });

  it('every surface service of the layer declares governanceLayer on its payload', () => {
    for (const dir of LAYER_DIRS) {
      for (const file of tsFiles(dir).filter((f) => f.endsWith('.service.ts'))) {
        const text = readFileSync(file, 'utf8');
        if (file.endsWith('surface.service.ts')) {
          expect(text).toContain('decisionLayer: AI_GOVERNANCE_LAYER');
          continue;
        }
        const declares = text.includes('governanceLayer: true')
          || text.includes('decisionLayer: AI_GOVERNANCE_LAYER');
        expect(declares, file).toBe(true);
      }
    }
  });
});
