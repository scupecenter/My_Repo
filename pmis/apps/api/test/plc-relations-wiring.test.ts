/** PLC relations wiring (carrier #3916). Pure: no database, no writes. */
import { describe, expect, it } from 'vitest';
import {
  PLC_RELATIONS_ITEMS,
  plcRelationsCatalogue,
  plcRelationsPlan,
} from '../src/pmo-path/plc-relations-wiring';

describe('plc relations wiring: catalogue (PLC-074..078)', () => {
  it('catalogue covers PLC-074..PLC-078 with no parallel engine', () => {
    const c = plcRelationsCatalogue();
    expect(c.items).toEqual([...PLC_RELATIONS_ITEMS]);
    expect(c.items).toEqual(['PLC-074', 'PLC-075', 'PLC-076', 'PLC-077', 'PLC-078']);
    expect(Object.keys(c.itemRules)).toHaveLength(5);
    expect(c.guards.parallelEngine).toBe(false);
    expect(c.guards.secondRelationStore).toBe(false);
    expect(c.guards.writes).toBe(false);
  });
});

describe('plc relations wiring: PLC-074 report/search/notification/audit', () => {
  it('definition is not result; search hides before count; notification dedupes', () => {
    const access = plcRelationsPlan({
      operation: 'report_access',
      canViewDefinition: true, canGenerate: false, canViewResult: false, canExport: false,
    });
    expect(access.item).toBe('PLC-074');
    expect(access.decision).toMatchObject({ definitionIsNotResult: true, canExport: false });
    const search = plcRelationsPlan({
      operation: 'search_visibility',
      hits: [
        { id: 'a', authorized: true, tombstoned: false },
        { id: 'b', authorized: false, tombstoned: false },
        { id: 'c', authorized: true, tombstoned: true },
      ],
    });
    expect(search.decision).toEqual({ visible: ['a'], count: 1 });
    const first = plcRelationsPlan({
      operation: 'notification_key',
      recipientId: 'u1', rootEventId: 'e1', channel: 'in_app', templateCode: 'gate',
    });
    const key = (first.decision as { notificationKey: string }).notificationKey;
    const again = plcRelationsPlan({
      operation: 'notification_key',
      recipientId: 'u1', rootEventId: 'e1', channel: 'in_app', templateCode: 'gate',
      seenNotificationKeys: [key],
    });
    expect(again.decision).toMatchObject({ decision: 'duplicate_no_second_send' });
    expect(first.writes).toBe(false);
  });

  it('audit is append-only; cross-project typed link is refused', () => {
    expect(() => plcRelationsPlan({
      operation: 'audit_entry', entityId: 'x', reason: 'r', correlationId: 'c',
      auditOperation: 'delete',
    })).toThrow(/append-only/);
    expect(() => plcRelationsPlan({
      operation: 'relation_link', fromProjectId: 'p1', toProjectId: 'p2',
      fromAuthorized: true, toAuthorized: true, relationType: 'depends_on',
    })).toThrow(/cross-project/);
  });
});

describe('plc relations wiring: PLC-075 AI/mobile/external', () => {
  it('AI claims need sources; mobile conflict is human; no external write', () => {
    expect(() => plcRelationsPlan({
      operation: 'ai_context', requesterAuthorized: true, claims: [{ text: 'x' }],
    })).toThrow(/source/);
    const sync = plcRelationsPlan({
      operation: 'mobile_sync', deviceId: 'd1', userId: 'u1', baseVersion: 1, currentVersion: 2,
    });
    expect(sync.decision).toMatchObject({ decision: 'conflict_human_decision', silentResolve: false });
    expect(() => plcRelationsPlan({
      operation: 'external_staging', sourceKey: 's', signatureValid: true,
      targetApproved: false, writeBack: true,
    })).toThrow(/no external write/);
    const staged = plcRelationsPlan({
      operation: 'external_staging', sourceKey: 's', signatureValid: true, targetApproved: true,
    });
    expect(staged.decision).toMatchObject({ decision: 'propose_diff_only', externalWrite: false });
  });
});

describe('plc relations wiring: PLC-076 sequence/workflow', () => {
  it('cycles and frozen-baseline edits refused; decision rewrite refused', () => {
    expect(() => plcRelationsPlan({
      operation: 'sequence_graph',
      edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }],
    })).toThrow(/cycle/);
    expect(() => plcRelationsPlan({
      operation: 'sequence_graph', edges: [], baselineFrozen: true, editBaseline: true,
    })).toThrow(/frozen baseline/);
    expect(() => plcRelationsPlan({
      operation: 'workflow_version', activeVersionsForPurpose: 1, rewriteDecision: true,
    })).toThrow(/later decision/);
  });
});

describe('plc relations wiring: PLC-077 document/contract/finance', () => {
  it('legal hold, allocation ceiling, closed contract, posted entry guards', () => {
    expect(() => plcRelationsPlan({
      operation: 'document_link', currentVersions: 1, pinnedVersion: 3,
      legalHold: true, deleteRecord: true,
    })).toThrow(/legal hold/);
    expect(() => plcRelationsPlan({
      operation: 'contract_allocation', contractValue: 100, allocations: [60, 50],
    })).toThrow(/exceed/);
    expect(() => plcRelationsPlan({
      operation: 'contract_allocation', contractValue: 100, allocations: [],
      closed: true, newCommitment: true,
    })).toThrow(/closed contract/);
    expect(() => plcRelationsPlan({
      operation: 'finance_entry', budget: 100, actual: 10, posted: true, deleteRecord: true,
    })).toThrow(/reversed/);
  });
});

describe('plc relations wiring: PLC-078 resource/risk/QC/map/version', () => {
  it('capacity, verified closure, critical NCR, sensitive map, version conflict', () => {
    expect(() => plcRelationsPlan({
      operation: 'resource_assignment', capacityHours: 8, assignedHours: 9,
      skillMatch: true, calendarAvailable: true,
    })).toThrow(/capacity/);
    expect(() => plcRelationsPlan({
      operation: 'risk_to_issue', riskId: 'r1', realized: true, close: true,
    })).toThrow(/verification/);
    const qc = plcRelationsPlan({ operation: 'qc_gate', openCriticalNcr: true });
    expect(qc.decision).toMatchObject({ gateBlocked: true, reinspection: 'new_result_only' });
    const map = plcRelationsPlan({
      operation: 'map_snapshot', authorized: true, sensitive: true,
    });
    expect(map.decision).toMatchObject({ decision: 'restricted' });
    expect(() => plcRelationsPlan({
      operation: 'version_guard', expectedRowVersion: 1, currentRowVersion: 2,
    })).toThrow(/version conflict/);
  });
});
