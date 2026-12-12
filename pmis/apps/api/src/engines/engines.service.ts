import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { DEPENDENCY_TYPES, GRAPH_LIMITS, analyseGraph, graphImpact } from './graph';
import { ESIGN_STATES, ESIGN_TRANSITIONS, SLOT_OWNER_KINDS } from './document-esign';

const graphBody = z.object({
  nodes: z.array(z.object({ id: z.string().trim().min(1).max(200), duration: z.number().min(0).max(36500).optional() }).strict()).max(GRAPH_LIMITS.maxNodes),
  edges: z.array(z.object({
    from: z.string().trim().min(1).max(200), to: z.string().trim().min(1).max(200),
    type: z.enum(DEPENDENCY_TYPES).optional(), lag: z.number().min(-3650).max(3650).optional(),
  }).strict()).max(GRAPH_LIMITS.maxEdges),
  impact_from: z.string().trim().min(1).max(200).optional(),
  impact_direction: z.enum(['downstream', 'upstream']).optional(),
}).strict();

/**
 * Package I — the unified engines read/validate doors.
 *
 * Relations: ONE catalogue (the register_links table, D60) and this
 * permission-filtered read door over it: a link is listed only when the
 * caller holds `view` (in some region, or all) on BOTH registers' modules,
 * so the catalogue never names a register the caller cannot open. The
 * Settings editor door (GET /settings/register-links) stays the admin
 * editing surface over the same table — one data, two doors by purpose.
 * Graph: the one dependency engine (graph.ts) as a pure validate door;
 * workflow steps (#3758), WBS (#3873) and cross-project dependencies
 * (#3915, package D) consume the same vocabulary/algorithm.
 * Documents/e-sign: the shared slot-owner and envelope-state vocabulary
 * (document-esign.ts); slots (#2082/#3366) and envelopes (#3901) are the
 * writers, this door only publishes the contract. No table, grant, role,
 * setting or permission key is added; nothing here writes or audits.
 */
@Injectable()
export class EnginesService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async catalogue(): Promise<Record<string, unknown>> {
    const pairs = await this.db.tx.$queryRaw<{ register_key: string; field_code: string; target_register: string }[]>`
      SELECT register_key, field_code, target_register FROM register_link_pairs()`;
    const defs = await this.db.tx.$queryRaw<{ register_key: string; module_key: string }[]>`
      SELECT register_key, module_key FROM register_definitions`;
    const moduleOf = new Map(defs.map((d) => [d.register_key, d.module_key]));
    const modules = [...new Set(pairs.flatMap((p) => [moduleOf.get(p.register_key), moduleOf.get(p.target_register)]).filter((m): m is string => !!m))];
    const viewable = new Map<string, boolean>();
    for (const m of modules) {
      const regions = await this.access.regions(m, 'view');
      viewable.set(m, regions === null || regions.length > 0);
    }
    const links = pairs
      .filter((p) => viewable.get(moduleOf.get(p.register_key) ?? '') && viewable.get(moduleOf.get(p.target_register) ?? ''))
      .map((p) => ({ from_register: p.register_key, field: p.field_code, to_register: p.target_register }))
      .sort((a, b) => a.from_register.localeCompare(b.from_register) || a.field.localeCompare(b.field));
    return {
      relations: { catalogue: 'register_links', links, link_count: links.length },
      graph: { dependency_types: DEPENDENCY_TYPES, limits: GRAPH_LIMITS },
      documents: { slot_owner_kinds: SLOT_OWNER_KINDS, global_owner_kinds: ['party'] },
      esign: { states: ESIGN_STATES, transitions: ESIGN_TRANSITIONS, document_ref_kinds: ['slot', 'record', 'legacy'] },
    };
  }

  validateGraph(raw: unknown): Record<string, unknown> {
    const b = parse(graphBody, raw);
    const result = analyseGraph(b.nodes, b.edges);
    return {
      ...result,
      ...(b.impact_from
        ? { impact: graphImpact(b.nodes, b.edges, b.impact_from, b.impact_direction ?? 'downstream') }
        : {}),
    };
  }
}
