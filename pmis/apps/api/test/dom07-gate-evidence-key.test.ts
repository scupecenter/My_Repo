import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  evidenceComplete, missingEvidenceKeys,
} from '../src/pmo/gate-evidence.rules';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(
  join(root, 'db/sql/202612312604_dom07_gate_evidence_key.sql'), 'utf8');
const mirror = readFileSync(join(root,
  'apps/api/prisma/migrations/202612312604_dom07_gate_evidence_key/migration.sql'),
  'utf8');

describe('DOM-07 one evidence document cannot satisfy the wrong key', () => {
  it('two files on one key leave the other keys reported as missing', () => {
    const required = ['survey', 'permit', 'design', 'budget'];
    const rows = [
      { evidence_key: 'survey', document_file_id: 'doc-1' },
      { evidence_key: 'survey', document_file_id: 'doc-2' },
    ];
    expect(missingEvidenceKeys(required, rows)).toEqual(
      ['budget', 'design', 'permit']);
    expect(evidenceComplete(required, rows)).toBe(false);
    expect(evidenceComplete(required, [
      ...rows,
      { evidence_key: 'permit', document_file_id: 'doc-3' },
      { evidence_key: 'design', document_file_id: 'doc-4' },
      { evidence_key: 'budget', document_file_id: 'doc-5' },
    ])).toBe(true);
    expect(missingEvidenceKeys(required, [
      { evidence_key: null, document_file_id: 'doc-x' },
    ])).toEqual(['budget', 'design', 'permit', 'survey']);
  });

  it('migration+mirror identical; per-key column, unique, guard, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const s of [
      'evidence_key', 'pmo_gate_evidence_gate_subject_key_doc',
      'pmo_gate_evidence_missing', 'pmo_gate_decision_guard_12860',
      'pmo_gate_evidence_save', 'pmo_gate_evidence_state_json',
      '"enabled":false',
    ]) {
      expect(sql).toContain(s);
    }
    expect(sql).not.toContain('docs <');
  });
});
