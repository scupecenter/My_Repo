import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canonicalRegisterOccurrence, conditionErrors, conditionsMatch,
  convertLegacyRule, resolveTemplate,
} from '../src/jobs/automation-core.rules';
import { CHAIN_PACKS, buildChainPackFlows } from '../src/settings/day0-blueprints.catalogue';

/** Batch 1C path A (999606): AUTO-01/03/06/07/13/20/21/22 pure rules + SQL shape. */
describe('automation core conditions (AUTO-01/22)', () => {
  const flow = { op: 'and', items: [{ field: 'severity', operator: 'eq', value: 'Critical' }] };
  it('a Low issue does not match and a Critical one does', () => {
    expect(conditionsMatch(flow, { severity: 'Low' })).toBe(false);
    expect(conditionsMatch(flow, { severity: 'Critical' })).toBe(true);
  });
  it('legacy op spelling and subject fields evaluate', () => {
    expect(conditionsMatch({ op: 'and', items: [{ field: 'subject.decision', op: 'eq', value: 'go' }] },
      {}, { decision: 'go' })).toBe(true);
    expect(conditionsMatch({ op: 'and', items: [{ field: 'subject.decision', op: 'eq', value: 'go' }] },
      {}, {})).toBe(false);
  });
  it('an unsupported operator is a save error and never matches', () => {
    const bad = { op: 'and', items: [{ field: 'severity', operator: 'regex', value: 'x' }] };
    expect(conditionErrors(bad)[0]?.code).toBe('invalid_operator');
    expect(conditionsMatch(bad, { severity: 'x' })).toBe(false);
  });
});

describe('automation core templates and occurrence (AUTO-03/07)', () => {
  it('templates resolve source, entity and today+N', () => {
    expect(resolveTemplate('{{source.severity}}', { severity: 'Critical' })).toBe('Critical');
    expect(resolveTemplate('{{source.entity_id}}', { entity_id: 'e-1' })).toBe('e-1');
    expect(resolveTemplate('due {{today+7}}', {}, {}, '2026-12-28')).toBe('due 2027-01-04');
  });
  it('every emitter spelling of one write is one occurrence', () => {
    expect(canonicalRegisterOccurrence('e', 1, 2, 'created'))
      .toBe(canonicalRegisterOccurrence('e', 1, 2, 'updated'));
    expect(canonicalRegisterOccurrence('e', 1, 2, 'approved'))
      .not.toBe(canonicalRegisterOccurrence('e', 1, 2, 'updated'));
  });
});

describe('chain packs and converter (AUTO-13/21)', () => {
  it('six packs build ordinary flows; critical-issue pack is conditioned', () => {
    expect(CHAIN_PACKS).toHaveLength(6);
    const flows = buildChainPackFlows(CHAIN_PACKS[3]!, {
      instance_code: 'acme', source_register: null, target_register: null,
      link_field: null, enabled_on_apply: false,
    });
    expect(flows[0]?.conditions).toEqual(
      { op: 'and', items: [{ field: 'severity', operator: 'eq', value: 'Critical' }] });
    expect(flows[0]?.actions[0]).toMatchObject({ type: 'create', register_key: 'risks', link_field: 'issue_record_id' });
  });
  it('a legacy rule converts to a disabled flow body', () => {
    const flow = convertLegacyRule('alert_rule', { id: 'x', code: 'idle', register_key: 'issues', days: 3 });
    expect(flow.enabled).toBe(false);
    expect(flow.code).toBe('conv-alert-idle');
  });
});

describe('999606 SQL shape', () => {
  const sql = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '999606_automation_core.sql'), 'utf8');
  const mirror = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '999606_automation_core', 'migration.sql'), 'utf8');
  it('mirror is byte-identical and no stored-body patching is used', () => {
    expect(mirror).toBe(sql);
    // pg_get_functiondef only guards the PMO wrapper install (never patches a body).
    expect(sql).not.toContain('pmis_definer');
  });
  it('core actions respect the orchestration switches and PMO runs every action', () => {
    expect(sql).toContain("automation_orchestration_enabled(a ->> 'type')");
    expect(sql).toContain('999606 pmo wrapper');
    expect(sql).toContain("position('IS DISTINCT FROM ''notify'''");
  });
  it('field_changed keeps its field in the canonical occurrence', () => {
    expect(sql).toContain("':field_changed:'");
  });
  it('transition goes through the submit door and never approves', () => {
    expect(sql).toContain('reg_transition_record');
    expect(sql).toContain('never approved');
  });
});

describe('999607 SQL shape (AUTO-07/21 tail)', () => {
  const sql = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '999607_automation_create_door_unwired_drop.sql'), 'utf8');
  const mirror = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '999607_automation_create_door_unwired_drop', 'migration.sql'), 'utf8');
  it('mirror is byte-identical; create goes through the one draft door', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('automation_create_draft');
    expect(sql).toContain('reg_clean_data');
    expect(sql).toContain('reg_step(rid, 1');
    expect(sql.split('INSERT INTO public.register_records')).toHaveLength(2);
    expect(sql).not.toContain('pmis_definer');
  });
  it('unwired 8105 functions and dead setting drop in the tail bind', () => {
    for (const fn of ['automation_assign', 'automation_transition', 'automation_create_record', 'automation_webhook_queue']) {
      expect(sql).toContain(fn);
    }
    expect(sql).toContain("key = 'automation.actions'");
    expect(sql).toContain('legacy_runs');
  });
});
