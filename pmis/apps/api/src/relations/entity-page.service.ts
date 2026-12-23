import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { DbCallService } from "../db/db-call.service";
import { Prisma } from "../generated/prisma/client";
import { ENTITY_KINDS, type RelatedGroup } from "./entity-related.rules";
import { EntityRelatedService } from "./entity-related.service";
import { LinkTypesService } from "./link-types.service";

type LinkItem = Record<string, unknown> & { kind?: string; register_key?: string | null; link_type?: string; direction?: string; id?: string; source_ref?: string; source?: string; manual_link_id?: string | null; created_by?: string | null; can_delete?: boolean; label?: string | null; state?: string | null; href?: string | null };
export interface LinkGroup { kind: string; register_key: string | null; count: number; items: LinkItem[] }

/**
 * LH-9 (contract 0.15.1194): the page of ANY kind of record in the entity catalogue (entity_kinds): its label and state, the records linked to it through the
 * link store grouped by kind and register, and (for the kinds that have them) the related groups of the foreign keys. It reads through the two readers that
 * already exist, so the rules of both apply unchanged: the module view and region of the record, the readability of both ends of a link, and a hidden end
 * counted in `hidden`, never described. No table, no migration.
 */
@Injectable()
export class EntityPageService {
  constructor(
    private readonly dbCall: DbCallService,
    private readonly access: AccessService,
    private readonly links: LinkTypesService,
    private readonly related: EntityRelatedService,
  ) {}

  async page(auth: AuthContext, kind: string, id: string) {
    // the link reader validates the kind and the id and answers 404 for a record the caller may not read
    const l = await this.links.ofRecord(auth, kind, id);
    const head = await this.dbCall.rows<{ label: string | null; state: string | null; href: string | null; name_en: string; name_ar: string | null }>(
      Prisma.sql`SELECT e.label, e.state, e.href, k.name_en, k.name_ar FROM entity_ref(${kind}::text, ${id}::uuid) e JOIN entity_kinds k ON k.kind = e.kind`);
    if (!head[0]) throw problems.notFound();
    // 9919: hand-made links carry their row id and source so the page can
    // offer deletion of exactly those (derived links stay read-only here).
    const manualRows = await this.dbCall.rows<{ id: string; direction: string; other_kind: string; other_id: string; created_by: string | null }>(
      Prisma.sql`SELECT id::text AS id,
                        CASE WHEN from_kind = ${kind}::text AND from_id = ${id}::uuid THEN 'out' ELSE 'in' END AS direction,
                        CASE WHEN from_kind = ${kind}::text AND from_id = ${id}::uuid THEN to_kind ELSE from_kind END AS other_kind,
                        (CASE WHEN from_kind = ${kind}::text AND from_id = ${id}::uuid THEN to_id ELSE from_id END)::text AS other_id,
                        created_by::text AS created_by
                   FROM record_links
                  WHERE link_type = 'manual'
                    AND ((from_kind = ${kind}::text AND from_id = ${id}::uuid)
                      OR (to_kind = ${kind}::text AND to_id = ${id}::uuid))`);
    const manualBy = new Map(manualRows.map((r) => [`${r.direction}|${r.other_kind}|${r.other_id}`, r]));
    const cfgRows = await this.dbCall.rows<{ j: { enabled?: boolean; allow_delete?: boolean } }>(
      Prisma.sql`SELECT relations_manual_links_cfg() AS j`);
    const manualCfg = cfgRows[0]?.j ?? {};
    const by = new Map<string, LinkGroup>();
    const represented = new Set<string>();
    for (const it of l.items as LinkItem[]) {
      const m = it.link_type === 'manual'
        ? manualBy.get(`${it.direction}|${it.kind}|${it.id}`) : undefined;
      it.source = it.link_type === 'manual' ? 'manual' : 'derived';
      it.manual_link_id = m?.id ?? it.manual_link_id ?? null;
      it.created_by = m?.created_by ?? it.created_by ?? null;
      it.can_delete = Boolean(it.manual_link_id && manualCfg.enabled !== false && manualCfg.allow_delete !== false);
      if (it.manual_link_id) represented.add(it.manual_link_id);
      const k = String(it.kind ?? "");
      const rk = (it.register_key as string | null | undefined) ?? null;
      const key = `${k}|${rk ?? ""}`;
      const g = by.get(key) ?? { kind: k, register_key: rk, count: 0, items: [] };
      g.count += 1;
      g.items.push(it);
      by.set(key, g);
    }
    // A manual row the matching read can see is never dropped from the page
    // just because the link reader's region filter hid its other end from
    // the grouped list: it still shows, marked manual, with its row id.
    for (const r of manualRows) {
      if (represented.has(r.id)) continue;
      const it: LinkItem = {
        link_type: 'manual', source: 'manual', manual_link_id: r.id, created_by: r.created_by,
        can_delete: Boolean(manualCfg.enabled !== false && manualCfg.allow_delete !== false),
        direction: r.direction, kind: r.other_kind, id: r.other_id,
        label: r.other_id, state: null, href: null, register_key: null,
      };
      const k = r.other_kind;
      const g = by.get(`${k}|`) ?? { kind: k, register_key: null, count: 0, items: [] };
      g.count += 1;
      g.items.push(it);
      by.set(`${k}|`, g);
    }
    const groups = [...by.values()].sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind) || (a.register_key ?? "").localeCompare(b.register_key ?? ""));
    let related: RelatedGroup[] = [];
    if ((ENTITY_KINDS as readonly string[]).includes(kind)) related = (await this.related.related(auth, kind, id)).groups;
    const h = head[0];
    return {
      kind, id, kind_name_en: h.name_en, kind_name_ar: h.name_ar, label: h.label ?? id, state: h.state, href: h.href,
      link_total: l.items.length, link_groups: groups, hidden: l.hidden, related,
      manual_links: { enabled: manualCfg.enabled !== false, allow_delete: manualCfg.allow_delete !== false },
    };
  }
}
