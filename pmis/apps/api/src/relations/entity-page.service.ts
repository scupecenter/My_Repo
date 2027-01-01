import { Injectable } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { DbService } from "../db/db.service";
import { ENTITY_KINDS, type RelatedGroup } from "./entity-related.rules";
import { EntityRelatedService } from "./entity-related.service";
import { LinkTypesService } from "./link-types.service";

type LinkItem = Record<string, unknown> & { kind?: string; register_key?: string | null };
export type PageRelatedGroup = RelatedGroup & { open: number | null; overdue: number | null; last_activity: string | null };
export interface LinkGroup { kind: string; register_key: string | null; count: number; open: number; overdue: number; last_activity: string | null; items: LinkItem[] }
type Fact = { ent_id: string; ent_open: boolean; ent_overdue: boolean; ent_activity: Date | null };

/**
 * LH-9 (contract 0.15.1194): the page of ANY kind of record in the entity catalogue (entity_kinds): its label and state, the records linked to it through the
 * link store grouped by kind and register, and (for the kinds that have them) the related groups of the foreign keys. It reads through the two readers that
 * already exist, so the rules of both apply unchanged: the module view and region of the record, the readability of both ends of a link, and a hidden end
 * counted in `hidden`, never described. No table, no migration.
 */
@Injectable()
export class EntityPageService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly links: LinkTypesService,
    private readonly related: EntityRelatedService,
  ) {}

  async page(auth: AuthContext, kind: string, id: string) {
    // the link reader validates the kind and the id and answers 404 for a record the caller may not read
    const l = await this.links.ofRecord(auth, kind, id);
    const head = await this.db.tx.$queryRaw<{ label: string | null; state: string | null; href: string | null; name_en: string; name_ar: string | null }[]>`
      SELECT e.label, e.state, e.href, k.name_en, k.name_ar FROM entity_ref(${kind}::text, ${id}::uuid) e JOIN entity_kinds k ON k.kind = e.kind`;
    if (!head[0]) throw problems.notFound();
    const by = new Map<string, LinkGroup>();
    for (const it of l.items as LinkItem[]) {
      const k = String(it.kind ?? "");
      const rk = (it.register_key as string | null | undefined) ?? null;
      const key = `${k}|${rk ?? ""}`;
      const g = by.get(key) ?? { kind: k, register_key: rk, count: 0, open: 0, overdue: 0, last_activity: null, items: [] };
      g.count += 1;
      g.items.push(it);
      by.set(key, g);
    }
    const groups = [...by.values()].sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind) || (a.register_key ?? "").localeCompare(b.register_key ?? ""));
    let related: PageRelatedGroup[] = [];
    if ((ENTITY_KINDS as readonly string[]).includes(kind)) related = (await this.related.related(auth, kind, id)).groups.map((g) => ({ ...g, open: null, overdue: null, last_activity: null }));
    // LH-9: open, overdue and last activity per group. The closed states, the due date and the last change of each kind are in entity_kinds (Settings and code);
    // entity_facts reads them as the caller (row security applies), so a record the caller cannot read has no fact and adds nothing.
    const facts = new Map<string, Map<string, Fact>>();
    const want = new Map<string, Set<string>>();
    const add = (k: string, ids: string[]) => { const w = want.get(k) ?? new Set<string>(); for (const i of ids) w.add(i); want.set(k, w); };
    for (const g of groups) add(g.kind, g.items.map((i) => String(i.id)));
    for (const g of related) if ((ENTITY_KINDS as readonly string[]).includes(g.group)) add(g.group, g.items.map((i) => i.id));
    for (const [k, ids] of want) {
      if (!/^[a-z][a-z0-9_]{1,40}$/.test(k)) continue;
      const rows = await this.db.tx.$queryRaw<Fact[]>`SELECT ent_id, ent_open, ent_overdue, ent_activity FROM entity_facts(${k}::text, ${[...ids]}::uuid[])`;
      facts.set(k, new Map(rows.map((r) => [r.ent_id, r])));
    }
    const sum = (k: string, ids: string[]) => {
      const f = facts.get(k);
      if (!f) return null;
      let open = 0, overdue = 0, last: Date | null = null;
      for (const i of ids) {
        const x = f.get(i);
        if (!x) continue;
        if (x.ent_open) open += 1;
        if (x.ent_overdue) overdue += 1;
        if (x.ent_activity && (!last || x.ent_activity > last)) last = x.ent_activity;
      }
      return { open, overdue, last_activity: last ? last.toISOString() : null };
    };
    for (const g of groups) {
      const x = sum(g.kind, g.items.map((i) => String(i.id)));
      if (x) { g.open = x.open; g.overdue = x.overdue; g.last_activity = x.last_activity; }
    }
    for (const g of related) {
      const x = (ENTITY_KINDS as readonly string[]).includes(g.group) ? sum(g.group, g.items.map((i) => i.id)) : null;
      if (x) { g.open = x.open; g.overdue = x.overdue; g.last_activity = x.last_activity; }
    }
    const h = head[0];
    return {
      kind, id, kind_name_en: h.name_en, kind_name_ar: h.name_ar, label: h.label ?? id, state: h.state, href: h.href,
      link_total: l.items.length, link_groups: groups, hidden: l.hidden, related,
    };
  }
}
