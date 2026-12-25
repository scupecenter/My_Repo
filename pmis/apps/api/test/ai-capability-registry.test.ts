import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AI_CAPABILITY_REGISTRY,
  askCapabilityForContext,
  capabilityRegistryRefusal,
} from '../src/ai/ai-governance';

/**
 * Coding point 1 acceptance: the capability registry enumerates register
 * review explicitly -- the 16 registers of
 * pmis/docs/spec/registers-and-streams.md sections 3.1-3.16, plus fleet/custody
 * as two separate entries (car_dispatcher section 3.20, financial_advances
 * section 3.21), 16+2 in total -- and the gate has a production caller on the
 * Ask doors. Every entry stays proposal/draft only: can_execute=false (HITL).
 */
const REGISTER_KEYS_16 = [
  'rf_design', // 3.1
  'acquisition', // 3.2
  'procurement', // 3.3
  'contractors', // 3.4
  'gecol', // 3.5
  'hlc', // 3.6
  'permits_hse', // 3.7
  'warehouse', // 3.8
  'quality', // 3.9
  'change_control', // 3.10
  'readiness_handover', // 3.11
  'issues', // 3.12
  'risks', // 3.13
  'as_built', // 3.14
  'meetings', // 3.15
  'dismantle', // 3.16
] as const;
const FLEET_CUSTODY_KEYS = ['car_dispatcher', 'financial_advances'] as const; // 3.20, 3.21
const INTERNAL = ['project_manager'];

describe('capability registry: explicit register enumeration (16+2)', () => {
  it('registers each of the 16 registers explicitly, in spec order', () => {
    const registerEntries = AI_CAPABILITY_REGISTRY.filter((e) => e.layer === 'registers');
    expect(registerEntries.map((e) => e.register_key)).toEqual([
      ...REGISTER_KEYS_16,
      ...FLEET_CUSTODY_KEYS,
    ]);
    for (const key of REGISTER_KEYS_16) {
      const entry = AI_CAPABILITY_REGISTRY.find(
        (e) => e.layer === 'registers' && e.register_key === key,
      );
      expect(entry, key).toBeDefined();
      expect(entry!.capability).toBe(`${key}_review`);
      expect(entry!.output).toBe('proposal');
      expect(entry!.role_scope).toBe('internal_only');
      expect(entry!.can_execute).toBe(false);
      expect(entry!.approval).toBe('human');
    }
  });

  it('keeps fleet/custody as two separate entries beside the 16, not inside them', () => {
    for (const key of FLEET_CUSTODY_KEYS) {
      expect(REGISTER_KEYS_16 as readonly string[]).not.toContain(key);
      const entry = AI_CAPABILITY_REGISTRY.find(
        (e) => e.layer === 'registers' && e.register_key === key,
      );
      expect(entry, key).toBeDefined();
      expect(entry!.capability).toBe(`${key}_review`);
      expect(entry!.can_execute).toBe(false);
    }
    // No generic or combined entry remains to fall back to.
    const capabilities = AI_CAPABILITY_REGISTRY.map((e) => e.capability);
    expect(capabilities).not.toContain('register_review');
    expect(capabilities).not.toContain('fleet_custody_review');
    expect(AI_CAPABILITY_REGISTRY.filter((e) => e.layer === 'registers')).toHaveLength(18);
  });

  it('every entry is unique per layer/capability and never grants execution', () => {
    const pairs = AI_CAPABILITY_REGISTRY.map((e) => `${e.layer}/${e.capability}`);
    expect(new Set(pairs).size).toBe(pairs.length);
    expect(AI_CAPABILITY_REGISTRY).toHaveLength(26);
    for (const entry of AI_CAPABILITY_REGISTRY) {
      expect(entry.can_execute, `${entry.layer}/${entry.capability}`).toBe(false);
      expect(entry.role_scope).toBe('internal_only');
    }
  });
});

describe('capability registry gate: fail-closed', () => {
  it('allows an internal role on every one of the 16+2 register entries', () => {
    for (const key of [...REGISTER_KEYS_16, ...FLEET_CUSTODY_KEYS]) {
      expect(capabilityRegistryRefusal('registers', `${key}_review`, INTERNAL), key).toBeNull();
    }
  });

  it('refuses external parties on a registered entry', () => {
    for (const role of ['contractor', 'vendor', 'guest_access', 'contractor_team_leader', 'supplier']) {
      expect(capabilityRegistryRefusal('registers', 'risks_review', [role]), role).not.toBeNull();
      // An external role beside an internal one is still refused.
      expect(capabilityRegistryRefusal('registers', 'risks_review', [...INTERNAL, role]), role).not.toBeNull();
    }
  });

  it('refuses a caller with no internal role', () => {
    expect(capabilityRegistryRefusal('registers', 'risks_review', [])).not.toBeNull();
    expect(capabilityRegistryRefusal('registers', 'risks_review', null)).not.toBeNull();
    expect(capabilityRegistryRefusal('registers', 'risks_review', undefined)).not.toBeNull();
  });

  it('refuses any unregistered layer/capability pair', () => {
    expect(capabilityRegistryRefusal('registers', 'unknown_register_review', INTERNAL)).toContain('not in the capability registry');
    expect(capabilityRegistryRefusal('registers', 'register_review', INTERNAL)).toContain('not in the capability registry');
    expect(capabilityRegistryRefusal('registers', 'fleet_custody_review', INTERNAL)).toContain('not in the capability registry');
    // A registered capability under the wrong layer is not registered there.
    expect(capabilityRegistryRefusal('pmo', 'risks_review', INTERNAL)).toContain('not in the capability registry');
    expect(capabilityRegistryRefusal('unknown', 'unknown', INTERNAL)).toContain('not in the capability registry');
  });
});

describe('ask context to capability mapping', () => {
  it('a named register_key maps to that register entry, listed or not', () => {
    expect(askCapabilityForContext({ surface: 'register', filters: { register_key: 'gecol' } }))
      .toEqual({ layer: 'registers', capability: 'gecol_review' });
    expect(askCapabilityForContext({ surface: 'global', filters: { register_key: 'car_dispatcher' } }))
      .toEqual({ layer: 'registers', capability: 'car_dispatcher_review' });
    const unlisted = askCapabilityForContext({ surface: 'register', filters: { register_key: 'cement' } });
    expect(capabilityRegistryRefusal(unlisted.layer, unlisted.capability, INTERNAL)).not.toBeNull();
  });

  it('the register surface without a register_key is refused fail-closed', () => {
    const gate = askCapabilityForContext({ surface: 'register', filters: {} });
    expect(capabilityRegistryRefusal(gate.layer, gate.capability, INTERNAL)).not.toBeNull();
  });

  it('known surfaces map to registered entries; an unknown surface does not', () => {
    const cases: [string, string, string][] = [
      ['global', 'project', 'project_draft'],
      ['record', 'project', 'project_draft'],
      ['warehouse', 'registers', 'warehouse_review'],
      ['dashboard', 'pmo', 'portfolio_evaluation'],
      ['report', 'steering', 'steering_report_audit'],
      ['connect', 'mobile_connect', 'connect_ask'],
      ['mobile', 'mobile_connect', 'connect_ask'],
    ];
    for (const [surface, layer, capability] of cases) {
      expect(askCapabilityForContext({ surface }), surface).toEqual({ layer, capability });
      expect(capabilityRegistryRefusal(layer, capability, INTERNAL), surface).toBeNull();
    }
    expect(askCapabilityForContext(undefined)).toEqual({ layer: 'project', capability: 'project_draft' });
    const unknown = askCapabilityForContext({ surface: 'no_such_surface' });
    expect(capabilityRegistryRefusal(unknown.layer, unknown.capability, INTERNAL)).not.toBeNull();
  });
});

describe('production caller wiring', () => {
  const src = join(__dirname, '..', 'src');
  const askService = readFileSync(join(src, 'ai', 'ai-ask.service.ts'), 'utf8');
  const dbCall = readFileSync(join(src, 'db', 'db-call.service.ts'), 'utf8');

  it('AiAskService.ask and answerConnectThread run the registry gate at entry', () => {
    expect(askService).toContain('capabilityRegistryRefusal(layer, capability, roles)');
    // ask(): the pair comes from the validated context envelope.
    expect(askService).toContain('const gate = askCapabilityForContext(b.context)');
    expect(askService).toContain('this.assertCapabilityRegistered(gate.layer, gate.capability, roles)');
    // A prior session context is gated on the same roles before re-read.
    expect(askService).toContain('askCapabilityForContext(priorContext)');
    // answerConnectThread(): the registered connect_ask entry.
    expect(askService).toContain('this.assertCapabilityRegistered("mobile_connect", "connect_ask", roles)');
  });

  it('roles are the server-resolved ones from the db door, never the body', () => {
    expect(askService).toContain('const roles = await assertAskCallerInternal(this.db.tx, auth)');
    expect(dbCall).toContain('Promise<string[]>');
    expect(dbCall).toContain('return roles;');
  });
});
